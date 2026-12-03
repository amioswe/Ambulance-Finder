'use client';
// src/lib/notifications.js
// Unified Frontend SMS & Push Alert Bus: Native Browser Web Push, Web Audio Siren/Chime Synthesizer, Cross-Tab Sync & Backend API Sync

import { notificationAPI } from './api';
import { getToken } from './auth';

const STORAGE_KEY = 'af_live_notifications_v1';
const SOUND_KEY = 'af_alert_sound_enabled';
const CHANNEL_NAME = 'ambulance_alerts_channel';

const hasWindow = typeof window !== 'undefined';
const alertBroadcast =
  hasWindow && 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL_NAME) : null;

// Recent signature dedup cache (prevents double toast if Socket.io + BroadcastChannel fire together)
const recentAlertSignatures = new Map();

function isDuplicateSignature(sig) {
  const now = Date.now();
  for (const [k, ts] of recentAlertSignatures.entries()) {
    if (now - ts > 2500) recentAlertSignatures.delete(k);
  }
  if (recentAlertSignatures.has(sig)) return true;
  recentAlertSignatures.set(sig, now);
  return false;
}

/**
 * Sound preference helpers
 */
export function isSoundEnabled() {
  if (!hasWindow) return true;
  try {
    const val = localStorage.getItem(SOUND_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled) {
  if (!hasWindow) return;
  try {
    localStorage.setItem(SOUND_KEY, String(Boolean(enabled)));
  } catch {}
}

/**
 * Browser Push Notification API permission helpers
 */
export function getPushPermissionState() {
  if (!hasWindow || !('Notification' in window)) return 'unsupported';
  return window.Notification.permission; // 'granted' | 'denied' | 'default'
}

export async function requestBrowserPushPermission() {
  if (!hasWindow || !('Notification' in window)) return 'unsupported';
  if (window.Notification.permission === 'granted') return 'granted';
  try {
    const result = await window.Notification.requestPermission();
    return result;
  } catch {
    return 'denied';
  }
}

/**
 * Zero-dependency Web Audio synthesizer for emergency alerts & SMS chimes
 */
export function playAlertSound(kind = 'info') {
  if (!hasWindow || !isSoundEnabled()) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq, startOffset, duration, gainVal = 0.12, type = 'sine') => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'sos' || kind === 'emergency') {
      // Crisp 3-pulse emergency dispatch chime
      playTone(880, 0, 0.14, 0.16, 'triangle');
      playTone(1174, 0.16, 0.14, 0.16, 'triangle');
      playTone(880, 0.32, 0.18, 0.16, 'triangle');
    } else if (kind === 'sms') {
      // Pleasant SMS double-ping
      playTone(660, 0, 0.1, 0.1, 'sine');
      playTone(990, 0.12, 0.16, 0.11, 'sine');
    } else {
      // Clean status confirmation chime
      playTone(587, 0, 0.11, 0.1, 'sine');
      playTone(880, 0.11, 0.16, 0.1, 'sine');
    }

    setTimeout(() => {
      try {
        ctx.close();
      } catch {}
    }, 900);
  } catch {}
}

/**
 * Show OS-level native Browser Push Notification when permission is granted
 */
export function showNativeBrowserNotification({ title, message, link = null, tag = null }) {
  if (!hasWindow || !('Notification' in window)) return;
  if (window.Notification.permission !== 'granted') return;

  try {
    const notif = new window.Notification(title || 'AmbulanceFinder Alert', {
      body: message || '',
      tag: tag || `af_${Date.now()}`,
      icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🚑</text></svg>",
      requireInteraction: false,
    });

    notif.onclick = () => {
      window.focus();
      if (link) {
        window.location.href = link;
      }
      notif.close();
    };
  } catch {}
}

/**
 * Read persisted local notifications list
 */
export function getStoredAlerts() {
  if (!hasWindow) return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStoredAlerts(list) {
  if (!hasWindow) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify((list || []).slice(0, 60)));
  } catch {}
}

/**
 * Persist and emit a live alert across current tab, other open tabs, native OS Push, sound, and optional Backend API
 */
export function dispatchAlert({
  channel = 'both', // 'sms' | 'push' | 'both'
  type = 'system', // 'sos' | 'accepted' | 'enroute' | 'arrived' | 'hospital' | 'completed' | 'cancelled' | 'system'
  title = 'AmbulanceFinder Alert',
  message = '',
  recipientPhone = '+880 1700-000000',
  bookingId = null,
  link = null,
  provider = null,
  syncBackend = true,
}) {
  if (!hasWindow || !message) return null;

  const channelsToFire = channel === 'both' ? ['push', 'sms'] : [channel];
  const createdItems = [];

  for (const ch of channelsToFire) {
    const sig = `${ch}:${type}:${title}:${message.slice(0, 50)}`;
    if (isDuplicateSignature(sig)) continue;

    const item = {
      id: `${ch}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      channel: ch,
      type,
      title,
      message,
      recipientPhone: ch === 'sms' ? recipientPhone : null,
      bookingId: bookingId ? String(bookingId) : null,
      status: 'delivered',
      provider:
        provider ||
        (ch === 'sms' ? 'AmbulanceFinder SMS Gateway' : 'Web Push & Socket.io RT'),
      isRead: false,
      link,
      createdAt: new Date().toISOString(),
    };

    createdItems.push(item);

    // 1. Save in localStorage history
    const existing = getStoredAlerts();
    saveStoredAlerts([item, ...existing]);

    // 2. Emit to current tab listeners (LiveAlertToasts + NotificationDropdown)
    window.dispatchEvent(new CustomEvent('af:alert', { detail: item }));

    // 3. Emit to all other open tabs (User <-> Driver <-> Admin)
    if (alertBroadcast) {
      try {
        alertBroadcast.postMessage({ type: 'af:alert', detail: item });
      } catch {}
    }

    // 4. Fire native OS Browser Push Notification
    if (ch === 'push') {
      showNativeBrowserNotification({ title, message, link, tag: item.id });
    }
  }

  // 5. Play crisp audio cue
  if (createdItems.length > 0) {
    playAlertSound(type === 'sos' ? 'sos' : channel === 'sms' ? 'sms' : 'status');
  }

  // 6. Optional Backend persistence & Socket.io broadcast (when authenticated)
  if (syncBackend && getToken()) {
    notificationAPI
      .send({
        channel,
        type,
        title,
        message,
        recipientPhone,
        bookingId,
        link,
      })
      .catch(() => {});
  }

  return createdItems;
}

/**
 * Subscribe to incoming live SMS & Push alerts from same tab or other tabs
 */
export function subscribeToAlerts(onAlert) {
  if (!hasWindow || typeof onAlert !== 'function') return () => {};

  const handleLocalEvent = (e) => {
    if (e.detail) onAlert(e.detail);
  };

  const handleBroadcast = (e) => {
    if (e.data?.type === 'af:alert' && e.data.detail) {
      onAlert(e.data.detail);
    }
  };

  window.addEventListener('af:alert', handleLocalEvent);
  if (alertBroadcast) {
    alertBroadcast.addEventListener('message', handleBroadcast);
  }

  return () => {
    window.removeEventListener('af:alert', handleLocalEvent);
    if (alertBroadcast) {
      alertBroadcast.removeEventListener('message', handleBroadcast);
    }
  };
}

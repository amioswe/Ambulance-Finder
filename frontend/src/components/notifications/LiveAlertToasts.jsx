'use client';
// src/components/notifications/LiveAlertToasts.jsx
// Global Real-Time Floating Toast Stack for Incoming SMS Dispatches & Push Alerts

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  Bell,
  MessageSquare,
  X,
  CheckCheck,
  AlertTriangle,
  ArrowRight,
  Radio,
} from 'lucide-react';
import {
  subscribeToAlerts,
  showNativeBrowserNotification,
  playAlertSound,
  getStoredAlerts,
  saveStoredAlerts,
} from '@/lib/notifications';
import { useSocket } from '@/hooks/useSocket';

export default function LiveAlertToasts() {
  const [toasts, setToasts] = useState([]);
  const { socket } = useSocket();
  const seenRef = useRef(new Map());

  const pushToast = (alertItem) => {
    if (!alertItem || !alertItem.message) return;

    const sig = `${alertItem.channel || 'push'}:${alertItem.title || ''}:${String(alertItem.message).slice(0, 48)}`;
    const now = Date.now();
    for (const [k, ts] of seenRef.current.entries()) {
      if (now - ts > 3000) seenRef.current.delete(k);
    }
    if (seenRef.current.has(sig)) return;
    seenRef.current.set(sig, now);

    const toastId = alertItem.id || `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const normalized = {
      ...alertItem,
      id: toastId,
      channel: alertItem.channel || 'push',
    };

    setToasts((prev) => [normalized, ...prev].slice(0, 4));

    // Auto-dismiss after 6.5 seconds (8s for urgent SOS)
    const ttl = normalized.type === 'sos' ? 8500 : 6500;
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== toastId));
    }, ttl);
  };

  // 1. Subscribe to client-side & cross-tab alerts
  useEffect(() => {
    const unsub = subscribeToAlerts((item) => {
      pushToast(item);
    });
    return unsub;
  }, []);

  // 2. Subscribe to real-time Backend Socket.io SMS & Push Alert events
  useEffect(() => {
    if (!socket) return;

    const handleSocketAlert = (payload) => {
      if (!payload) return;
      const item = {
        id: payload.id || `sock_${Date.now()}`,
        channel: payload.channel || 'push',
        type: payload.type || 'system',
        title: payload.title || 'AmbulanceFinder Alert',
        message: payload.message || '',
        recipientPhone: payload.recipientPhone || null,
        status: payload.status || 'delivered',
        provider: payload.provider || 'Socket.io Live Alert',
        isRead: false,
        link: payload.link || null,
        createdAt: payload.createdAt || new Date().toISOString(),
      };

      // Persist locally too so NotificationDropdown shows it immediately
      const existing = getStoredAlerts();
      if (!existing.some((x) => String(x.id) === String(item.id))) {
        saveStoredAlerts([item, ...existing]);
      }

      pushToast(item);
      playAlertSound(item.type === 'sos' ? 'sos' : item.channel === 'sms' ? 'sms' : 'status');
      if (item.channel === 'push') {
        showNativeBrowserNotification({
          title: item.title,
          message: item.message,
          link: item.link,
          tag: String(item.id),
        });
      }
    };

    socket.on('notification:new', handleSocketAlert);
    return () => {
      socket.off('notification:new', handleSocketAlert);
    };
  }, [socket]);

  const dismissToast = (id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-20 right-4 z-[9999] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm pointer-events-none">
      {toasts.map((toast) => {
        const isSMS = toast.channel === 'sms';
        const isSOS = toast.type === 'sos';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto rounded-2xl border shadow-2xl backdrop-blur-xl overflow-hidden transition-all duration-300 animate-in slide-in-from-right-5 fade-in ${
              isSMS
                ? 'bg-emerald-950/95 border-emerald-500/50 text-white'
                : isSOS
                ? 'bg-rose-950/95 border-rose-500/60 text-white'
                : 'bg-slate-900/95 border-slate-700 text-white'
            }`}
          >
            {/* Top Channel Ribbon */}
            <div
              className={`px-3.5 py-1.5 flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider ${
                isSMS
                  ? 'bg-emerald-600/30 text-emerald-300 border-b border-emerald-500/20'
                  : isSOS
                  ? 'bg-rose-600/40 text-rose-200 border-b border-rose-500/30'
                  : 'bg-blue-600/25 text-blue-300 border-b border-slate-700/80'
              }`}
            >
              <div className="flex items-center gap-1.5">
                {isSMS ? (
                  <>
                    <MessageSquare size={12} />
                    <span>SMS Alert Dispatched</span>
                    {toast.recipientPhone && (
                      <span className="font-mono text-emerald-200/90 normal-case">
                        • {toast.recipientPhone}
                      </span>
                    )}
                  </>
                ) : isSOS ? (
                  <>
                    <Radio size={12} className="animate-ping" />
                    <span>Urgent Push Alert</span>
                  </>
                ) : (
                  <>
                    <Bell size={12} />
                    <span>Live Push Alert</span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {isSMS && (
                  <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-emerald-300">
                    <CheckCheck size={11} />
                    Delivered
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="p-0.5 rounded hover:bg-white/10 text-white/70 hover:text-white cursor-pointer"
                  aria-label="Dismiss alert"
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-3.5 flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  isSMS
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : isSOS
                    ? 'bg-rose-500/25 text-rose-300 border border-rose-500/40'
                    : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                }`}
              >
                {isSMS ? (
                  <MessageSquare size={17} />
                ) : isSOS ? (
                  <AlertTriangle size={17} />
                ) : (
                  <Bell size={17} />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <p className="text-xs font-extrabold text-white leading-snug">{toast.title}</p>
                <p className="text-[11.5px] text-slate-200/90 mt-0.5 leading-relaxed line-clamp-3">
                  {toast.message}
                </p>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-[9.5px] text-white/50 font-mono truncate">
                    {toast.provider || 'AmbulanceFinder RT'}
                  </span>
                  {toast.link && (
                    <Link
                      href={toast.link}
                      onClick={() => dismissToast(toast.id)}
                      className="text-[10.5px] font-extrabold text-amber-300 hover:text-amber-200 flex items-center gap-0.5 shrink-0"
                    >
                      <span>Open</span>
                      <ArrowRight size={11} />
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

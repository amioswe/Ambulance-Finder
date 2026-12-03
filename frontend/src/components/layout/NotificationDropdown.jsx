'use client';
// src/components/layout/NotificationDropdown.jsx
// Real-Time SMS & Browser Push Alert Notification Center (Synced with Backend MySQL + Socket.io + Cross-Tab Bus)

import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import {
  Bell,
  BellRing,
  CheckCheck,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Info,
  MessageSquare,
  Volume2,
  VolumeX,
  Send,
} from 'lucide-react';
import { useSocket } from '@/hooks/useSocket';
import { notificationAPI } from '@/lib/api';
import { getToken } from '@/lib/auth';
import {
  dispatchAlert,
  subscribeToAlerts,
  getStoredAlerts,
  saveStoredAlerts,
  isSoundEnabled,
  setSoundEnabled,
  getPushPermissionState,
  requestBrowserPushPermission,
} from '@/lib/notifications';

function formatRelativeTime(iso) {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default function NotificationDropdown({ user }) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'push' | 'sms'
  const [notifications, setNotifications] = useState([]);
  const [soundOn, setSoundOn] = useState(true);
  const [pushPermission, setPushPermission] = useState('default');
  const dropdownRef = useRef(null);
  const { socket } = useSocket();

  // Initialize preferences + load local & backend notifications
  const loadNotifications = useCallback(async () => {
    const localItems = getStoredAlerts();

    if (getToken()) {
      try {
        const res = await notificationAPI.getAll({ limit: 40 });
        const dbItems = res.data?.data?.notifications || [];
        if (Array.isArray(dbItems) && dbItems.length > 0) {
          // Merge DB items with any client-only items cleanly (dedup by id)
          const map = new Map();
          for (const n of [...dbItems, ...localItems]) {
            const key = String(n.id);
            if (!map.has(key)) map.set(key, n);
          }
          const merged = Array.from(map.values())
            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
            .slice(0, 50);
          setNotifications(merged);
          saveStoredAlerts(merged);
          return;
        }
      } catch {}
    }

    if (localItems.length > 0) {
      setNotifications(localItems);
    } else {
      const seed = [
        {
          id: 'seed_push_1',
          channel: 'push',
          type: 'system',
          title: 'Live Push & SMS Alerts Ready',
          message: 'You will receive instant SMS & Push updates on every ambulance dispatch and status change.',
          status: 'delivered',
          provider: 'Web Push & Socket.io RT',
          isRead: false,
          link: '/request',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'seed_sms_1',
          channel: 'sms',
          type: 'system',
          title: 'SMS Gateway Connected',
          message: 'Emergency SMS notifications are active for patient pickup, driver ETA, and hospital ER arrival.',
          recipientPhone: user?.phone || '+880 1700-000000',
          status: 'delivered',
          provider: 'AmbulanceFinder SMS Gateway',
          isRead: true,
          link: '/home',
          createdAt: new Date(Date.now() - 120000).toISOString(),
        },
      ];
      setNotifications(seed);
      saveStoredAlerts(seed);
    }
  }, [user?.phone]);

  useEffect(() => {
    setSoundOn(isSoundEnabled());
    setPushPermission(getPushPermissionState());
    loadNotifications();
  }, [loadNotifications]);

  // Subscribe to real-time client/cross-tab alerts
  useEffect(() => {
    const unsub = subscribeToAlerts((item) => {
      setNotifications((prev) => {
        if (prev.some((n) => String(n.id) === String(item.id))) return prev;
        return [item, ...prev].slice(0, 50);
      });
    });
    return unsub;
  }, []);

  // Subscribe to real-time Backend Socket.io events
  useEffect(() => {
    if (!socket) return;
    const handleNew = (payload) => {
      if (!payload) return;
      setNotifications((prev) => {
        if (prev.some((n) => String(n.id) === String(payload.id))) return prev;
        const next = [payload, ...prev].slice(0, 50);
        saveStoredAlerts(next);
        return next;
      });
    };
    socket.on('notification:new', handleNew);
    return () => {
      socket.off('notification:new', handleNew);
    };
  }, [socket]);

  // Close on outside click or Escape
  useEffect(() => {
    const handleOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('keydown', handleEsc);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen]);

  const unreadCount = notifications.filter((n) => !n.isRead && !n.read).length;
  const pushCount = notifications.filter((n) => n.channel === 'push' || n.channel === 'both').length;
  const smsCount = notifications.filter((n) => n.channel === 'sms' || n.channel === 'both').length;

  const filtered = notifications.filter((n) => {
    if (activeTab === 'all') return true;
    return n.channel === activeTab || n.channel === 'both';
  });

  const handleToggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
  };

  const handleEnableBrowserPush = async () => {
    const perm = await requestBrowserPushPermission();
    setPushPermission(perm);
    if (perm === 'granted') {
      dispatchAlert({
        channel: 'push',
        type: 'system',
        title: '🔔 Browser Push Notifications Enabled',
        message: 'You will now receive real-time OS desktop & mobile push alerts for emergency dispatches.',
        syncBackend: false,
      });
    }
  };

  const handleTestSMS = () => {
    dispatchAlert({
      channel: 'sms',
      type: 'enroute',
      title: 'SMS: Ambulance Unit DHA-4421 Dispatched',
      message: 'Driver Tanvir Ahmed (DHA-4421, ALS) is en route to your location. ETA: 4 mins. Hotline: 01942-809157.',
      recipientPhone: user?.phone || '+880 1700-000000',
      link: '/tracking/active_trip',
      syncBackend: true,
    });
  };

  const handleTestPush = () => {
    dispatchAlert({
      channel: 'push',
      type: 'sos',
      title: '🚨 Live Emergency Push Alert',
      message: 'Priority ALS Ambulance DHA-4421 is 0.6 km away and approaching your pickup spot.',
      link: '/tracking/active_trip',
      syncBackend: true,
    });
  };

  const handleMarkAsRead = (id) => {
    const updated = notifications.map((n) =>
      String(n.id) === String(id) ? { ...n, isRead: true, read: true } : n
    );
    setNotifications(updated);
    saveStoredAlerts(updated);
    if (getToken() && typeof id === 'number') {
      notificationAPI.markAsRead(id).catch(() => {});
    }
  };

  const handleMarkAllRead = () => {
    const updated = notifications.map((n) => ({ ...n, isRead: true, read: true }));
    setNotifications(updated);
    saveStoredAlerts(updated);
    if (getToken()) {
      notificationAPI.markAllAsRead().catch(() => {});
    }
  };

  const handleClearAll = () => {
    setNotifications([]);
    saveStoredAlerts([]);
  };

  const renderTypeIcon = (n) => {
    if (n.channel === 'sms') return <MessageSquare size={15} className="text-emerald-600 dark:text-emerald-400" />;
    if (n.type === 'sos' || n.type === 'emergency') return <AlertTriangle size={15} className="text-rose-600" />;
    if (n.type === 'completed' || n.type === 'accepted') return <CheckCircle2 size={15} className="text-emerald-600" />;
    if (n.type === 'enroute' || n.type === 'arrived' || n.type === 'hospital') return <MapPin size={15} className="text-blue-600" />;
    return <Info size={15} className="text-primary-600" />;
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell Trigger */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="relative p-2.5 rounded-xl transition-all duration-200 hover:bg-[var(--surface-2)] active:scale-95 focus:outline-none cursor-pointer"
        style={{ color: 'var(--on-surface-muted)' }}
        title="SMS & Push Alert Center"
        aria-label="Open SMS and Push notifications"
        aria-expanded={isOpen}
      >
        {unreadCount > 0 ? (
          <BellRing size={18} className="text-rose-600 dark:text-rose-400" />
        ) : (
          <Bell size={18} />
        )}
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full bg-rose-600 text-[10px] font-extrabold text-white shadow-sm ring-2 ring-[var(--nav-bg)] animate-pulse">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown Panel */}
      {isOpen && (
        <div
          className="absolute right-0 mt-2.5 w-[330px] sm:w-[390px] rounded-2xl shadow-2xl border overflow-hidden z-[2100] animate-in fade-in slide-in-from-top-2 duration-200 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
          style={{
            boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
          }}
        >
          {/* Header */}
          <div
            className="px-4 py-3 border-b flex items-center justify-between gap-2"
            style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm" style={{ color: 'var(--on-surface)' }}>
                  SMS & Push Alerts
                </span>
                {unreadCount > 0 && (
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300">
                    {unreadCount} New
                  </span>
                )}
              </div>
              <p className="text-[10.5px] text-slate-400">Real-time emergency SMS & browser push feed</p>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleToggleSound}
                className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 transition cursor-pointer"
                title={soundOn ? 'Mute alert chimes' : 'Unmute alert chimes'}
              >
                {soundOn ? <Volume2 size={15} className="text-emerald-600" /> : <VolumeX size={15} />}
              </button>
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 transition cursor-pointer"
                title="Mark all as read"
              >
                <CheckCheck size={15} />
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="p-1.5 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-950/60 text-slate-500 hover:text-rose-600 transition cursor-pointer"
                title="Clear all"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {/* Browser Push Permission & Quick Live Test Controls */}
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/50">
            <button
              type="button"
              onClick={handleEnableBrowserPush}
              disabled={pushPermission === 'granted' || pushPermission === 'unsupported'}
              className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold flex items-center gap-1 border transition cursor-pointer ${
                pushPermission === 'granted'
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600 shadow-xs'
              }`}
            >
              <BellRing size={11} />
              <span>
                {pushPermission === 'granted'
                  ? 'OS Push Active ✓'
                  : pushPermission === 'denied'
                  ? 'Push Blocked'
                  : 'Enable OS Push'}
              </span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleTestSMS}
                className="px-2 py-1 rounded-lg text-[10.5px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 shadow-xs transition active:scale-95 cursor-pointer"
                title="Trigger a live SMS dispatch preview"
              >
                <Send size={10} />
                <span>Test SMS</span>
              </button>
              <button
                type="button"
                onClick={handleTestPush}
                className="px-2 py-1 rounded-lg text-[10.5px] font-bold bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1 shadow-xs transition active:scale-95 cursor-pointer"
                title="Trigger a live emergency push alert"
              >
                <Bell size={10} />
                <span>Test Push</span>
              </button>
            </div>
          </div>

          {/* Channel Filter Tabs */}
          <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-1.5 text-[11px] font-bold">
            {[
              { id: 'all', label: `All (${notifications.length})` },
              { id: 'push', label: `🔔 Push (${pushCount})` },
              { id: 'sms', label: `💬 SMS (${smsCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-1.5 rounded-xl transition cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Feed List */}
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <Bell size={28} className="mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                <p className="text-xs font-bold text-slate-500">No alerts in this channel yet</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Click &quot;Test SMS&quot; or &quot;Test Push&quot; above to preview live delivery.
                </p>
              </div>
            ) : (
              filtered.map((n) => {
                const unread = !n.isRead && !n.read;
                const isSMS = n.channel === 'sms';

                const inner = (
                  <div
                    onClick={() => handleMarkAsRead(n.id)}
                    className={`px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                      unread
                        ? 'bg-rose-50/40 dark:bg-rose-950/15 hover:bg-rose-50/70 dark:hover:bg-rose-950/25'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 border ${
                        isSMS
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800'
                          : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900'
                      }`}
                    >
                      {renderTypeIcon(n)}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[9.5px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                            isSMS
                              ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                              : 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {isSMS ? `💬 SMS${n.recipientPhone ? ` • ${n.recipientPhone}` : ''}` : '🔔 Push Alert'}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {formatRelativeTime(n.createdAt)}
                        </span>
                      </div>

                      <p className="text-xs font-bold mt-1 leading-snug" style={{ color: 'var(--on-surface)' }}>
                        {n.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed line-clamp-2">
                        {n.message}
                      </p>

                      {isSMS && (
                        <div className="mt-1 flex items-center justify-between text-[9.5px] text-emerald-600 dark:text-emerald-400 font-semibold">
                          <span>{n.provider || 'AmbulanceFinder SMS Gateway'}</span>
                          <span className="flex items-center gap-0.5">
                            <CheckCheck size={11} /> Delivered
                          </span>
                        </div>
                      )}
                    </div>

                    {unread && <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0 mt-2" />}
                  </div>
                );

                return n.link ? (
                  <Link key={n.id} href={n.link} onClick={() => setIsOpen(false)} className="block">
                    {inner}
                  </Link>
                ) : (
                  <div key={n.id}>{inner}</div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

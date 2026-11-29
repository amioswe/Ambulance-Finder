'use client';
// src/components/layout/BottomNav.jsx — Theme-Aware & Role-Responsive Mobile Nav

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  MapPin,
  PlusCircle,
  Clock,
  User,
  LayoutDashboard,
  Navigation,
  Shield,
  BookOpen,
} from 'lucide-react';
import { getUser } from '@/lib/auth';

export default function BottomNav() {
  const pathname = usePathname();
  const [user, setUser] = useState(null);

  useEffect(() => {
    setUser(getUser());
  }, []);

  // Determine items based on user role
  const getNavItems = () => {
    if (user?.role === 'driver') {
      return [
        { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { href: '/active', label: 'Active Trip', icon: Navigation, highlight: true },
        { href: '/history', label: 'History', icon: Clock },
        { href: '/profile', label: 'Profile', icon: User },
      ];
    }

    if (user?.role === 'admin') {
      return [
        { href: '/admin', label: 'Admin', icon: Shield },
        { href: '/home', label: 'Live Radar', icon: MapPin },
        { href: '/admin/bookings', label: 'Bookings', icon: BookOpen },
        { href: '/profile', label: 'Profile', icon: User },
      ];
    }

    // Default User / Guest
    return [
      { href: '/home', label: 'Radar', icon: MapPin },
      { href: '/request', label: 'Request', icon: PlusCircle, highlight: true },
      { href: '/history', label: 'History', icon: Clock },
      { href: '/profile', label: 'Profile', icon: User },
    ];
  };

  const navItems = getNavItems();

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-40 backdrop-blur-xl lg:hidden select-none transition-all duration-300"
      style={{
        background: 'var(--nav-bg)',
        borderTop: '1px solid var(--border)',
        boxShadow: '0 -4px 20px rgba(0,0,0,0.06)',
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom, 0px))',
      }}
      aria-label="Mobile Bottom Navigation"
    >
      <div className="flex items-stretch px-2 pt-1.5 pb-1">
        {navItems.map(({ href, label, icon: Icon, highlight }) => {
          const isActive =
            pathname === href || (href !== '/' && href !== '/admin' && pathname.startsWith(href + '/'));

          return (
            <Link
              key={href}
              href={href}
              className="flex-1 flex flex-col items-center justify-center py-1.5 gap-1 text-[11px] font-semibold transition-all duration-200 active:scale-95 touch-manipulation"
              style={{
                color: isActive ? 'var(--primary)' : 'var(--on-surface-subtle)',
              }}
            >
              <div
                className={[
                  'relative p-1.5 sm:p-2 rounded-xl transition-all duration-200',
                  isActive ? 'bg-[var(--primary-muted)] scale-105' : 'hover:bg-[var(--surface-2)]',
                  highlight && !isActive
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-500/30 dark:shadow-rose-950/50'
                    : '',
                ].join(' ')}
              >
                <Icon
                  size={19}
                  strokeWidth={isActive ? 2.5 : 2}
                  color={highlight && !isActive ? '#ffffff' : undefined}
                />
                {highlight && (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-rose-400 rounded-full ring-2 ring-[var(--nav-bg)] animate-pulse" />
                )}
              </div>
              <span
                className={`truncate max-w-[68px] ${
                  isActive ? 'font-bold' : 'font-medium'
                }`}
                style={{
                  color: highlight && !isActive ? 'var(--primary)' : undefined,
                }}
              >
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

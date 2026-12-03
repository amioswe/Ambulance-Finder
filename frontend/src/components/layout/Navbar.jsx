'use client';
// src/components/layout/Navbar.jsx — Theme-Aware, Desktop & Mobile Navigation Drawer

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import {
  LogOut,
  User,
  Home,
  MapPin,
  PlusCircle,
  Clock,
  Menu,
  X,
  LayoutDashboard,
  Navigation,
  Shield,
  ChevronRight,
  PhoneCall,
  BookOpen,
  Ambulance,
  Users,
  BarChart3,
  Settings,
} from 'lucide-react';
import { getUser, removeToken } from '@/lib/auth';
import ThemeToggle from '@/components/ui/ThemeToggle';
import NotificationDropdown from './NotificationDropdown';

export default function Navbar({ title = 'AmbulanceFinder' }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    setUser(getUser());
  }, []);

  // Close mobile drawer on route navigation
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Lock body scroll when mobile menu is active
  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileMenuOpen]);

  // Close on Escape key press
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleLogout = () => {
    removeToken();
    setMobileMenuOpen(false);
    router.push('/login');
  };

  const closeMobileMenu = () => setMobileMenuOpen(false);

  // Automatically close mobile menu if viewport expands to desktop size (>= 768px)
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 768) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const initials = user?.name
    ? user.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2)
    : 'U';

  const roleStyles = {
    admin:
      'bg-purple-100 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-200 dark:border-purple-500/20',
    driver:
      'bg-emerald-100 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20',
    user:
      'bg-blue-100 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-500/20',
  };

  // Mobile navigation links based on role
  const getNavLinks = () => {
    if (user?.role === 'admin') {
      return [
        { href: '/admin', label: 'Admin Overview', icon: LayoutDashboard },
        { href: '/admin/bookings', label: 'Bookings Management', icon: BookOpen },
        { href: '/admin/ambulances', label: 'Ambulance Fleet', icon: Ambulance },
        { href: '/admin/drivers', label: 'Drivers Directory', icon: Users },
        { href: '/admin/reports', label: 'Reports & Analytics', icon: BarChart3 },
        { href: '/admin/settings', label: 'System Settings', icon: Settings },
        { href: '/home', label: 'Live Radar Map', icon: MapPin },
      ];
    }
    if (user?.role === 'driver') {
      return [
        { href: '/dashboard', label: 'Driver Dashboard', icon: LayoutDashboard },
        { href: '/active', label: 'Active Trip Navigation', icon: Navigation },
        { href: '/history', label: 'Trip History', icon: Clock },
        { href: '/profile', label: 'Driver Profile', icon: User },
      ];
    }
    // Default User / Guest links
    return [
      { href: '/', label: 'Home Page', icon: Home },
      { href: '/home', label: 'Live Ambulance Radar', icon: MapPin },
      { href: '/request', label: 'Request Ambulance', icon: PlusCircle },
      { href: '/history', label: 'Booking History', icon: Clock },
      { href: '/profile', label: 'My Profile', icon: User },
    ];
  };

  const navLinks = getNavLinks();

  return (
    <>
      <nav
        className="sticky top-0 z-[2000] backdrop-blur-xl"
        style={{
          background: 'var(--nav-bg)',
          borderBottom: '1px solid var(--nav-border)',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-4 h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Logo — Always navigates to '/' */}
          <Link
            href="/"
            onClick={closeMobileMenu}
            className="flex items-center gap-2 group shrink-0 cursor-pointer"
            title="Go to Home Page"
          >
            <div className="w-8 h-8 sm:w-9 sm:h-9 bg-primary-600 rounded-xl flex items-center justify-center text-base shadow-md group-hover:bg-primary-500 group-hover:scale-105 transition-all">
              🚑
            </div>
            <span
              className="font-bold text-sm sm:text-base tracking-tight group-hover:opacity-85 transition-opacity"
              style={{ color: 'var(--on-surface)' }}
            >
              Ambulance
              <span className="text-primary-600 dark:text-primary-400">Finder</span>
            </span>
          </Link>

          {/* Optional Title (shows on tablets/desktop or if meaningful) */}
          {title !== 'AmbulanceFinder' && (
            <span
              className="hidden lg:block text-xs font-semibold px-2 py-1 rounded-md border"
              style={{
                color: 'var(--on-surface-muted)',
                borderColor: 'var(--border)',
                background: 'var(--surface-2)',
              }}
            >
              {title}
            </span>
          )}

          {/* Desktop Navigation Links */}
          <div className="hidden md:flex items-center gap-1.5 ml-2">
            <Link
              href="/"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                pathname === '/'
                  ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-400 font-bold'
                  : 'text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-2)]'
              }`}
            >
              <Home size={14} />
              <span>Home</span>
            </Link>

            {(!user || user.role === 'user') && (
              <>
                <Link
                  href="/home"
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    pathname === '/home'
                      ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-400 font-bold'
                      : 'text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <MapPin size={14} />
                  <span>Live Map</span>
                </Link>
                <Link
                  href="/request"
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    pathname === '/request'
                      ? 'bg-primary-600 text-white shadow-sm shadow-primary-500/30'
                      : 'text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <PlusCircle size={14} />
                  <span>Request</span>
                </Link>
                <Link
                  href="/history"
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    pathname === '/history'
                      ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-400 font-bold'
                      : 'text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <Clock size={14} />
                  <span>History</span>
                </Link>
              </>
            )}

            {user?.role === 'driver' && (
              <>
                <Link
                  href="/dashboard"
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    pathname === '/dashboard'
                      ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-400 font-bold'
                      : 'text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  Dashboard
                </Link>
                <Link
                  href="/active"
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                    pathname === '/active'
                      ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-400 font-bold'
                      : 'text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  Active Trip
                </Link>
              </>
            )}

            {user?.role === 'admin' && (
              <Link
                href="/admin"
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  pathname.startsWith('/admin')
                    ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-400 font-bold'
                    : 'text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] hover:bg-[var(--surface-2)]'
                }`}
              >
                <Shield size={14} />
                <span>Admin Panel</span>
              </Link>
            )}
          </div>

          {/* Right side controls */}
          <div className="flex items-center gap-1 sm:gap-1.5 ml-auto">
            {/* Theme toggle */}
            <ThemeToggle />

            {/* Notification Dropdown */}
            <NotificationDropdown user={user} />

            {/* Desktop User Avatar / Status */}
            {user ? (
              <div className="hidden md:flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-[var(--surface-2)] transition-colors">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-primary-500 to-primary-700 text-white flex items-center justify-center text-xs font-bold shadow-sm">
                  {initials}
                </div>
                <div className="hidden lg:block text-left">
                  <p
                    className="text-xs font-semibold leading-tight max-w-[110px] truncate"
                    style={{ color: 'var(--on-surface)' }}
                  >
                    {user.name}
                  </p>
                  <span
                    className={`text-[10px] font-medium px-1.5 py-0.2 rounded capitalize ${
                      roleStyles[user.role] || roleStyles.user
                    }`}
                  >
                    {user.role}
                  </span>
                </div>
              </div>
            ) : (
              <Link
                href="/login"
                className="hidden md:inline-flex text-xs font-semibold px-3 py-1.5 rounded-xl border hover:bg-[var(--surface-2)] transition-colors"
                style={{
                  color: 'var(--on-surface)',
                  borderColor: 'var(--border)',
                }}
              >
                Sign In
              </Link>
            )}

            {/* Desktop Logout Button */}
            {user && (
              <button
                onClick={handleLogout}
                className="hidden md:flex p-2 rounded-xl transition-colors hover:bg-red-50 dark:hover:bg-red-500/10 text-[var(--on-surface-subtle)] hover:text-red-600 dark:hover:text-red-400"
                title="Logout"
                aria-label="Logout"
              >
                <LogOut size={16} />
              </button>
            )}

            {/* Mobile Hamburger Menu Toggle Button */}
            <button
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="p-2 rounded-xl transition-all duration-200 hover:bg-[var(--surface-2)] text-[var(--on-surface-muted)] hover:text-[var(--on-surface)] md:hidden focus:outline-none focus:ring-2 focus:ring-primary-500/20"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? (
                <X size={20} className="text-primary-600 dark:text-primary-400" />
              ) : (
                <Menu size={20} />
              )}
            </button>
          </div>
        </div>
      </nav>

      {/* ─── Mobile Navigation Drawer & Backdrop ──────────────────────────── */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 top-16 z-[1900] md:hidden flex flex-col justify-start">
          {/* Backdrop Overlay with blur */}
          <div
            className="fixed inset-0 top-16 bg-slate-950/50 backdrop-blur-sm transition-opacity duration-300 animate-in fade-in"
            onClick={closeMobileMenu}
            aria-hidden="true"
          />

          {/* Drawer Sheet */}
          <div
            ref={menuRef}
            onClick={(e) => {
              if (e.target.closest('a')) {
                closeMobileMenu();
              }
            }}
            className="relative w-full max-h-[calc(100vh-4.5rem)] overflow-y-auto border-b shadow-2xl transition-all duration-300 ease-out animate-in slide-in-from-top-4"
            style={{
              background: 'var(--surface)',
              borderColor: 'var(--border)',
            }}
          >
            <div className="p-4 space-y-4">
              {/* User Profile Banner or Guest Prompt */}
              {user ? (
                <div
                  className="p-3.5 rounded-2xl border flex items-center justify-between gap-3 shadow-xs"
                  style={{
                    background: 'var(--surface-2)',
                    borderColor: 'var(--border)',
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary-500 to-primary-700 text-white flex items-center justify-center text-sm font-bold shadow-md shrink-0">
                      {initials}
                    </div>
                    <div className="min-w-0">
                      <p
                        className="text-sm font-bold truncate leading-tight"
                        style={{ color: 'var(--on-surface)' }}
                      >
                        {user.name}
                      </p>
                      <p
                        className="text-xs truncate"
                        style={{ color: 'var(--on-surface-subtle)' }}
                      >
                        {user.email || 'Authenticated User'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-md capitalize shrink-0 ${
                      roleStyles[user.role] || roleStyles.user
                    }`}
                  >
                    {user.role}
                  </span>
                </div>
              ) : (
                <div
                  className="p-3.5 rounded-2xl border flex items-center justify-between gap-3"
                  style={{
                    background: 'var(--surface-2)',
                    borderColor: 'var(--border)',
                  }}
                >
                  <div>
                    <p className="text-sm font-bold" style={{ color: 'var(--on-surface)' }}>
                      Welcome to AmbulanceFinder
                    </p>
                    <p className="text-xs" style={{ color: 'var(--on-surface-subtle)' }}>
                      Log in to book and track ambulances in real-time
                    </p>
                  </div>
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="px-3.5 py-1.5 rounded-xl bg-primary-600 text-white text-xs font-bold shadow-sm hover:bg-primary-500 shrink-0"
                  >
                    Sign In
                  </Link>
                </div>
              )}

              {/* Quick Action Emergency Request Banner */}
              {(!user || user.role === 'user') && (
                <Link
                  href="/request"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center gap-2 w-full py-3 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-600 text-white font-bold text-sm shadow-md shadow-rose-600/25 transition-all"
                >
                  <span className="text-lg animate-pulse">🚑</span>
                  <span>Instant Ambulance Request</span>
                </Link>
              )}

              {user?.role === 'driver' && (
                <Link
                  href="/active"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center gap-2 w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold text-sm shadow-md shadow-emerald-600/25 transition-all"
                >
                  <Navigation size={18} className="animate-spin" />
                  <span>Resume Active Trip</span>
                </Link>
              )}

              {/* Navigation Links List */}
              <div className="space-y-1">
                <p
                  className="text-[11px] font-bold uppercase tracking-wider px-2 py-1"
                  style={{ color: 'var(--on-surface-subtle)' }}
                >
                  Navigation Menu
                </p>

                {navLinks.map(({ href, label, icon: Icon }) => {
                  const isActive =
                    pathname === href ||
                    (href !== '/' && href !== '/admin' && pathname.startsWith(href));

                  return (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                        isActive
                          ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-400 font-bold border border-primary-200/60 dark:border-primary-800/60 shadow-xs'
                          : 'hover:bg-[var(--surface-2)] text-[var(--on-surface-muted)] hover:text-[var(--on-surface)]'
                      }`}
                    >
                      <div
                        className={`p-1.5 rounded-lg ${
                          isActive
                            ? 'bg-primary-600 text-white'
                            : 'bg-[var(--surface-2)] text-[var(--on-surface-muted)]'
                        }`}
                      >
                        <Icon size={16} />
                      </div>
                      <span className="flex-1">{label}</span>
                      <ChevronRight
                        size={14}
                        className={
                          isActive
                            ? 'text-primary-600 dark:text-primary-400'
                            : 'text-[var(--on-surface-subtle)]'
                        }
                      />
                    </Link>
                  );
                })}
              </div>

              {/* 24/7 Hotline Bar */}
              <div
                className="p-3 rounded-xl border flex items-center justify-between text-xs"
                style={{
                  background: 'var(--surface-2)',
                  borderColor: 'var(--border)',
                }}
              >
                <div className="flex items-center gap-2">
                  <PhoneCall size={14} className="text-rose-500 animate-bounce" />
                  <span className="font-semibold" style={{ color: 'var(--on-surface)' }}>
                    National Emergency:
                  </span>
                </div>
                <a
                  href="tel:999"
                  onClick={closeMobileMenu}
                  className="font-bold text-rose-600 dark:text-rose-400 hover:underline px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/40"
                >
                  Dial 999
                </a>
              </div>

              {/* Logout Option for Mobile */}
              {user && (
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border text-sm font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                  style={{ borderColor: 'rgba(239, 68, 68, 0.25)' }}
                >
                  <LogOut size={16} />
                  <span>Log Out from Account</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

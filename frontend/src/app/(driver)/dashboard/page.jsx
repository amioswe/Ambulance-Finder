'use client';
// src/app/(driver)/dashboard/page.jsx — Modern Driver Cockpit & Real-time Emergency Dispatch Radar

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  MapPin, Phone, AlertCircle, Navigation, Power, CheckCircle2,
  XCircle, Clock, ShieldCheck, Activity, Award, Radio, ChevronRight,
  Sparkles, Compass, AlertTriangle, ArrowRight, Zap, Check
} from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Badge from '@/components/ui/Badge';
import { driverAPI } from '@/lib/api';
import { useSocket } from '@/hooks/useSocket';
import { subscribeToPendingRequests, acceptAmbulanceRequest } from '@/lib/firebaseTracking';
import { dispatchAlert } from '@/lib/notifications';

export default function DriverDashboard() {
  const router = useRouter();
  const { on, off, emit } = useSocket();
  const [isOnline, setIsOnline] = useState(true); // Default to online so incoming trips show immediately
  const [incomingRequest, setIncomingRequest] = useState(null);
  const [activeTrip, setActiveTrip] = useState(null);
  const [toggling, setToggling] = useState(false);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    const handleIncoming = (data) => setIncomingRequest(data);
    const handleCancelled = () => setIncomingRequest(null);
    on('booking:incoming', handleIncoming);
    on('booking:cancelled', handleCancelled);
    return () => {
      off('booking:incoming', handleIncoming);
      off('booking:cancelled', handleCancelled);
    };
  }, [on, off]);

  // Real Firebase Realtime Database + localStorage fallback listener for incoming requests
  useEffect(() => {
    if (!isOnline) {
      setIncomingRequest(null);
      return;
    }

    const loadLocalFallbackRequest = () => {
      try {
        const raw = localStorage.getItem('last_emergency_booking');
        if (!raw) return;
        const b = JSON.parse(raw);
        if (b && b.id && !activeTrip) {
          setIncomingRequest((prev) => prev || {
            _id: b.id,
            requestId: b.id,
            patientName: b.patientName || 'Emergency Patient',
            emergencyType: b.emergencyType || 'general',
            requestMode: b.requestMode || (b.emergencyType === 'general' ? 'general' : 'emergency'),
            estimatedFare: b.estimatedFare || 2250,
            scheduledTime: b.scheduledTime || null,
            pickupLocation: b.pickupAddress || 'Khilkhet, Dhaka',
            pickupCoords: { lat: Number(b.pickupLat || 23.8282), lng: Number(b.pickupLng || 90.4163) },
            destination: b.destination || 'Kurmitola General Hospital',
            destinationCoords: (b.destinationLat && b.destinationLng)
              ? { lat: Number(b.destinationLat), lng: Number(b.destinationLng) }
              : { lat: 23.8188, lng: 90.4074 },
            estimatedDistance: 1.8,
            ambulanceType: b.ambulanceType || 'Advanced Life Support',
            user: { phone: b.phone || '+880 1700-000000' },
            notes: b.notes || 'Trauma stabilization & urgent hospital transfer',
          });
        }
      } catch { }
    };

    loadLocalFallbackRequest();
    const onStorage = (e) => {
      if (e.key === 'last_emergency_booking') loadLocalFallbackRequest();
    };
    window.addEventListener('storage', onStorage);

    const unsubFirebase = subscribeToPendingRequests((requests) => {
      if (requests && requests.length > 0 && !activeTrip) {
        const topReq = requests[0];
        setIncomingRequest({
          _id: topReq.requestId,
          requestId: topReq.requestId,
          patientName: topReq.patientDetails?.name || 'Emergency Patient',
          emergencyType: topReq.patientDetails?.emergencyType || 'General Emergency',
          requestMode: topReq.patientDetails?.requestMode || (topReq.patientDetails?.emergencyType === 'general' ? 'general' : 'emergency'),
          estimatedFare: topReq.patientDetails?.estimatedFare || 2250,
          scheduledTime: topReq.patientDetails?.scheduledTime || null,
          pickupLocation: topReq.pickup?.address || 'Current Patient Location',
          pickupCoords: { lat: topReq.pickup?.lat || 23.8282, lng: topReq.pickup?.lng || 90.4163 },
          destination: topReq.destination?.name || 'Kurmitola General Hospital',
          destinationCoords: (topReq.destination?.lat && topReq.destination?.lng)
            ? { lat: Number(topReq.destination.lat), lng: Number(topReq.destination.lng) }
            : { lat: 23.8188, lng: 90.4074 },
          estimatedDistance: 1.8,
          ambulanceType: topReq.patientDetails?.ambulanceType || 'Advanced Life Support',
          user: { phone: topReq.patientDetails?.phone || '+880 1700-000000' },
          notes: topReq.patientDetails?.notes || '',
        });
      }
    });

    return () => {
      window.removeEventListener('storage', onStorage);
      unsubFirebase();
    };
  }, [isOnline, activeTrip]);

  const handleToggleOnline = async () => {
    setToggling(true);
    try {
      try {
        await driverAPI.toggleOnline(!isOnline);
      } catch { }
      emit('driver:status', { isOnline: !isOnline });
      setIsOnline((v) => !v);
      if (isOnline) setIncomingRequest(null);
    } finally {
      setToggling(false);
    }
  };

  const handleAccept = async () => {
    if (!incomingRequest) return;
    setAccepting(true);
    try {
      const reqId = incomingRequest.requestId || incomingRequest._id || 'active_trip';

      const pLat = incomingRequest.pickupCoords?.lat;
      const pLng = incomingRequest.pickupCoords?.lng;
      // Place driver cleanly ~0.6–0.7 km away from patient's actual pickup point (matches nearest DHA-4421 unit)
      const driverStartLat = typeof pLat === 'number' ? Number((pLat + 0.0038).toFixed(6)) : 23.8231;
      const driverStartLng = typeof pLng === 'number' ? Number((pLng + 0.0044).toFixed(6)) : 90.4263;

      try {
        localStorage.setItem('driver_active_trip', JSON.stringify({
          _id: reqId,
          status: 'Accepted',
          patientName: incomingRequest.patientName,
          emergencyType: incomingRequest.emergencyType,
          requestMode: incomingRequest.requestMode,
          estimatedFare: incomingRequest.estimatedFare,
          ambulanceType: incomingRequest.ambulanceType,
          pickupLocation: incomingRequest.pickupLocation,
          userLocation: incomingRequest.pickupCoords || { lat: driverStartLat - 0.0038, lng: driverStartLng - 0.0044 },
          destination: incomingRequest.destination,
          destinationHospital: incomingRequest.destinationCoords
            ? { name: incomingRequest.destination, lat: incomingRequest.destinationCoords.lat, lng: incomingRequest.destinationCoords.lng }
            : null,
          userPhone: incomingRequest.user?.phone || '+880 1700-000000',
          driverStart: { lat: driverStartLat, lng: driverStartLng },
        }));
        localStorage.removeItem('last_emergency_booking');
        const existingBooking = localStorage.getItem(`booking_${reqId}`);
        if (existingBooking) {
          const parsed = JSON.parse(existingBooking);
          parsed.status = 'Accepted';
          localStorage.setItem(`booking_${reqId}`, JSON.stringify(parsed));
          localStorage.setItem('current_active_booking', JSON.stringify(parsed));
        }
      } catch { }

      try {
        // Roadmap Step 4: Driver accepts request via transaction using nearby station coordinates
        await acceptAmbulanceRequest(reqId, {
          uid: 'driver_dha_4421',
          name: 'Tanvir Ahmed Tonmoy',
          phone: '01942809157',
          vehicleNumber: 'DHA-4421',
          rating: 4.9,
          lat: driverStartLat,
          lng: driverStartLng,
        });

        await driverAPI.updateBookingStatus(reqId, 'Accepted');
      } catch (e) {
        console.warn('Accept booking error:', e);
        if (e?.response?.status === 409) {
          alert(e.response?.data?.message || 'This trip has already been accepted by another driver.');
          setIncomingRequest(null);
          return;
        }
      }

      setActiveTrip(incomingRequest);
      setIncomingRequest(null);

      // Fire live SMS & Push Alert confirming driver acceptance to patient & dashboard
      dispatchAlert({
        channel: 'both',
        type: 'accepted',
        title: '🚑 Driver Accepted SOS Request!',
        message: `Tanvir Ahmed Tonmoy (Unit DHA-4421) accepted pickup for ${incomingRequest.patientName} at ${incomingRequest.pickupLocation}. ETA ~4 mins.`,
        recipientPhone: incomingRequest.user?.phone || '+880 1700-000000',
        bookingId: reqId,
        link: `/tracking/${reqId}`,
        syncBackend: false,
      });

      router.push(`/active?id=${reqId}`);
    } finally {
      setAccepting(false);
    }
  };

  const handleReject = () => {
    setIncomingRequest(null);
  };

  return (
    <div className="min-h-screen bg-slate-50/70 text-gray-900 flex flex-col">
      <Navbar />

      <main className="flex-1 max-w-4xl mx-auto w-full px-4 py-6 space-y-6">

        {/* ── Driver Cockpit Status Card ── */}
        <div className="bg-white rounded-3xl border border-gray-200/80 p-5 sm:p-6 shadow-sm relative overflow-hidden">
          {/* Subtle decorative glow */}
          <div className="absolute top-0 right-0 w-64 h-64 bg-emerald-500/5 rounded-full blur-3xl pointer-events-none" />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-gray-100">
            <div className="flex items-center gap-3.5">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-rose-500 to-red-600 text-white flex items-center justify-center text-2xl font-black shadow-md shadow-rose-200 shrink-0">
                🚑
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-bold text-gray-900">Driver Dispatch Console</h1>
                  <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${isOnline
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-gray-100 text-gray-500 border-gray-200'
                    }`}>
                    {isOnline ? '🟢 Live On Radar' : '⚪ Standby Offline'}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5 font-medium flex items-center gap-2">
                  <span>Unit: <strong className="text-gray-800">DHA-AMB-4421</strong> (Advanced ALS)</span>
                  <span>•</span>
                  <span>Pilot: <strong className="text-gray-800">Tanvir Ahmed</strong></span>
                </p>
              </div>
            </div>

            {/* Online Toggle Switcher */}
            <div className="flex items-center gap-3 bg-gray-50 p-2 sm:p-2.5 rounded-2xl border border-gray-200/70 self-start sm:self-auto">
              <div className="text-right">
                <span className="text-[11px] font-bold text-gray-500 block uppercase tracking-wider">Shift Status</span>
                <span className={`text-xs font-black ${isOnline ? 'text-emerald-600' : 'text-gray-400'}`}>
                  {isOnline ? 'Online — Ready' : 'Offline'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleToggleOnline}
                disabled={toggling}
                className={`relative w-14 h-8 rounded-full transition-all duration-300 focus:outline-none p-1 ${isOnline ? 'bg-emerald-500 shadow-md shadow-emerald-200' : 'bg-gray-300'
                  } ${toggling ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                title="Toggle Duty Status"
              >
                <div
                  className={`w-6 h-6 bg-white rounded-full shadow-md transition-all duration-300 flex items-center justify-center text-[10px] ${isOnline ? 'translate-x-6 text-emerald-600 font-bold' : 'translate-x-0 text-gray-400'
                    }`}
                >
                  {isOnline ? '✓' : ''}
                </div>
              </button>
            </div>
          </div>

          {/* 4-Metric Telemetry Stats HUD */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
            <div className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/70 rounded-2xl p-3.5 transition-all text-left">
              <div className="flex items-center justify-between text-emerald-600 mb-1">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-gray-400">Today&apos;s Trips</span>
                <Navigation size={14} />
              </div>
              <p className="text-2xl font-black text-gray-900 tracking-tight">12</p>
              <p className="text-[10px] text-emerald-600 font-semibold mt-0.5">100% Completed</p>
            </div>

            <div className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/70 rounded-2xl p-3.5 transition-all text-left">
              <div className="flex items-center justify-between text-blue-600 mb-1">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-gray-400">Total Earnings</span>
                <span className="text-xs font-bold font-mono">BDT</span>
              </div>
              <p className="text-2xl font-black text-blue-700 tracking-tight">3,200</p>
              <p className="text-[10px] text-blue-600 font-semibold mt-0.5">Avg BDT 800/ride</p>
            </div>

            <div className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/70 rounded-2xl p-3.5 transition-all text-left">
              <div className="flex items-center justify-between text-amber-500 mb-1">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-gray-400">Driver Rating</span>
                <Award size={14} />
              </div>
              <div className="flex items-baseline gap-1">
                <p className="text-2xl font-black text-gray-900 tracking-tight">4.9</p>
                <span className="text-amber-500 text-sm">★</span>
              </div>
              <p className="text-[10px] text-gray-500 font-medium mt-0.5">From 540+ patients</p>
            </div>

            <div className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/70 rounded-2xl p-3.5 transition-all text-left">
              <div className="flex items-center justify-between text-rose-600 mb-1">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-gray-400">Response Speed</span>
                <Zap size={14} />
              </div>
              <p className="text-2xl font-black text-gray-900 tracking-tight">3.4 <span className="text-xs font-bold text-gray-500">min</span></p>
              <p className="text-[10px] text-rose-600 font-semibold mt-0.5">Top 5% in Dhaka</p>
            </div>
          </div>
        </div>

        {/* ── Active Trip In Progress Card (if any) ── */}
        {activeTrip && (
          <div className="bg-gradient-to-r from-emerald-600 to-teal-700 rounded-3xl p-5 text-white shadow-lg shadow-emerald-200/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-2xl shrink-0">
                🚨
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold bg-white text-emerald-800 px-2 py-0.5 rounded-full uppercase tracking-wider">
                    Trip In Progress
                  </span>
                  <span className="text-xs text-white/80">• Heading to Patient</span>
                </div>
                <h3 className="text-lg font-bold mt-0.5">{activeTrip.patientName}</h3>
                <p className="text-xs text-white/80">{activeTrip.pickupLocation}</p>
              </div>
            </div>

            <Link
              href="/active"
              className="px-5 py-2.5 rounded-xl text-xs font-bold bg-white text-emerald-800 hover:bg-emerald-50 shadow-md transition-all active:scale-95 text-center flex items-center justify-center gap-1.5"
            >
              <span>Open Live Cockpit</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        )}

        {/* ── INCOMING EMERGENCY DISPATCH CARD (Ultra-clean, High-Contrast Redesign) ── */}
        {incomingRequest && (
          <div className="bg-white rounded-3xl border-2 border-rose-500 shadow-2xl shadow-rose-500/15 overflow-hidden animate-in fade-in slide-in-from-bottom duration-300">
            {/* Header Strobe Ribbon */}
            <div className="bg-gradient-to-r from-rose-600 via-red-600 to-rose-700 text-white px-5 py-3 flex items-center justify-between shadow-xs">
              <div className="flex items-center gap-2.5">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-90"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-white"></span>
                </span>
                <span className="font-black text-xs sm:text-sm tracking-wide uppercase flex items-center gap-1.5">
                  <span>🚨 Priority Dispatch Alert!</span>
                  <span className="text-[10px] font-bold bg-white/25 px-2 py-0.5 rounded-full">
                    {incomingRequest.requestMode === 'general' ? 'Standard Transfer' : 'Emergency SOS'}
                  </span>
                </span>
              </div>

              {incomingRequest.estimatedFare && (
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-white/80 block leading-tight">Fare</span>
                  <span className="text-sm font-black text-white font-mono">BDT {incomingRequest.estimatedFare.toLocaleString()}</span>
                </div>
              )}
            </div>

            <div className="p-5 sm:p-6 space-y-4">
              {/* Patient Identity & Medical Tag Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-gray-100">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center text-lg font-black shrink-0 border border-rose-100">
                    👤
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-black text-gray-900 tracking-tight flex items-center gap-2">
                      <span>{incomingRequest.patientName}</span>
                    </h2>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full capitalize">
                        • {incomingRequest.emergencyType}
                      </span>
                      <span className="text-[10px] font-semibold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                        {incomingRequest.ambulanceType}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Est. Proximity</span>
                  <span className="text-sm font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl border border-emerald-200 inline-block">
                    📍 {incomingRequest.estimatedDistance || 1.8} km away (~4m)
                  </span>
                </div>
              </div>

              {/* Clean Connected Route Timeline (Uber/Careem Style) */}
              <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200/80 space-y-3.5 relative">

                {/* 1. Pickup Point */}
                <div className="flex items-start gap-3 relative">
                  <div className="w-8 h-8 rounded-xl bg-rose-500 text-white flex items-center justify-center text-sm font-bold shadow-xs shrink-0 mt-0.5">
                    📍
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] font-bold text-rose-600 uppercase tracking-wider block">Pickup Spot (Patient Location)</span>
                    <p className="text-sm font-bold text-gray-900 mt-0.5">{incomingRequest.pickupLocation}</p>
                    <p className="text-[11px] text-gray-500 mt-0.5">Ready for immediate roadside triage & dispatch</p>
                  </div>
                </div>

                {/* Connecting Line */}
                <div className="ml-4 pl-0 border-l-2 border-dashed border-gray-300 h-3 my-0.5" />

                {/* 2. Destination Hospital */}
                <div className="flex items-start gap-3 relative">
                  <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center text-sm font-bold shadow-xs shrink-0 mt-0.5">
                    🏥
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">Destination Hospital ER</span>
                    <p className="text-sm font-bold text-emerald-900 mt-0.5">
                      {incomingRequest.destination || 'Kurmitola General Hospital ER'}
                    </p>
                    <p className="text-[11px] text-gray-500 mt-0.5">Acute trauma care & emergency admission ready</p>
                  </div>
                </div>

                {/* Patient Direct Contact Pill */}
                {incomingRequest.user?.phone && (
                  <div className="pt-2.5 border-t border-slate-200/80 flex items-center justify-between text-xs">
                    <span className="text-gray-500 font-medium">Patient Direct Line:</span>
                    <a
                      href={`tel:${incomingRequest.user.phone}`}
                      className="font-mono font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 transition"
                    >
                      <Phone size={11} />
                      <span>{incomingRequest.user.phone}</span>
                    </a>
                  </div>
                )}
              </div>

              {/* Action Buttons: Decline vs Accept */}
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleReject}
                  className="w-full py-3 px-4 rounded-2xl text-xs sm:text-sm font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 hover:text-gray-900 transition-all active:scale-98 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <XCircle size={17} className="text-gray-500" />
                  <span>Decline</span>
                </button>

                <button
                  type="button"
                  onClick={handleAccept}
                  disabled={accepting}
                  className="w-full py-3 px-4 rounded-2xl text-xs sm:text-sm font-black text-white bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 shadow-lg shadow-rose-500/25 transition-all active:scale-98 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-75"
                >
                  {accepting ? (
                    <span className="flex items-center gap-1.5">
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Accepting...</span>
                    </span>
                  ) : (
                    <>
                      <CheckCircle2 size={18} />
                      <span>Accept & Navigate ➔</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Waiting for Requests Radar State (When online & no request) ── */}
        {isOnline && !incomingRequest && !activeTrip && (
          <div className="bg-white rounded-3xl border border-gray-200/80 p-8 text-center shadow-xs space-y-4">
            <div className="relative inline-flex items-center justify-center">
              <span className="animate-ping absolute inline-flex h-20 w-20 rounded-full bg-emerald-400 opacity-20"></span>
              <div className="w-16 h-16 bg-emerald-50 border border-emerald-200 text-emerald-600 rounded-2xl flex items-center justify-center text-3xl shadow-sm">
                📡
              </div>
            </div>

            <div>
              <h3 className="text-base font-bold text-gray-900">Radar Scanning for Emergency Dispatches</h3>
              <p className="text-xs text-gray-500 mt-1 max-w-sm mx-auto">
                Your ambulance is active on the network. When a patient requests an ambulance near you, the dispatch card will appear automatically.
              </p>
            </div>

            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>Coverage: Khilkhet & Airport Radar Active</span>
            </div>
          </div>
        )}

        {/* ── Offline Standby Notice ── */}
        {!isOnline && !activeTrip && (
          <div className="bg-white rounded-3xl border border-gray-200/80 p-8 text-center shadow-xs space-y-4">
            <div className="w-16 h-16 bg-gray-100 rounded-2xl mx-auto flex items-center justify-center text-gray-400 text-2xl shadow-inner">
              <Power size={30} />
            </div>
            <div>
              <h3 className="text-base font-bold text-gray-800">You Are Currently Offline</h3>
              <p className="text-xs text-gray-500 mt-1 max-w-sm mx-auto">
                Turn your shift online to start receiving instant emergency SOS requests from nearby hospitals and patients.
              </p>
            </div>
            <button
              type="button"
              onClick={handleToggleOnline}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-md transition-all active:scale-95 cursor-pointer"
            >
              Start Shift (Go Online)
            </button>
          </div>
        )}

      </main>
    </div>
  );
}

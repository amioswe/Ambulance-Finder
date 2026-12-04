'use client';
// src/app/(user)/request/page.jsx — Modern Ambulance Request with Live Reverse Geocoding, Map Picker & Autocomplete

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { MapPin, ArrowLeft, CheckCircle, Navigation, Map, Search, X, Loader2, Sparkles, Building2, Hospital, Phone, ShieldCheck, ChevronDown, Check, Info } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import BottomNav from '@/components/layout/BottomNav';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import Textarea from '@/components/ui/Textarea';
import Button from '@/components/ui/Button';
import AmbulanceTypeSelector, { getEstimatedFare, getFareBreakdown, normalizeAmbulanceType } from '@/components/ambulance/AmbulanceTypeSelector';
import { bookingAPI } from '@/lib/api';
import { useGeolocation } from '@/hooks/useGeolocation';
import { updatePatientLocation, createAmbulanceRequest } from '@/lib/firebaseTracking';
import { dispatchAlert } from '@/lib/notifications';
import { TOP_HOSPITALS, getNearbyHospitals } from '@/lib/hospitalData';
export { TOP_HOSPITALS };
import { generateNearbyAmbulances } from '../home/page';

const MapView = dynamic(() => import('@/components/map/MapView'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-52 bg-gray-100 dark:bg-slate-800 rounded-2xl flex items-center justify-center text-xs text-gray-400">
      Loading interactive map picker...
    </div>
  ),
});

const EMERGENCY_TYPES = [
  { value: 'accident',    label: '🚗 Accident' },
  { value: 'cardiac',     label: '❤️ Cardiac Emergency' },
  { value: 'respiratory', label: '🫁 Respiratory Emergency' },
  { value: 'trauma',      label: '🩹 Trauma' },
  { value: 'maternity',   label: '👶 Maternity' },
  { value: 'general',     label: '🏥 General Emergency' },
];

const PRESET_LOCATIONS = [
  { label: 'Daffodil Smart City (Ashulia)', address: 'Daffodil Smart City, Ashulia, Dhaka', lat: 23.8768, lng: 90.3204, icon: '🎓' },
  { label: 'Dhanmondi, Dhaka', address: 'Dhanmondi Road 27, Dhaka', lat: 23.7461, lng: 90.3742, icon: '🏥' },
  { label: 'Gulshan 2 Circle', address: 'Gulshan 2 Circle, Gulshan, Dhaka', lat: 23.7925, lng: 90.4078, icon: '🏢' },
  { label: 'Uttara Sector 7', address: 'Sector 7, Uttara Model Town, Dhaka', lat: 23.8759, lng: 90.3795, icon: '🚆' },
  { label: 'Mirpur 10 Circle', address: 'Mirpur 10 Roundabout, Mirpur, Dhaka', lat: 23.8069, lng: 90.3687, icon: '🏙️' },
  { label: 'Dhaka Medical (DMCH)', address: 'Dhaka Medical College Hospital, Shahbagh, Dhaka', lat: 23.7258, lng: 90.3975, icon: '🏛️' },
  { label: 'Kurmitola / Airport', address: 'Kurmitola General Hospital, Airport Rd, Dhaka', lat: 23.8188, lng: 90.4074, icon: '🛫' },
  { label: 'Mohakhali C/A', address: 'Mohakhali Commercial Area, Dhaka', lat: 23.7788, lng: 90.4032, icon: '🏬' },
];

export default function RequestPage() {
  const router = useRouter();
  const { location: currentGeoLoc, getLocation, loading: geoLoading } = useGeolocation();

  const [form, setForm] = useState({
    patientName: '',
    emergencyType: '',
    pickupLocation: '',
    destination: '',
    notes: '',
    ambulanceType: 'Advanced',
  });
  const [requestMode, setRequestMode] = useState('emergency'); // 'emergency' | 'general'
  const [scheduleOption, setScheduleOption] = useState('now'); // 'now' | 'scheduled'
  const [scheduledTime, setScheduledTime] = useState('');

  const handleModeSwitch = (mode) => {
    resetIdempotencyKey();
    setRequestMode(mode);
    if (mode === 'general') {
      setForm((p) => ({
        ...p,
        emergencyType: 'general',
        ambulanceType: 'Basic',
      }));
    } else {
      setForm((p) => ({
        ...p,
        emergencyType: p.emergencyType === 'general' ? '' : p.emergencyType,
        ambulanceType: p.ambulanceType === 'Basic' ? 'Advanced' : p.ambulanceType,
      }));
    }
  };

  const [pickupCoords, setPickupCoords] = useState({ lat: 23.8103, lng: 90.4125 });

  // Dynamically compute closest hospitals & ambulances strictly around the user's active pickup spot
  const nearbyHospitals = useMemo(() => {
    return getNearbyHospitals(pickupCoords.lat, pickupCoords.lng, form.pickupLocation, 25);
  }, [pickupCoords.lat, pickupCoords.lng, form.pickupLocation]);

  const nearbyAmbulances = useMemo(() => {
    return generateNearbyAmbulances(pickupCoords.lat, pickupCoords.lng, form.pickupLocation);
  }, [pickupCoords.lat, pickupCoords.lng, form.pickupLocation]);

  const nearbyCounts = useMemo(() => {
    const avail = nearbyAmbulances.filter((a) => a.status === 'Available');
    return {
      Basic: avail.filter((a) => a.type === 'Basic').length || 1,
      Advanced: avail.filter((a) => a.type === 'Advanced').length || 1,
      ICU: avail.filter((a) => a.type === 'ICU').length || 1,
      Freezer: avail.filter((a) => a.type === 'Freezer').length || 2,
      totalAvailable: avail.length + 2,
    };
  }, [nearbyAmbulances]);

  const fareBreakdown = useMemo(
    () => getFareBreakdown(form.ambulanceType, requestMode),
    [form.ambulanceType, requestMode]
  );
  const estimatedFare = fareBreakdown.totalFare;

  const [showMapPicker, setShowMapPicker] = useState(false);
  const [showAreaDropdown, setShowAreaDropdown] = useState(false);
  const [geocodingLoading, setGeocodingLoading] = useState(false);
  const [searchSuggestions, setSearchSuggestions] = useState([]);
  const [searchingAddress, setSearchingAddress] = useState(false);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [bookingId, setBookingId] = useState(null);
  const [autoRedirectSec, setAutoRedirectSec] = useState(2);
  const [autoRedirectActive, setAutoRedirectActive] = useState(true);
  const [showHospitalDropdown, setShowHospitalDropdown] = useState(false);
  const [showHospitalModal, setShowHospitalModal] = useState(false);
  const destinationRef = useRef(null);

  const searchDebounceRef = useRef(null);
  const searchAbortRef = useRef(null);
  const searchRequestIdRef = useRef(0);
  const isSubmittingRef = useRef(false);
  const idempotencyKeyRef = useRef(null);

  const getOrCreateIdempotencyKey = () => {
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `bk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    return idempotencyKeyRef.current;
  };

  const resetIdempotencyKey = () => {
    idempotencyKeyRef.current = null;
  };

  // Close hospital dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (destinationRef.current && !destinationRef.current.contains(e.target)) {
        setShowHospitalDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const selectHospital = (hospital) => {
    resetIdempotencyKey();
    if (!hospital) {
      setForm((p) => ({ ...p, destination: '' }));
    } else {
      setForm((p) => ({ ...p, destination: hospital.name }));
    }
    setShowHospitalDropdown(false);
    setShowHospitalModal(false);
  };

  // Find matched hospital object if any (checked against proximity-calculated list)
  const matchedHospital = nearbyHospitals.find(
    (h) =>
      form.destination.trim() &&
      (h.name.toLowerCase() === form.destination.trim().toLowerCase() ||
        h.shortName.toLowerCase() === form.destination.trim().toLowerCase() ||
        form.destination.toLowerCase().includes(h.shortName.toLowerCase()) ||
        (form.destination.length > 5 && h.name.toLowerCase().includes(form.destination.toLowerCase())))
  ) || TOP_HOSPITALS.find((h) => form.destination.toLowerCase().includes(h.shortName.toLowerCase()));

  // Filtered hospitals based on user search, prioritized by distance from user's pickup point
  const filteredHospitals = form.destination.trim()
    ? nearbyHospitals.filter(
        (h) =>
          h.name.toLowerCase().includes(form.destination.toLowerCase()) ||
          h.shortName.toLowerCase().includes(form.destination.toLowerCase()) ||
          h.area.toLowerCase().includes(form.destination.toLowerCase()) ||
          h.emergency.toLowerCase().includes(form.destination.toLowerCase())
      )
    : nearbyHospitals;

  // Reverse geocode coordinates to clean readable address (e.g., "Nikunja 2, Khilkhet, Dhaka")
  const reverseGeocode = useCallback(async (lat, lng) => {
    setGeocodingLoading(true);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=en`,
        {
          headers: { 'User-Agent': 'AmbulanceFinderApp/1.0' },
          ...(controller ? { signal: controller.signal } : {}),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const a = data.address || {};
        const parts = [
          a.road || a.pedestrian || a.suburb || a.neighbourhood || a.quarter || '',
          a.suburb || a.city_district || '',
          a.city || a.town || a.county || 'Dhaka',
        ].filter(Boolean);
        
        // Remove duplicates in parts
        const uniqueParts = parts.filter((v, i, arr) => arr.indexOf(v) === i);
        const cleanAddress = uniqueParts.length > 0 ? uniqueParts.join(', ') : data.display_name?.split(',').slice(0, 3).join(',') || 'Current Location';

        setForm((prev) => ({ ...prev, pickupLocation: cleanAddress }));
      }
    } catch (e) {
      // Fallback
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setGeocodingLoading(false);
    }
  }, []);

  // Pre-fill destination, ambulanceType, and coordinates if passed via URL parameters
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const dest = params.get('destination') || params.get('hospital');
      if (dest) {
        setForm((prev) => ({ ...prev, destination: dest }));
      }
      const modeParam = params.get('mode');
      if (modeParam === 'general' || modeParam === 'emergency') {
        handleModeSwitch(modeParam);
      }
      const type = params.get('ambulanceType') || params.get('type');
      if (type) {
        const normalized = normalizeAmbulanceType(type);
        setForm((prev) => ({ ...prev, ambulanceType: normalized }));
      }
      const lat = parseFloat(params.get('lat'));
      const lng = parseFloat(params.get('lng'));
      const label = params.get('label') || params.get('pickup');
      if (!isNaN(lat) && !isNaN(lng)) {
        setPickupCoords({ lat, lng });
        if (label) {
          setForm((prev) => ({ ...prev, pickupLocation: decodeURIComponent(label) }));
        } else {
          reverseGeocode(lat, lng);
        }
      }
    }
  }, [reverseGeocode]);

  // Auto-detect and reverse-geocode initial location on mount
  useEffect(() => {
    if (currentGeoLoc && currentGeoLoc.lat && currentGeoLoc.lng) {
      setPickupCoords({ lat: currentGeoLoc.lat, lng: currentGeoLoc.lng });
      if (!form.pickupLocation || form.pickupLocation.includes('(')) {
        reverseGeocode(currentGeoLoc.lat, currentGeoLoc.lng);
      }
    }
  }, [currentGeoLoc, reverseGeocode]);

  const cancelPendingAddressSearch = useCallback(() => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
    searchRequestIdRef.current += 1;
    setSearchingAddress(false);
  }, []);

  useEffect(() => {
    return () => cancelPendingAddressSearch();
  }, [cancelPendingAddressSearch]);

  // Address search autocomplete debouncer
  const handleAddressInputChange = (e) => {
    resetIdempotencyKey();
    const val = e.target.value;
    setForm((p) => ({ ...p, pickupLocation: val }));
    if (errors.pickupLocation || errors.submit) {
      setErrors((p) => ({ ...p, pickupLocation: '', submit: '' }));
    }

    cancelPendingAddressSearch();

    if (val.trim().length >= 3) {
      const reqId = ++searchRequestIdRef.current;
      setSearchingAddress(true);
      searchDebounceRef.current = setTimeout(async () => {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        searchAbortRef.current = controller;
        const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(val)}&countrycodes=bd&limit=4&accept-language=en`,
            {
              headers: { 'User-Agent': 'AmbulanceFinderApp/1.0' },
              ...(controller ? { signal: controller.signal } : {}),
            }
          );
          if (res.ok && reqId === searchRequestIdRef.current) {
            const data = await res.json();
            setSearchSuggestions(data);
          }
        } catch {
          if (reqId === searchRequestIdRef.current) {
            setSearchSuggestions([]);
          }
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
          if (reqId === searchRequestIdRef.current) {
            setSearchingAddress(false);
          }
        }
      }, 400);
    } else {
      setSearchSuggestions([]);
    }
  };

  const selectSuggestion = (item) => {
    resetIdempotencyKey();
    cancelPendingAddressSearch();
    const clean = item.display_name?.split(',').slice(0, 3).join(', ') || item.display_name;
    const lat = Number(item.lat);
    const lng = Number(item.lon);

    setForm((p) => ({ ...p, pickupLocation: clean }));
    setPickupCoords({ lat, lng });
    setSearchSuggestions([]);

    try {
      localStorage.setItem('user_last_location', JSON.stringify({ lat, lng, label: clean }));
    } catch {}
  };

  const selectPreset = (preset) => {
    resetIdempotencyKey();
    cancelPendingAddressSearch();
    setForm((p) => ({ ...p, pickupLocation: preset.address }));
    setPickupCoords({ lat: preset.lat, lng: preset.lng });
    setSearchSuggestions([]);
    try {
      localStorage.setItem('user_last_location', JSON.stringify({ lat: preset.lat, lng: preset.lng, label: preset.address }));
    } catch {}
  };

  // High-accuracy live device GPS with fallback to WiFi/Network
  const handleDetectLiveGPS = async () => {
    if (navigator?.geolocation) {
      setGeocodingLoading(true);
      let settled = false;
      const safetyTimer = setTimeout(async () => {
        if (settled) return;
        settled = true;
        try {
          await getLocation({ forceFresh: true });
        } finally {
          setGeocodingLoading(false);
        }
      }, 20000);

      const finishDetect = () => {
        if (settled) return false;
        settled = true;
        clearTimeout(safetyTimer);
        return true;
      };

      try {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            if (!finishDetect()) return;
            try {
              const lat = pos.coords.latitude;
              const lng = pos.coords.longitude;
              setPickupCoords({ lat, lng });
              updatePatientLocation('active_trip', {
                lat,
                lng,
                address: form.pickupLocation || 'Live GPS Location',
              });
              try {
                localStorage.setItem('user_last_location', JSON.stringify({ lat, lng, label: 'Your Exact GPS Location' }));
              } catch {}
              await reverseGeocode(lat, lng);
            } finally {
              setGeocodingLoading(false);
            }
          },
          () => {
            try {
              // Low accuracy network/WiFi fallback
              navigator.geolocation.getCurrentPosition(
                async (pos) => {
                  if (!finishDetect()) return;
                  try {
                    const lat = pos.coords.latitude;
                    const lng = pos.coords.longitude;
                    setPickupCoords({ lat, lng });
                    updatePatientLocation('active_trip', {
                      lat,
                      lng,
                      address: form.pickupLocation || 'Network Location',
                    });
                    try {
                      localStorage.setItem('user_last_location', JSON.stringify({ lat, lng, label: 'Network Location' }));
                    } catch {}
                    await reverseGeocode(lat, lng);
                  } finally {
                    setGeocodingLoading(false);
                  }
                },
                async () => {
                  if (!finishDetect()) return;
                  try {
                    await getLocation({ forceFresh: true });
                  } finally {
                    setGeocodingLoading(false);
                  }
                },
                { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 }
              );
            } catch {
              if (finishDetect()) setGeocodingLoading(false);
            }
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
      } catch {
        if (finishDetect()) setGeocodingLoading(false);
      }
    } else {
      await getLocation({ forceFresh: true });
    }
  };

  // Map pin click handler
  const handleMapPin = (coords) => {
    resetIdempotencyKey();
    setPickupCoords(coords);
    reverseGeocode(coords.lat, coords.lng);
    updatePatientLocation('active_trip', {
      lat: coords.lat,
      lng: coords.lng,
      address: 'Pinned on Map',
    });
  };

  const validate = () => {
    const e = {};
    if (!form.patientName.trim()) e.patientName = 'Patient name is required';
    if (!form.emergencyType) e.emergencyType = 'Emergency type is required';
    if (!form.pickupLocation.trim()) e.pickupLocation = 'Pickup location is required';
    if (!form.ambulanceType) e.ambulanceType = 'Please select an ambulance type';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    resetIdempotencyKey();
    setForm((p) => ({ ...p, [name]: value }));
    if (errors[name] || errors.submit) {
      setErrors((p) => ({ ...p, [name]: '', submit: '' }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Synchronous lock prevents rapid double-clicks / Enter presses before React state flushes
    if (isSubmittingRef.current || loading || submitted) return;
    if (!validate()) return;

    isSubmittingRef.current = true;
    setLoading(true);
    setErrors((prev) => ({ ...prev, submit: '' }));

    const idempotencyKey = getOrCreateIdempotencyKey();

    // Resolve destination hospital: either specifically matched or the closest auto-triage hospital
    const targetHosp = matchedHospital || nearbyHospitals[0] || null;
    const destAddress = targetHosp ? targetHosp.name : (form.destination || 'Nearest General Hospital');
    const destLat = targetHosp ? targetHosp.lat : (pickupCoords.lat + 0.012);
    const destLng = targetHosp ? targetHosp.lng : (pickupCoords.lng + 0.008);

    const payload = {
      pickupLocation: {
        address: form.pickupLocation,
        lat: pickupCoords.lat,
        lng: pickupCoords.lng,
      },
      destinationLocation: {
        address: destAddress,
        lat: destLat,
        lng: destLng,
      },
      patientName: form.patientName.trim(),
      emergencyType: form.emergencyType || (requestMode === 'general' ? 'general' : 'accident'),
      requestMode,
      priorityLevel: requestMode === 'emergency' ? 'critical' : 'standard',
      estimatedFare,
      scheduledTime: requestMode === 'general' && scheduleOption === 'scheduled' ? scheduledTime : null,
      notes: form.notes,
      ambulanceType: form.ambulanceType,
      idempotencyKey,
    };

    const id = 'req_' + Date.now();
    const activeBookingData = {
      id,
      status: 'Pending',
      pickup: {
        lat: pickupCoords.lat,
        lng: pickupCoords.lng,
        address: form.pickupLocation,
      },
      destination: targetHosp ? {
        id: targetHosp.id,
        name: targetHosp.name,
        shortName: targetHosp.shortName,
        lat: targetHosp.lat,
        lng: targetHosp.lng,
        hotline: targetHosp.hotline,
        emergency: targetHosp.emergency,
        area: targetHosp.area,
      } : {
        name: destAddress,
        lat: destLat,
        lng: destLng,
      },
      patientName: form.patientName.trim(),
      emergencyType: form.emergencyType,
      requestMode,
      estimatedFare,
      ambulanceType: form.ambulanceType,
      notes: form.notes,
      createdAt: Date.now(),
    };

    try {
      // 1. Submit to Backend DB first so duplicate/conflict errors abort cleanly before local/Firebase side effects
      let resolvedId = id;
      try {
        const res = await bookingAPI.create(payload, {
          headers: { 'Idempotency-Key': idempotencyKey },
        });
        const realId = res?.data?.booking?.id || res?.data?.id;
        if (realId) {
          resolvedId = String(realId);
          activeBookingData.id = resolvedId;
        }
      } catch (backendErr) {
        const status = backendErr?.response?.status;
        if (status === 409) {
          const errMsg =
            backendErr.response?.data?.message ||
            'Duplicate booking detected or selected ambulance is already booked.';
          setErrors((prev) => ({
            ...prev,
            submit: errMsg,
            ...(errMsg.toLowerCase().includes('ambulance') ? { ambulanceType: errMsg } : {}),
          }));
          return;
        }
        if (status && status >= 400 && status < 500) {
          const errMsg =
            backendErr.response?.data?.message || 'Unable to submit booking. Please verify your details.';
          setErrors((prev) => ({ ...prev, submit: errMsg }));
          return;
        }
        console.warn('[Backend booking] using local ID:', backendErr?.message);
      }

      setBookingId(resolvedId);

      // Persist booking state locally only after backend acceptance (or offline fallback)
      try {
        localStorage.setItem('user_last_location', JSON.stringify({
          lat: pickupCoords.lat,
          lng: pickupCoords.lng,
          label: form.pickupLocation,
          source: 'manual-pin',
        }));
        localStorage.setItem('current_active_booking', JSON.stringify(activeBookingData));
        localStorage.setItem(`booking_${resolvedId}`, JSON.stringify(activeBookingData));
        localStorage.setItem('last_emergency_booking', JSON.stringify({
          id: resolvedId,
          status: 'Pending',
          pickupLat: pickupCoords.lat,
          pickupLng: pickupCoords.lng,
          pickupAddress: form.pickupLocation,
          destination: destAddress,
          destinationLat: destLat,
          destinationLng: destLng,
          patientName: form.patientName.trim(),
          emergencyType: form.emergencyType,
          requestMode,
          estimatedFare,
          ambulanceType: form.ambulanceType,
          notes: form.notes,
          phone: form.phone || '+880 1700-000000',
        }));
      } catch {}

      // Dispatch instant SMS confirmation to patient + Urgent SOS Push Alert to nearby drivers
      dispatchAlert({
        channel: 'sms',
        type: 'sos',
        title: `SMS Confirmed: SOS #${resolvedId}`,
        message: `Emergency request for ${form.patientName.trim()} (${form.ambulanceType}) at ${form.pickupLocation}. Alerting nearest ambulances now!`,
        recipientPhone: form.phone || '+880 1700-000000',
        bookingId: resolvedId,
        link: `/tracking/${resolvedId}`,
        syncBackend: false,
      });
      dispatchAlert({
        channel: 'push',
        type: 'sos',
        title: `🚨 Urgent ${form.emergencyType || 'Emergency'} SOS Dispatched!`,
        message: `Nearby ambulances alerted for ${form.patientName.trim()} at ${form.pickupLocation}. Destination: ${destAddress}.`,
        bookingId: resolvedId,
        link: `/tracking/${resolvedId}`,
        syncBackend: false,
      });

      // 2. Firebase write — non-blocking with 4s timeout so it never hangs the form
      const firebasePayload = {
        requestId: resolvedId,
        pickup: {
          lat: pickupCoords.lat,
          lng: pickupCoords.lng,
          address: form.pickupLocation,
        },
        destination: {
          name: destAddress,
          lat: destLat,
          lng: destLng,
          hotline: targetHosp?.hotline || '',
        },
        patientDetails: {
          name: form.patientName.trim(),
          phone: form.phone || '+880 1700-000000',
          emergencyType: form.emergencyType || (requestMode === 'general' ? 'general' : 'accident'),
          requestMode,
          priorityLevel: requestMode === 'emergency' ? 'critical' : 'standard',
          estimatedFare,
          scheduledTime: requestMode === 'general' && scheduleOption === 'scheduled' ? scheduledTime : null,
          ambulanceType: form.ambulanceType,
          notes: form.notes,
        },
      };

      Promise.race([
        createAmbulanceRequest(firebasePayload),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Firebase timeout — skipped')), 4000)
        ),
      ]).catch((err) => {
        console.warn('[Firebase non-critical]', err.message);
      });

      resetIdempotencyKey();
      setAutoRedirectSec(2);
      setAutoRedirectActive(true);
      setSubmitted(true);
    } catch (err) {
      console.warn('Booking submit error:', err);
      setErrors((prev) => ({
        ...prev,
        submit: 'Unexpected error submitting booking. Please try again.',
      }));
    } finally {
      isSubmittingRef.current = false;
      setLoading(false);
    }
  };

  // Smooth auto-redirect from Request Confirmation -> Live Tracking Map
  useEffect(() => {
    if (!submitted || !bookingId || !autoRedirectActive) return;
    if (autoRedirectSec <= 0) {
      router.push(`/tracking/${bookingId}`);
      return;
    }
    const timer = setTimeout(() => setAutoRedirectSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [submitted, bookingId, autoRedirectActive, autoRedirectSec, router]);

  // Matched nearest available ambulance for live confirmation preview
  const matchedNearestUnit = useMemo(() => {
    const reqType = String(form.ambulanceType || '').toLowerCase();
    return (
      nearbyAmbulances.find((a) => String(a.type || '').toLowerCase() === reqType) ||
      nearbyAmbulances[0] ||
      null
    );
  }, [nearbyAmbulances, form.ambulanceType]);

  // Success view
  if (submitted) {
    const confirmedHospital = matchedHospital || nearbyHospitals[0];
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col">
        <Navbar />
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="text-center max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-xl p-6">
            <div className="w-20 h-20 bg-emerald-100 rounded-full mx-auto flex items-center justify-center mb-4 text-4xl animate-bounce">
              🚑
            </div>
            <h2 className="text-2xl font-black text-gray-900 mb-1.5">Request Submitted!</h2>
            <p className="text-xs sm:text-sm text-gray-500 mb-5 leading-relaxed">
              Nearest available ambulance &amp; driver matched. {autoRedirectActive ? `Opening Live Tracking Map in ${autoRedirectSec}s…` : 'Tap below to watch live GPS.'}
            </p>

            {/* Matched Ambulance & Driver Live Preview */}
            {matchedNearestUnit && (
              <div className="bg-rose-50/80 border border-rose-200 rounded-2xl p-3.5 mb-3 text-left flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-extrabold text-rose-600 uppercase tracking-wider flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                    Nearest Available Unit Responding
                  </p>
                  <p className="font-extrabold text-slate-900 text-sm truncate mt-0.5">
                    🚑 {matchedNearestUnit.vehicleNumber} • {typeof matchedNearestUnit.driver === 'object' ? matchedNearestUnit.driver?.name : matchedNearestUnit.driver}
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {matchedNearestUnit.type} Unit • ⭐ {matchedNearestUnit.rating || 4.9}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span className="inline-block text-xs font-black text-rose-700 bg-white px-2.5 py-1 rounded-xl border border-rose-200">
                    {matchedNearestUnit.distance} km
                  </span>
                  <p className="text-[10px] font-bold text-emerald-700 mt-0.5">~{matchedNearestUnit.estimatedTime || 3} min ETA</p>
                </div>
              </div>
            )}

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 mb-5 text-left">
              <p className="text-[11px] text-gray-500 mb-0.5">Booking Reference</p>
              <p className="font-bold text-primary-700 text-sm break-all">{bookingId}</p>
              <p className="text-xs text-gray-700 mt-2 font-medium">📍 Pickup: {form.pickupLocation}</p>
              <p className="text-xs text-emerald-700 mt-1 font-semibold flex items-center gap-1">
                🏥 Destination: {form.destination || confirmedHospital?.name || 'Nearest Emergency Hospital (Auto-Triage)'}
                {confirmedHospital?.distance != null && <span className="text-[10px] font-mono bg-emerald-100 px-1.5 py-0.5 rounded-full ml-1">{confirmedHospital.distance} km</span>}
              </p>
              <p className="text-[11px] text-gray-400 mt-1 font-mono">
                Coordinates: {pickupCoords.lat.toFixed(4)}, {pickupCoords.lng.toFixed(4)}
              </p>
            </div>
            <div className="space-y-2.5">
              <Button
                fullWidth
                onClick={() => router.push(`/tracking/${bookingId}`)}
              >
                🚑 Track Ambulance Live on Map
              </Button>
              <div className="flex gap-2">
                {autoRedirectActive && (
                  <Button
                    variant="secondary"
                    fullWidth
                    onClick={() => setAutoRedirectActive(false)}
                  >
                    Stay on Summary
                  </Button>
                )}
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() => {
                    setAutoRedirectActive(false);
                    resetIdempotencyKey();
                    setSubmitted(false);
                    setErrors({});
                    setForm({ patientName: '', emergencyType: '', pickupLocation: '', destination: '', notes: '', ambulanceType: 'Basic' });
                  }}
                >
                  New Request
                </Button>
              </div>
            </div>
          </div>
        </div>
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50/70 text-gray-900 flex flex-col">
      <Navbar />

      {/* Modern Header */}
      <div className="bg-white/95 backdrop-blur-md border-b border-gray-200/80 px-4 py-3.5 sticky top-0 z-30 shadow-2xs">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => router.back()}
              className="p-2 rounded-xl text-gray-600 hover:text-gray-900 hover:bg-gray-100 transition-colors"
              title="Go Back"
            >
              <ArrowLeft size={19} />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-gray-900">Request Ambulance</h1>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  requestMode === 'emergency'
                    ? 'bg-rose-100 text-rose-700 border border-rose-200'
                    : 'bg-blue-100 text-blue-700 border border-blue-200'
                }`}>
                  {requestMode === 'emergency' ? '🚨 SOS Urgent' : '🏥 Standard'}
                </span>
              </div>
              <p className="text-xs text-gray-500">Fastest response emergency dispatch & medical transport</p>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-2">
            <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>{nearbyCounts.totalAvailable} Ambulances Ready</span>
            </span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Responsive Layout */}
      <div className="flex-1 max-w-5xl mx-auto w-full px-4 py-6">
        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Form Details & Route */}
          <div className="lg:col-span-7 space-y-4">
            
            {/* 1. Request Mode Switcher */}
            <div className="bg-white rounded-2xl border border-gray-200/90 p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Service Tier</span>
                <span className="text-[11px] font-semibold text-gray-500">Choose urgency level</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Emergency Request Card */}
                <button
                  type="button"
                  onClick={() => handleModeSwitch('emergency')}
                  className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer relative ${
                    requestMode === 'emergency'
                      ? 'border-rose-600 bg-rose-50/50 shadow-md ring-4 ring-rose-500/10'
                      : 'border-slate-200 bg-white hover:border-slate-300 shadow-2xs'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-extrabold text-sm text-rose-700 flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-ping inline-block" />
                      <span>Emergency Request</span>
                    </span>
                    <span className="text-[9.5px] font-black bg-rose-600 text-white px-2 py-0.5 rounded-full tracking-wider">
                      URGENT
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Life-threatening or critical cases. Instant siren dispatch & auto-triage to nearest ER hospital.
                  </p>
                  <div className="mt-2.5 flex items-center gap-1.5 text-[10px] font-bold text-rose-700">
                    <span className="px-2 py-0.5 rounded-md bg-rose-100/90 border border-rose-200">
                      ⚡ 3–5 min arrival • Siren Priority
                    </span>
                  </div>
                </button>

                {/* General Request Card */}
                <button
                  type="button"
                  onClick={() => handleModeSwitch('general')}
                  className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer relative ${
                    requestMode === 'general'
                      ? 'border-blue-600 bg-blue-50/50 shadow-md ring-4 ring-blue-500/10'
                      : 'border-slate-200 bg-white hover:border-slate-300 shadow-2xs'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-extrabold text-sm text-blue-700 flex items-center gap-1.5">
                      <span>🏥</span>
                      <span>General Transfer</span>
                    </span>
                    <span className="text-[9.5px] font-black bg-blue-600 text-white px-2 py-0.5 rounded-full tracking-wider">
                      STANDARD
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Routine hospital checkup, patient discharge, or non-critical transfer. Basic ambulance & optional scheduling.
                  </p>
                  <div className="mt-2.5 flex items-center gap-1.5 text-[10px] font-bold text-blue-700">
                    <span className="px-2 py-0.5 rounded-md bg-blue-100/90 border border-blue-200">
                      🕒 12–18 min arrival • Scheduled
                    </span>
                  </div>
                </button>
              </div>

              {/* Optional Scheduling for General Mode */}
              {requestMode === 'general' && (
                <div className="pt-2 border-t border-gray-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-700">Pickup Schedule</span>
                    <span className="text-[11px] text-gray-400">Request immediately or schedule</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setScheduleOption('now')}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition ${
                        scheduleOption === 'now'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      ⚡ Transfer Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setScheduleOption('scheduled')}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition ${
                        scheduleOption === 'scheduled'
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      📅 Schedule Time
                    </button>
                  </div>
                  {scheduleOption === 'scheduled' && (
                    <input
                      type="datetime-local"
                      value={scheduledTime}
                      onChange={(e) => setScheduledTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  )}
                </div>
              )}
            </div>

            {/* 2. Patient Information */}
            <div className="bg-white rounded-2xl border border-gray-200/90 p-4 shadow-xs space-y-3.5">
              <span className="text-xs font-bold text-gray-500 uppercase tracking-wider block">Patient Information</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Patient Name"
                  name="patientName"
                  placeholder="Full name of patient"
                  value={form.patientName}
                  onChange={handleChange}
                  error={errors.patientName}
                  required
                />
                <Select
                  label={requestMode === 'emergency' ? 'Emergency Nature' : 'Reason for Transfer'}
                  name="emergencyType"
                  placeholder={requestMode === 'emergency' ? 'Select emergency nature' : 'Select reason'}
                  value={form.emergencyType}
                  onChange={handleChange}
                  options={EMERGENCY_TYPES}
                  error={errors.emergencyType}
                  required
                />
              </div>
            </div>

            {/* 3. Streamlined Route & Locations Card */}
            <div className="bg-white rounded-2xl border border-gray-200/90 p-4 shadow-xs space-y-3.5">
              <div className="flex items-center justify-between pb-1.5 border-b border-gray-100">
                <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Pickup & Hospital Route</span>
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-100 flex items-center gap-1">
                  <Sparkles size={11} /> Auto-GPS Ready
                </span>
              </div>

              {/* Action Toolbar for Pickup: Locate Me | Select Map | Choose Area */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleDetectLiveGPS}
                  disabled={geocodingLoading || geoLoading}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold transition shadow-xs cursor-pointer active:scale-95"
                  title="Detect live device GPS"
                >
                  <Navigation size={13} className={geocodingLoading || geoLoading ? 'animate-spin text-emerald-600' : 'text-emerald-600'} />
                  <span>Locate Me</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowMapPicker((v) => !v);
                    if (showAreaDropdown) setShowAreaDropdown(false);
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border text-xs font-bold transition shadow-xs cursor-pointer active:scale-95 ${
                    showMapPicker
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <Map size={13} />
                  <span>{showMapPicker ? 'Hide Map' : 'Map Pin'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowAreaDropdown((v) => !v);
                    if (showMapPicker) setShowMapPicker(false);
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border text-xs font-bold transition shadow-xs cursor-pointer active:scale-95 ${
                    showAreaDropdown
                      ? 'bg-slate-800 border-slate-800 text-white'
                      : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <Building2 size={13} />
                  <span>Areas ▾</span>
                </button>
              </div>

              {/* Area Presets Drawer */}
              {showAreaDropdown && (
                <div className="p-3 bg-indigo-50/60 border border-indigo-100 rounded-xl space-y-2 animate-fade-in">
                  <div className="flex items-center justify-between pb-1 border-b border-indigo-100/80">
                    <span className="text-xs font-bold text-indigo-950 flex items-center gap-1">
                      <span>🏢</span> Select Landmark / Area:
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAreaDropdown(false)}
                      className="text-[11px] text-indigo-600 font-semibold hover:underline"
                    >
                      Close ✕
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {PRESET_LOCATIONS.map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          selectPreset(preset);
                          setShowAreaDropdown(false);
                        }}
                        className="flex items-center gap-1.5 p-2 rounded-lg text-left text-[11px] font-medium bg-white hover:bg-indigo-100/80 text-gray-800 border border-indigo-100 transition-all active:scale-95 shadow-2xs"
                      >
                        <span className="shrink-0">{preset.icon}</span>
                        <span className="truncate">{preset.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Interactive Map Picker */}
              {showMapPicker && (
                <div className="rounded-2xl overflow-hidden border border-blue-200 shadow-md animate-fade-in">
                  <div className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-3.5 py-2 text-xs font-semibold flex items-center justify-between shadow-xs">
                    <span className="flex items-center gap-1.5">
                      <span>📍</span> Click anywhere on map to pinpoint pickup spot
                    </span>
                    <span className="font-mono text-[10.5px] bg-white/20 px-2 py-0.5 rounded-full">
                      {pickupCoords.lat.toFixed(4)}, {pickupCoords.lng.toFixed(4)}
                    </span>
                  </div>
                  <div className="h-60 w-full">
                    <MapView
                      center={[pickupCoords.lat, pickupCoords.lng]}
                      userLocation={pickupCoords}
                      ambulances={nearbyAmbulances}
                      hospitals={nearbyHospitals}
                      onLocationSelect={handleMapPin}
                      onHospitalClick={selectHospital}
                      zoom={15}
                      height="100%"
                    />
                  </div>
                  <div className="bg-blue-50 px-3 py-1.5 text-[11px] text-blue-700 flex items-center justify-between border-t border-blue-100">
                    <span className="truncate">✅ Pinned at: {form.pickupLocation || 'Selected coordinates'}</span>
                    <button
                      type="button"
                      onClick={() => setShowMapPicker(false)}
                      className="font-bold text-blue-800 hover:underline shrink-0 ml-2"
                    >
                      Confirm Spot
                    </button>
                  </div>
                </div>
              )}

              {/* Pickup Address Input Field */}
              <div>
                <label className="text-xs font-bold text-gray-700 mb-1 flex items-center gap-1">
                  <span>📍</span>
                  <span>Pickup Location</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    name="pickupLocation"
                    placeholder="Enter house, road, area, or locate above..."
                    value={form.pickupLocation}
                    onChange={handleAddressInputChange}
                    className={`w-full pl-9 pr-9 py-2.5 rounded-xl border text-xs sm:text-sm transition-all focus:outline-none focus:ring-2 focus:ring-primary-500/20 ${
                      errors.pickupLocation ? 'border-red-500' : 'border-gray-200'
                    }`}
                  />
                  <MapPin size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-rose-500 pointer-events-none" />
                  
                  {form.pickupLocation && (
                    <button
                      type="button"
                      onClick={() => {
                        resetIdempotencyKey();
                        cancelPendingAddressSearch();
                        setSearchSuggestions([]);
                        setForm((p) => ({ ...p, pickupLocation: '' }));
                      }}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded-full"
                    >
                      <X size={14} />
                    </button>
                  )}

                  {/* Suggestions Dropdown */}
                  {searchSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white rounded-xl shadow-xl border border-gray-100 z-50 overflow-hidden divide-y divide-gray-50 max-h-56 overflow-y-auto">
                      {searchSuggestions.map((item, idx) => (
                        <div
                          key={idx}
                          onClick={() => selectSuggestion(item)}
                          className="p-2.5 hover:bg-gray-50 cursor-pointer flex items-start gap-2 text-xs text-gray-700 transition-colors"
                        >
                          <MapPin size={13} className="text-rose-500 mt-0.5 shrink-0" />
                          <span className="line-clamp-2">{item.display_name}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {errors.pickupLocation && (
                  <p className="text-xs text-red-500 mt-1">{errors.pickupLocation}</p>
                )}
              </div>

              {/* Destination Hospital Section */}
              <div ref={destinationRef} className="pt-2 border-t border-gray-100 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                    <span>🏥</span>
                    <span>Destination Hospital</span>
                    <span className="text-[10px] text-gray-400 bg-gray-100 px-1.5 py-0.2 rounded-full">
                      Optional
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowHospitalModal(true)}
                    className="text-[11px] text-emerald-700 hover:text-emerald-800 font-bold flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded-lg border border-emerald-200 transition"
                  >
                    <Hospital size={11} />
                    <span>Browse ({nearbyHospitals.length})</span>
                  </button>
                </div>

                {/* Quick Hospital Chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
                  <button
                    type="button"
                    onClick={() => selectHospital(null)}
                    className={`shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded-lg border transition-all ${
                      !form.destination
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-gray-50 hover:bg-gray-100 text-gray-600 border-gray-200'
                    }`}
                  >
                    🚑 Auto-ER (Nearest)
                  </button>
                  {nearbyHospitals.slice(0, 4).map((h) => {
                    const isSelected = form.destination === h.name;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => selectHospital(h)}
                        className={`shrink-0 text-[11px] font-medium px-2.5 py-1 rounded-lg border transition-all flex items-center gap-1 ${
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold'
                            : 'bg-gray-50 hover:bg-emerald-50 text-gray-700 border-gray-200'
                        }`}
                      >
                        <span>{h.icon}</span>
                        <span className="truncate max-w-[120px]">{h.shortName || h.name}</span>
                        {h.distance !== undefined && (
                          <span className={`text-[9.5px] px-1 py-0.2 rounded-full font-mono ${
                            isSelected ? 'bg-white/25 text-white' : 'bg-emerald-100 text-emerald-800'
                          }`}>
                            {h.distance}km
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Main Destination Input */}
                <div className="relative">
                  <input
                    type="text"
                    name="destination"
                    placeholder="Search hospital or area (or leave blank for nearest ER)..."
                    value={form.destination}
                    onFocus={() => setShowHospitalDropdown(true)}
                    onChange={(e) => {
                      handleChange(e);
                      setShowHospitalDropdown(true);
                    }}
                    className="w-full pl-9 pr-14 py-2.5 rounded-xl border border-gray-200 text-xs sm:text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  <Building2 size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-600 pointer-events-none" />

                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    {form.destination && (
                      <button
                        type="button"
                        onClick={() => selectHospital(null)}
                        className="p-1 text-gray-400 hover:text-gray-600 rounded-full"
                        title="Clear destination"
                      >
                        <X size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowHospitalDropdown((v) => !v)}
                      className="p-1 text-gray-400 hover:text-gray-600 rounded-lg"
                    >
                      <ChevronDown size={15} className={`transition-transform duration-200 ${showHospitalDropdown ? 'rotate-180 text-emerald-600' : ''}`} />
                    </button>
                  </div>

                  {/* Hospital Dropdown */}
                  {showHospitalDropdown && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 bg-white rounded-2xl shadow-2xl border border-gray-100 z-50 overflow-hidden divide-y divide-gray-100 max-h-64 overflow-y-auto">
                      <div
                        onClick={() => selectHospital(null)}
                        className={`p-2.5 cursor-pointer flex items-center justify-between text-xs transition-colors ${
                          !form.destination ? 'bg-emerald-50/70 font-semibold text-emerald-800' : 'hover:bg-gray-50 text-gray-700'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span>🚑</span>
                          <div>
                            <p className="font-bold text-gray-900">Auto-Route to Nearest Emergency ER</p>
                            <p className="text-[10px] text-gray-500">Fastest triage path chosen by dispatch</p>
                          </div>
                        </div>
                        {!form.destination && <Check size={15} className="text-emerald-600 shrink-0" />}
                      </div>

                      {filteredHospitals.map((h) => {
                        const isSelected = form.destination === h.name;
                        return (
                          <div
                            key={h.id}
                            onClick={() => selectHospital(h)}
                            className={`p-2.5 cursor-pointer flex items-start justify-between gap-2 text-xs transition-colors ${
                              isSelected ? 'bg-emerald-50 font-semibold text-emerald-900' : 'hover:bg-gray-50 text-gray-700'
                            }`}
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <span className="shrink-0 mt-0.5">{h.icon}</span>
                              <div className="min-w-0">
                                <p className="font-bold text-gray-900 truncate">{h.name}</p>
                                <p className="text-[10.5px] text-gray-500 truncate">{h.area}</p>
                              </div>
                            </div>
                            {h.distance !== undefined && (
                              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100/70 px-1.5 py-0.5 rounded shrink-0">
                                {h.distance} km
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {matchedHospital && (
                  <div className="p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-center justify-between text-xs text-emerald-900">
                    <span className="truncate font-semibold">🏥 {matchedHospital.name} ({matchedHospital.area})</span>
                    <button
                      type="button"
                      onClick={() => selectHospital(null)}
                      className="text-emerald-600 hover:text-rose-600 text-[11px] font-bold shrink-0 ml-2"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 4. Medical Notes */}
            <div className="bg-white rounded-2xl border border-gray-200/90 p-4 shadow-xs">
              <Textarea
                label="Medical Notes / Symptoms (Optional)"
                name="notes"
                placeholder="e.g. Difficulty breathing, conscious, wheelchair / stretcher needed..."
                value={form.notes}
                onChange={handleChange}
                rows={2}
              />
            </div>
          </div>

          {/* Right Column: Ambulance Type & Live Booking Summary */}
          <div className="lg:col-span-5 space-y-4">
            <div className="lg:sticky lg:top-20 space-y-4">
              
              {/* Ambulance Category Selection */}
              <div className="bg-white rounded-2xl border border-gray-200/90 p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Select Ambulance</span>
                  <span className="text-[10.5px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                    🟢 {nearbyCounts.totalAvailable} Units Ready
                  </span>
                </div>

                <AmbulanceTypeSelector
                  selected={form.ambulanceType}
                  requestMode={requestMode}
                  nearbyCounts={nearbyCounts}
                  onChange={(val) => {
                    setForm((p) => ({ ...p, ambulanceType: val }));
                    if (errors.ambulanceType) setErrors((p) => ({ ...p, ambulanceType: '' }));
                  }}
                  onSelect={(val) => {
                    setForm((p) => ({ ...p, ambulanceType: val }));
                    if (errors.ambulanceType) setErrors((p) => ({ ...p, ambulanceType: '' }));
                  }}
                  error={errors.ambulanceType}
                />

                {/* Live Nearby Available Ambulances & Hospitals Radar Preview */}
                <div className="pt-3 border-t border-gray-100 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-700 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Live Units Around Your Pickup</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowMapPicker((v) => !v)}
                      className="text-blue-600 hover:underline font-bold cursor-pointer"
                    >
                      {showMapPicker ? 'Hide Map' : 'View on Map 🗺️'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {nearbyAmbulances.slice(0, 2).map((u) => (
                      <div
                        key={u.id}
                        className="p-2 rounded-xl bg-rose-50/60 border border-rose-100 flex items-center justify-between gap-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="font-extrabold text-slate-900 truncate">🚑 {u.vehicleNumber}</p>
                          <p className="text-[10px] text-slate-500 truncate">
                            {typeof u.driver === 'object' ? u.driver?.name : u.driver} • {u.type}
                          </p>
                        </div>
                        <span className="text-[10px] font-black text-rose-700 bg-white px-1.5 py-0.5 rounded-lg border border-rose-200 shrink-0">
                          {u.distance}km
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {nearbyHospitals.slice(0, 2).map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => selectHospital(h)}
                        className="p-2 rounded-xl bg-emerald-50/60 hover:bg-emerald-100/60 border border-emerald-100 flex items-center justify-between gap-1.5 text-[11px] text-left transition cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="font-extrabold text-emerald-950 truncate">🏥 {h.shortName}</p>
                          <p className="text-[10px] text-emerald-700 truncate">~{h.estimatedTime} min • 24/7 ER</p>
                        </div>
                        <span className="text-[10px] font-black text-emerald-700 bg-white px-1.5 py-0.5 rounded-lg border border-emerald-200 shrink-0">
                          {h.distance}km
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Fare & Dispatch Summary Card */}
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
                {/* Ticket Top Ribbon */}
                <div className={`p-4 text-white flex items-center justify-between ${
                  requestMode === 'emergency'
                    ? 'bg-gradient-to-r from-rose-600 via-red-600 to-rose-700'
                    : 'bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700'
                }`}>
                  <div className="flex items-center gap-2">
                    <span className="text-xl">{requestMode === 'emergency' ? '🚨' : '🏥'}</span>
                    <div>
                      <span className="font-extrabold text-xs uppercase tracking-wider block">
                        {requestMode === 'emergency' ? 'Priority Emergency Triage' : 'Standard Transfer Dispatch'}
                      </span>
                      <span className="text-[10px] text-white/80">
                        {requestMode === 'emergency' ? 'Instant Siren Auto-Route' : 'Scheduled Medical Transport'}
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-white/20 backdrop-blur-md text-white border border-white/30 shadow-xs">
                    {requestMode === 'emergency' ? '⚡ 3–5 MIN ETA' : '⏱️ 12–18 MIN ETA'}
                  </span>
                </div>

                {/* Connected Route Timeline */}
                <div className="p-4 space-y-3 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex items-start gap-2.5">
                      <div className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0 mt-0.5 text-[10px] font-black">
                        P
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Pickup</span>
                        <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {form.pickupLocation || 'Detecting pickup spot...'}
                        </p>
                      </div>
                    </div>

                    <div className="ml-2.5 border-l-2 border-dashed border-slate-300 dark:border-slate-700 h-3" />

                    <div className="flex items-start gap-2.5">
                      <div className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shrink-0 mt-0.5 text-[10px] font-black">
                        D
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Destination Hospital</span>
                        <p className="font-bold text-rose-700 dark:text-rose-400 truncate">
                          {form.destination || 'Auto-Route to Nearest Emergency ER'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Spec details grid */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-750 text-xs">
                    <div className="bg-white dark:bg-slate-800/80 p-2 rounded-xl border border-slate-200/80 dark:border-slate-700">
                      <span className="text-[9.5px] font-bold text-slate-400 block uppercase">Vehicle Class</span>
                      <span className="font-bold text-slate-900 dark:text-white">{form.ambulanceType} Unit</span>
                    </div>
                    <div className="bg-white dark:bg-slate-800/80 p-2 rounded-xl border border-slate-200/80 dark:border-slate-700">
                      <span className="text-[9.5px] font-bold text-slate-400 block uppercase">Station Units</span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">{nearbyCounts[form.ambulanceType] || 2} Nearby</span>
                    </div>
                  </div>
                </div>

                {/* Total Fare & Itemized Breakdown + CTA */}
                <div className="p-4 space-y-3 bg-white dark:bg-slate-900">
                  {/* Transparent Itemized Breakdown (Base Fare vs Emergency SOS Priority) */}
                  <div className="space-y-1.5 pb-2.5 border-b border-slate-100 dark:border-slate-800 text-xs">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Base Unit Fare ({form.ambulanceType}):</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        BDT {fareBreakdown.baseFare.toLocaleString()}
                      </span>
                    </div>
                    {requestMode === 'emergency' ? (
                      <div className="flex items-center justify-between text-rose-600 dark:text-rose-400">
                        <span className="font-semibold">🚨 Emergency SOS Priority Fee:</span>
                        <span className="font-extrabold">+BDT {fareBreakdown.surcharge.toLocaleString()}</span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
                        <span className="font-semibold">🏥 Standard Base Rate (No SOS Fee):</span>
                        <span className="font-extrabold">Save BDT {fareBreakdown.savings.toLocaleString()}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-baseline justify-between">
                    <div>
                      <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">Estimated Total Fare</span>
                      <span className="text-[10.5px] text-slate-400">Zero advance • Pay after arrival</span>
                    </div>
                    <div className="text-right">
                      <span className={`text-2xl font-black tracking-tight ${
                        requestMode === 'emergency' ? 'text-rose-600 dark:text-rose-400' : 'text-blue-600 dark:text-blue-400'
                      }`}>
                        BDT {estimatedFare.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {/* Submission / Duplicate Error Alert */}
                  {errors.submit && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300"
                    >
                      {errors.submit}
                    </div>
                  )}

                  {/* Primary Dispatch CTA */}
                  <button
                    type="submit"
                    disabled={loading || submitted}
                    className={`w-full py-4 px-4 rounded-2xl font-extrabold text-sm text-white shadow-xl transition-all cursor-pointer active:scale-[0.98] disabled:opacity-70 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
                      requestMode === 'emergency'
                        ? 'bg-gradient-to-r from-rose-600 via-red-600 to-rose-700 hover:from-rose-500 hover:to-red-600 shadow-rose-600/30'
                        : 'bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-500 hover:to-indigo-600 shadow-blue-600/30'
                    }`}
                  >
                    {loading ? (
                      <>
                        <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Submitting Request...</span>
                      </>
                    ) : (
                      <>
                        <span>{requestMode === 'emergency' ? '🚨 Dispatch Ambulance Now' : '🏥 Confirm Medical Transfer'}</span>
                        <span className="font-black">➔</span>
                      </>
                    )}
                  </button>

                  {/* Trust Badges */}
                  <div className="pt-1 flex items-center justify-center gap-3 text-[10.5px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <ShieldCheck size={13} className="text-emerald-600" />
                      24/7 Verified Dispatch
                    </span>
                    <span>•</span>
                    <span>Live GPS</span>
                    <span>•</span>
                    <span>Zero Advance</span>
                  </div>
                </div>
              </div>

            </div>
          </div>
        </form>
      </div>

      {/* ── BROWSE ALL HOSPITALS MODAL ── */}
      {showHospitalModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="p-5 border-b border-gray-100 flex items-center justify-between bg-emerald-50/50">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center text-xl">
                  🏥
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-base">Connected Emergency Hospitals</h3>
                  <p className="text-xs text-gray-500">Select destination for emergency triage</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowHospitalModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 hover:text-gray-700 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {/* Quick Auto-Triage Option */}
            <div className="p-4 bg-emerald-50/30 border-b border-gray-100">
              <button
                type="button"
                onClick={() => selectHospital(null)}
                className="w-full text-left p-3 rounded-2xl bg-white border-2 border-emerald-500 hover:bg-emerald-50/50 transition-all shadow-sm flex items-center justify-between"
              >
                <div className="flex items-center gap-3">
                  <span className="text-2xl">🚑</span>
                  <div>
                    <p className="font-bold text-emerald-900 text-sm">Auto-Route to Nearest Hospital</p>
                    <p className="text-xs text-gray-500">Dispatch system dynamically chooses the nearest capable emergency triage hospital</p>
                  </div>
                </div>
                <span className="text-xs font-bold text-emerald-700 bg-emerald-100 px-2.5 py-1 rounded-lg shrink-0">
                  Recommended
                </span>
              </button>
            </div>

            {/* Hospital Directory List (Prioritized by proximity from pickup spot) */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 divide-y divide-gray-50">
              {nearbyHospitals.map((h) => {
                const isSelected = form.destination === h.name;
                return (
                  <div
                    key={h.id}
                    onClick={() => selectHospital(h)}
                    className={`pt-2.5 first:pt-0 p-3 rounded-2xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-50/60 shadow-sm'
                        : 'border-gray-100 bg-white hover:border-emerald-200 hover:bg-gray-50/80'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="text-2xl mt-0.5 shrink-0">{h.icon}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-bold text-gray-900 text-sm">{h.name}</p>
                          <span className="text-[10px] font-semibold bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">
                            {h.type}
                          </span>
                        </div>
                        {h.distance !== undefined && (
                          <p className="text-xs text-emerald-800 font-bold mt-0.5 flex items-center gap-1">
                            <span>📍</span>
                            <span>{h.distance} km from your pickup point</span>
                            <span>•</span>
                            <span>~{h.estimatedTime} min drive</span>
                          </p>
                        )}
                        <p className="text-xs text-gray-500 mt-0.5">📍 {h.area}</p>
                        <p className="text-xs text-emerald-700 font-medium mt-1">🚨 {h.emergency}</p>
                        {h.hotline && (
                          <p className="text-[11px] text-gray-400 mt-1 flex items-center gap-1">
                            <Phone size={10} className="text-emerald-600" />
                            <span>Hotline: <strong>{h.hotline}</strong></span>
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 pt-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectHospital(h);
                        }}
                        className={`text-xs font-semibold px-3 py-1.5 rounded-xl transition-all ${
                          isSelected
                            ? 'bg-emerald-600 text-white'
                            : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        {isSelected ? 'Selected' : 'Select'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-gray-100 bg-gray-50 flex items-center justify-between text-xs text-gray-500">
              <span>{nearbyHospitals.length} emergency hospitals connected around your pickup point</span>
              <button
                type="button"
                onClick={() => setShowHospitalModal(false)}
                className="font-semibold text-gray-700 hover:text-gray-900"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <BottomNav />
    </div>
  );
}

'use client';
// src/app/(user)/tracking/[id]/page.jsx
// Real-Time End-to-End Emergency Live Tracking Console
// Supports: User Request -> Driver Acceptance (Live RTDB/Broadcast Sync) -> Nearby Ambulances Responding -> Close-Up Street Navigation -> Nearest Hospital ER Transfer

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { bookingAPI, paymentAPI } from '@/lib/api';
import PostTripPaymentModal, { getSavedTripPayment, downloadPaymentReceiptPDF } from '@/components/payment/PostTripPaymentModal';
import { getFareBreakdown } from '@/components/ambulance/AmbulanceTypeSelector';
import { connectSocket } from '@/lib/socket';
import { getToken } from '@/lib/auth';
import {
  updateAmbulanceLocation,
  updateDestinationHospital,
  subscribeToRequest,
  subscribeToDriverLiveLocation,
  updateUserLiveLocation,
  updateDriverLiveLocation,
  acceptAmbulanceRequest,
  updateRequestStatus,
  completeOrCancelTrip,
} from '@/lib/firebaseTracking';
import {
  getNearbyHospitals,
  TOP_HOSPITALS,
  fetchRealNearbyHospitals,
  generateNearbyAmbulances,
} from '@/lib/hospitalData';
import { dispatchAlert } from '@/lib/notifications';
import {
  Play,
  Pause,
  RotateCcw,
  Phone,
  Hospital,
  AlertCircle,
  Radio,
  MapPin,
  Navigation,
  ShieldCheck,
  Zap,
  CheckCircle2,
  Eye,
  EyeOff,
  ArrowRight,
  Clock,
  Share2,
  Check,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  HeartPulse,
  Wifi,
  CreditCard,
  Download,
} from 'lucide-react';

// Leaflet map — no SSR
const MapComponent = dynamic(() => import('@/components/map/MapComponent'), { ssr: false });

const STATUS_STEPS = ['Pending', 'Accepted', 'En Route', 'Arrived', 'Heading to Hospital', 'Completed'];
const DEFAULT_HOSPITAL = TOP_HOSPITALS[0];

// Normalize status strings from Firebase/Backend into canonical STATUS_STEPS values
function normalizeStatus(raw) {
  if (!raw) return 'Pending';
  const s = String(raw).trim().toLowerCase();
  if (s === 'pending') return 'Pending';
  if (s === 'accepted') return 'Accepted';
  if (s === 'en route' || s === 'enroute' || s === 'en_route') return 'En Route';
  if (s === 'arrived') return 'Arrived';
  if (s === 'heading to hospital' || s === 'heading_to_hospital' || s === 'in_transit') return 'Heading to Hospital';
  if (s === 'completed' || s === 'done') return 'Completed';
  return raw;
}

// Haversine distance in kilometers
function calcDistKm(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Compass bearing in degrees (0..360) from point A -> point B
function calcBearing(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return 0;
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Contextual pre-arrival first-aid tips tailored to emergency type
const PRE_ARRIVAL_TIPS = {
  cardiac: {
    label: 'Cardiac Emergency Protocol',
    tips: [
      'Keep the patient seated or half-reclining calmly; loosen tight collar or clothing.',
      'Do not give food or heavy liquids; keep emergency medications (e.g., nitroglycerin) visible for paramedics.',
      'Unlock the main gate/elevator and assign someone to wave the ambulance crew in.',
    ],
  },
  accident: {
    label: 'Road / Trauma Safety Protocol',
    tips: [
      'Do not move the patient’s neck or spine unless there is immediate fire or traffic danger.',
      'Apply gentle, steady direct pressure with a clean cloth to any active external bleeding.',
      'Keep bystanders clear so the stretcher team has an unobstructed path.',
    ],
  },
  respiratory: {
    label: 'Breathing Difficulty Protocol',
    tips: [
      'Sit the patient upright leaning slightly forward to ease airway expansion.',
      'Keep windows open for fresh airflow and keep any prescribed inhaler ready.',
      'Prepare ID, recent prescriptions, and keep the pickup entrance clear.',
    ],
  },
  maternity: {
    label: 'Maternity Emergency Protocol',
    tips: [
      'Keep the mother comfortable on her left side with pillows and calm, steady breathing.',
      'Gather maternity records, blood group card, and hospital file for instant ER triage.',
      'Keep entrance lighting on and phone ringer loud for the ambulance pilot.',
    ],
  },
  trauma: {
    label: 'Acute Trauma Protocol',
    tips: [
      'Keep the patient warm with a light blanket to help prevent shock.',
      'Apply firm clean pressure to bleeding areas; avoid removing embedded objects.',
      'Keep your phone line open for the paramedic team on approach.',
    ],
  },
  general: {
    label: 'Pre-Arrival Readiness Checklist',
    tips: [
      'Unlock main gate, turn on porch/entry lights, and clear driveway access.',
      'Keep patient NID, current prescriptions, and medical history ready to hand over.',
      'Stay near the pickup pin or have a family member meet the ambulance curbside.',
    ],
  },
};

function formatArrivalClock(minutes) {
  if (minutes == null || isNaN(minutes)) return null;
  const arrival = new Date(Date.now() + Math.max(1, minutes) * 60000);
  return arrival.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function getSavedLastLocation() {
  if (typeof window === 'undefined') return null;
  try {
    const saved = localStorage.getItem('user_last_location');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number') {
        return { lat: parsed.lat, lng: parsed.lng, label: parsed.label };
      }
    }
  } catch { }
  return null;
}

function getUserCurrentLocation() {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !navigator?.geolocation) {
      resolve(getSavedLastLocation());
      return;
    }
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(safetyTimer);
      resolve(val);
    };
    const safetyTimer = setTimeout(() => done(getSavedLastLocation()), 12000);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => done({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => {
          try {
            navigator.geolocation.getCurrentPosition(
              (pos) => done({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
              () => done(getSavedLastLocation()),
              { enableHighAccuracy: false, timeout: 6000, maximumAge: 30000 }
            );
          } catch {
            done(getSavedLastLocation());
          }
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    } catch {
      done(getSavedLastLocation());
    }
  });
}

export default function TrackingPage() {
  const { id } = useParams();
  const router = useRouter();

  const [booking, setBooking] = useState(null);
  const [driverPos, setDriverPos] = useState(null);
  const [patientPos, setPatientPos] = useState(null);
  const [pickupAddress, setPickupAddress] = useState('Patient Pickup Location');

  // Phase: 'pickup' (Ambulance -> Patient) | 'hospital' (Patient -> Destination Hospital ER)
  const [tripPhase, setTripPhase] = useState('pickup');
  const [selectedAmbulanceUnit, setSelectedAmbulanceUnit] = useState(null);
  const [osmHospitals, setOsmHospitals] = useState([]);
  const [selectedHospital, setSelectedHospital] = useState(DEFAULT_HOSPITAL);
  const hasExplicitHospitalRef = useRef(false);

  // Map visibility toggles to keep the map super clean & uncluttered
  const [showNearbyUnitsOnMap, setShowNearbyUnitsOnMap] = useState(true);
  const [showNearbyHospitalsOnMap, setShowNearbyHospitalsOnMap] = useState(true);

  const [roadRoute, setRoadRoute] = useState(null);
  const [roadSteps, setRoadSteps] = useState([]);
  const [routeProgressIdx, setRouteProgressIdx] = useState(0);
  const [driverHeading, setDriverHeading] = useState(0);
  const [roadStats, setRoadStats] = useState({ distanceKm: null, durationMin: null });

  // Enhanced Live Tracking UX controls (additive — zero existing controls removed)
  const [simSpeed, setSimSpeed] = useState(1); // 1x | 2x | 3x
  const simSpeedRef = useRef(1);
  const [isMapExpanded, setIsMapExpanded] = useState(false);
  const [voiceAlertsEnabled, setVoiceAlertsEnabled] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const lastSpokenRef = useRef('');
  const [autoDispatchEnabled, setAutoDispatchEnabled] = useState(true);
  const [autoDispatchSec, setAutoDispatchSec] = useState(2);
  const hasAutoDispatchedRef = useRef(false);

  // Post-Trip Online Payment state (strictly activated ONLY after trip completion)
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [tripPaymentReceipt, setTripPaymentReceipt] = useState(null);

  useEffect(() => {
    const reqKey = id || 'active_trip';
    const cachedPay = getSavedTripPayment(reqKey);
    if (cachedPay) setTripPaymentReceipt(cachedPay);
    if (typeof window !== 'undefined' && getToken()) {
      paymentAPI
        .getByBooking(reqKey)
        .then((res) => {
          const p = res.data?.data?.payment;
          if (p) setTripPaymentReceipt(p);
        })
        .catch(() => {});
    }
  }, [id]);

  // Live movement simulation state
  const [isSimulating, setIsSimulating] = useState(false);
  const simIntervalRef = useRef(null);
  const simRouteIndexRef = useRef(0);
  const simRoutePointsRef = useRef([]);
  const lastRouteTargetRef = useRef('');

  useEffect(() => {
    simSpeedRef.current = simSpeed;
  }, [simSpeed]);

  // Optional Web Speech voice milestone announcer (never speaks unless user enables it)
  const speakMilestone = useCallback(
    (text) => {
      if (!voiceAlertsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      if (!text || lastSpokenRef.current === text) return;
      lastSpokenRef.current = text;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = 1.02;
        utter.pitch = 1;
        window.speechSynthesis.speak(utter);
      } catch {}
    },
    [voiceAlertsEnabled]
  );

  const handleShareTrackingLink = async () => {
    if (typeof window === 'undefined') return;
    const shareUrl = window.location.href;
    const shareTitle = `Live Emergency Ambulance Tracking — ${booking?.driver?.vehicle_number || 'AmbulanceFinder'}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: shareTitle, text: 'Track our emergency ambulance live:', url: shareUrl });
        return;
      }
    } catch {}
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2400);
    } catch {}
  };

  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [dispatchingUnit, setDispatchingUnit] = useState(false);

  const [liveStreamStatus, setLiveStreamStatus] = useState({
    active: false,
    source: 'Connected to Live Firebase RTDB',
    speed: 0,
    lastUpdated: null,
  });

  // Compute nearby hospitals strictly around patient's real pickup spot
  const nearbyHospitals = useMemo(() => {
    const baseLat = patientPos?.lat ?? 23.8103;
    const baseLng = patientPos?.lng ?? 90.4125;
    if (osmHospitals.length > 0) return osmHospitals;
    return getNearbyHospitals(baseLat, baseLng, pickupAddress, 8);
  }, [osmHospitals, patientPos?.lat, patientPos?.lng, pickupAddress]);

  // Compute nearby available ambulances around patient's exact pickup spot
  const nearbyAmbulances = useMemo(() => {
    const lat = patientPos?.lat ?? 23.8103;
    const lng = patientPos?.lng ?? 90.4125;
    return generateNearbyAmbulances(lat, lng, pickupAddress);
  }, [patientPos?.lat, patientPos?.lng, pickupAddress]);

  // Fetch real OSM hospitals near patient location
  useEffect(() => {
    if (patientPos?.lat && patientPos?.lng) {
      fetchRealNearbyHospitals(patientPos.lat, patientPos.lng, pickupAddress, 5000).then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setOsmHospitals(list);
        }
      });
    }
  }, [patientPos?.lat, patientPos?.lng, pickupAddress]);

  // Keep default hospital synced to closest hospital around patient
  useEffect(() => {
    if (!hasExplicitHospitalRef.current && nearbyHospitals.length > 0 && patientPos) {
      setSelectedHospital(nearbyHospitals[0]);
    }
  }, [nearbyHospitals, patientPos]);

  const normalizedStatus = normalizeStatus(booking?.status);
  const isPendingAcceptance = normalizedStatus === 'Pending';

  // Reverse geocode pickup address if missing
  const reverseGeocodePickup = useCallback(async (lat, lng) => {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=en`,
        { headers: { 'User-Agent': 'AmbulanceFinderApp/1.0' } }
      );
      if (res.ok) {
        const data = await res.json();
        const a = data.address || {};
        const parts = [a.road || a.suburb || a.neighbourhood || '', a.city_district || a.suburb || '', a.city || a.town || 'Dhaka'].filter(Boolean);
        const unique = parts.filter((v, i, arr) => arr.indexOf(v) === i);
        if (unique.length > 0) setPickupAddress(unique.join(', '));
      }
    } catch { }
  }, []);

  // ── 1. Load Initial Booking from Backend / LocalStorage / GPS ──
  useEffect(() => {
    const loadBooking = async () => {
      try {
        let cached = null;
        try {
          const byId = id ? localStorage.getItem(`booking_${id}`) : null;
          const current = localStorage.getItem('current_active_booking');
          const raw = byId || current;
          if (raw) cached = JSON.parse(raw);
        } catch { }

        let userLastLoc = null;
        try {
          const rawLoc = localStorage.getItem('user_last_location');
          if (rawLoc) userLastLoc = JSON.parse(rawLoc);
        } catch { }

        let b = null;
        try {
          const res = await bookingAPI.getById(id);
          b = res.data?.booking || res.data?.data || res.data;
        } catch (apiErr) {
          if (apiErr?.response?.status === 403) {
            setAuthError(apiErr.response?.data?.message || 'Access denied. You are not authorized to track this booking.');
            setLoading(false);
            return;
          }
        }

        let pLat = b?.pickupLat ?? b?.pickup_lat ?? cached?.pickup?.lat ?? userLastLoc?.lat ?? null;
        let pLng = b?.pickupLng ?? b?.pickup_lng ?? cached?.pickup?.lng ?? userLastLoc?.lng ?? null;
        let pAddress = b?.pickupAddress ?? b?.pickup_address ?? cached?.pickup?.address ?? userLastLoc?.label ?? null;

        if (pLat == null || pLng == null) {
          const gps = await getUserCurrentLocation();
          pLat = gps ? gps.lat : 23.8103;
          pLng = gps ? gps.lng : 90.4125;
        }

        const resolvedPickup = { lat: Number(pLat), lng: Number(pLng) };
        setPatientPos(resolvedPickup);
        if (pAddress) setPickupAddress(pAddress);
        else reverseGeocodePickup(resolvedPickup.lat, resolvedPickup.lng);

        // Resolve nearest / chosen destination hospital
        const destName = b?.destinationAddress || b?.destination || cached?.destination?.name || '';
        const destLat = b?.destinationLat || b?.destination_lat || cached?.destination?.lat || null;
        const destLng = b?.destinationLng || b?.destination_lng || cached?.destination?.lng || null;
        const localHospitals = getNearbyHospitals(resolvedPickup.lat, resolvedPickup.lng, pAddress, 10);

        let targetHosp = null;
        if (destLat != null && destLng != null && !isNaN(Number(destLat)) && !isNaN(Number(destLng))) {
          const dist = calcDistKm(resolvedPickup.lat, resolvedPickup.lng, Number(destLat), Number(destLng));
          targetHosp = {
            id: cached?.destination?.id || 'target_hospital',
            name: destName || 'Destination Emergency Hospital',
            shortName: cached?.destination?.shortName || destName.split(',')[0],
            lat: Number(destLat),
            lng: Number(destLng),
            distance: dist != null ? Number(dist.toFixed(1)) : 1.2,
            hotline: cached?.destination?.hotline || '01711-234567',
            emergency: cached?.destination?.emergency || '24/7 Emergency & Acute Trauma Center',
            area: cached?.destination?.area || pAddress || 'Nearby Medical Center',
          };
          hasExplicitHospitalRef.current = true;
        } else if (destName && !destName.toLowerCase().includes('nearest')) {
          targetHosp =
            localHospitals.find((h) => h.name.toLowerCase().includes(destName.toLowerCase()) || destName.toLowerCase().includes(h.shortName.toLowerCase())) ||
            TOP_HOSPITALS.find((h) => h.name.toLowerCase().includes(destName.toLowerCase()) || destName.toLowerCase().includes(h.shortName.toLowerCase()));
          if (targetHosp) hasExplicitHospitalRef.current = true;
        }

        if (!targetHosp && localHospitals.length > 0) {
          targetHosp = localHospitals[0];
        }
        if (targetHosp) setSelectedHospital(targetHosp);

        // Determine initial status — respect Pending if freshly created and not yet accepted!
        const initialStatus = normalizeStatus(b?.status || cached?.status || 'Pending');
        if (initialStatus === 'Heading to Hospital' || initialStatus === 'Completed') {
          setTripPhase('hospital');
        }

        const initialFleet = generateNearbyAmbulances(resolvedPickup.lat, resolvedPickup.lng, pAddress);
        const closestAmb = initialFleet[0];

        // If already accepted / en route, set initial realistic driver position (~0.6 km away, NOT on top of patient)
        if (initialStatus !== 'Pending' && closestAmb) {
          setDriverPos({ lat: closestAmb.lat, lng: closestAmb.lng });
          setSelectedAmbulanceUnit(closestAmb);
        }

        const fallbackBooking = {
          id: id || cached?.id || 'active_trip',
          status: initialStatus,
          patientName: b?.patientName || cached?.patientName || 'Emergency Patient',
          emergencyType: b?.emergencyType || cached?.emergencyType || 'Emergency',
          ambulanceType: b?.ambulanceType || cached?.ambulanceType || 'Advanced',
          pickupAddress: pAddress || 'Patient Emergency Location',
          destination: targetHosp ? targetHosp.name : destName || 'Nearest Emergency Hospital',
          driver: b?.driver || (initialStatus !== 'Pending' && closestAmb
            ? {
              name: closestAmb.driver.name,
              phone: closestAmb.driver.phone,
              rating: closestAmb.rating,
              vehicle_number: closestAmb.vehicleNumber,
              type: closestAmb.type,
            }
            : null),
        };
        setBooking(b ? { ...fallbackBooking, ...b, status: initialStatus } : fallbackBooking);
      } catch (err) {
        console.warn('Load booking error:', err);
      } finally {
        setLoading(false);
      }
    };

    loadBooking();
  }, [id, reverseGeocodePickup]);

  // ── 2. Real-Time Firebase & Cross-Tab Synchronization (Driver Acceptance, Live GPS, Status, Hospital) ──
  useEffect(() => {
    const reqKey = id || 'active_trip';

    // A. Listen to request acceptance, driver assignment, status changes & hospital updates
    const unsubRequest = subscribeToRequest(reqKey, (reqData) => {
      if (!reqData) return;
      const incomingStatus = normalizeStatus(reqData.status);

      setBooking((prev) => {
        const nextDriver = reqData.driverDetails
          ? {
            name: reqData.driverDetails.name || 'Assigned Driver',
            phone: reqData.driverDetails.phone || '01942809157',
            rating: reqData.driverDetails.rating || 4.9,
            vehicle_number: reqData.driverDetails.vehicleNumber || 'DHA-4421',
            type: reqData.driverDetails.type || prev?.ambulanceType || 'Advanced',
          }
          : prev?.driver;

        return {
          ...prev,
          status: incomingStatus || prev?.status,
          pickupAddress: reqData.pickup?.address || prev?.pickupAddress,
          driver: nextDriver,
        };
      });

      if (reqData.pickup?.lat && reqData.pickup?.lng) {
        setPatientPos({ lat: Number(reqData.pickup.lat), lng: Number(reqData.pickup.lng) });
      }

      // If driver just accepted with coordinates, set ambulance position cleanly
      if (reqData.driverDetails?.lat && reqData.driverDetails?.lng) {
        setDriverPos((prev) => prev || { lat: Number(reqData.driverDetails.lat), lng: Number(reqData.driverDetails.lng) });
      }

      if (reqData.destination?.lat && reqData.destination?.lng) {
        hasExplicitHospitalRef.current = true;
        setSelectedHospital((prev) => ({
          ...prev,
          id: reqData.destination.id || prev?.id || 'target_hosp',
          name: reqData.destination.name || prev?.name,
          shortName: reqData.destination.shortName || reqData.destination.name?.split(',')[0] || prev?.shortName,
          lat: Number(reqData.destination.lat),
          lng: Number(reqData.destination.lng),
          hotline: reqData.destination.hotline || prev?.hotline || '01711-234567',
          area: reqData.destination.area || prev?.area || '',
        }));
      }

      if (incomingStatus === 'Heading to Hospital' || incomingStatus === 'Completed') {
        setTripPhase('hospital');
      } else if (incomingStatus === 'Accepted' || incomingStatus === 'En Route') {
        setTripPhase('pickup');
      }
    });

    // B. Listen to live driver GPS stream (locations/{id}/driver)
    const unsubDriverLoc = subscribeToDriverLiveLocation(reqKey, (driverData) => {
      if (!driverData || typeof driverData.lat !== 'number' || typeof driverData.lng !== 'number') return;

      const dLat = Number(driverData.lat);
      const dLng = Number(driverData.lng);
      const incomingStatus = driverData.status ? normalizeStatus(driverData.status) : null;

      // Guard against same-device GPS collision (if driver laptop GPS == patient GPS before arrival)
      setPatientPos((curPatient) => {
        if (
          curPatient &&
          incomingStatus !== 'Arrived' &&
          incomingStatus !== 'Heading to Hospital' &&
          incomingStatus !== 'Completed'
        ) {
          const distToPatient = calcDistKm(dLat, dLng, curPatient.lat, curPatient.lng);
          if (distToPatient != null && distToPatient < 0.08 && !isSimulating) {
            // Offset cleanly to realistic nearby station (~0.7 km away) so route & pins never collapse
            setDriverPos((prev) => prev || { lat: curPatient.lat + 0.0045, lng: curPatient.lng + 0.0052 });
            return curPatient;
          }
        }
        setDriverPos({ lat: dLat, lng: dLng });
        return curPatient;
      });

      if (incomingStatus) {
        setBooking((prev) => (prev ? { ...prev, status: incomingStatus } : prev));
        if (incomingStatus === 'Heading to Hospital' || incomingStatus === 'Completed') {
          setTripPhase('hospital');
        }
      }

      if (typeof driverData.heading === 'number') {
        setDriverHeading(driverData.heading);
      }
      setLiveStreamStatus({
        active: true,
        source: socketConnected ? 'Firebase RTDB + Socket.IO' : 'Live Driver GPS (RTDB)',
        speed: driverData.speed ?? 38,
        lastUpdated: new Date(driverData.timestamp || Date.now()).toLocaleTimeString(),
      });
    });

    // B2. Dual-channel Socket.IO subscription (joins authenticated booking room for backend pushes)
    let socketCleanup = null;
    if (typeof window !== 'undefined' && getToken() && reqKey && /^\d+$/.test(String(reqKey))) {
      try {
        const sock = connectSocket();
        const numericId = Number(reqKey);

        const handleConnect = () => {
          setSocketConnected(true);
          sock.emit('join:booking', { bookingId: numericId });
        };
        const handleDisconnect = () => setSocketConnected(false);

        const handleSocketLocation = (payload) => {
          const lat = payload?.location?.lat ?? payload?.lat;
          const lng = payload?.location?.lng ?? payload?.lng;
          if (typeof lat !== 'number' || typeof lng !== 'number') return;
          setDriverPos((prev) => {
            if (prev) setDriverHeading(calcBearing(prev.lat, prev.lng, lat, lng));
            return { lat, lng };
          });
          setLiveStreamStatus({
            active: true,
            source: 'Socket.IO + Firebase RTDB',
            speed: payload.speed ?? 38,
            lastUpdated: new Date(payload.timestamp || Date.now()).toLocaleTimeString(),
          });
        };

        const handleSocketStatus = (payload) => {
          if (!payload?.status) return;
          const next = normalizeStatus(payload.status);
          setBooking((prev) => (prev ? { ...prev, status: next } : prev));
          if (next === 'Heading to Hospital' || next === 'Completed') setTripPhase('hospital');
        };

        if (sock.connected) handleConnect();
        sock.on('connect', handleConnect);
        sock.on('disconnect', handleDisconnect);
        sock.on('ambulance:location', handleSocketLocation);
        sock.on('booking:status', handleSocketStatus);
        sock.on('booking:status-change', handleSocketStatus);

        socketCleanup = () => {
          sock.emit('leave:booking', { bookingId: numericId });
          sock.off('connect', handleConnect);
          sock.off('disconnect', handleDisconnect);
          sock.off('ambulance:location', handleSocketLocation);
          sock.off('booking:status', handleSocketStatus);
          sock.off('booking:status-change', handleSocketStatus);
        };
      } catch {}
    }

    // C. Broadcast user's live GPS to locations/{id}/user (without overwriting booked pickup spot)
    let watchId = null;
    if (typeof window !== 'undefined' && navigator?.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          updateUserLiveLocation(reqKey, { lat: pos.coords.latitude, lng: pos.coords.longitude });
        },
        () => { },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
      );
    }

    return () => {
      unsubRequest?.();
      unsubDriverLoc?.();
      socketCleanup?.();
      if (watchId != null && navigator?.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [id, isSimulating]);

  // ── 3. Fetch Turn-by-Turn Road Route from OSRM ──
  const fetchRoadRoute = useCallback(async (startPt, endPt) => {
    if (!startPt || !endPt) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${startPt.lng},${startPt.lat};${endPt.lng},${endPt.lat}?overview=full&geometries=geojson&steps=true`;
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (res.ok) {
        const data = await res.json();
        const route = data.routes?.[0];
        const coords = route?.geometry?.coordinates || [];
        if (coords.length > 1) {
          const leafletPoints = coords.map((c) => [c[1], c[0]]);
          setRoadRoute(leafletPoints);
          setRouteProgressIdx(0);
          simRoutePointsRef.current = leafletPoints;
          if (leafletPoints.length > 1) {
            setDriverHeading(calcBearing(leafletPoints[0][0], leafletPoints[0][1], leafletPoints[1][0], leafletPoints[1][1]));
          }

          // Parse human-readable turn-by-turn street instructions
          const rawSteps = route?.legs?.[0]?.steps || [];
          const parsedSteps = rawSteps
            .map((st) => {
              const mod = st.maneuver?.modifier ? `${st.maneuver.modifier} ` : '';
              const type = st.maneuver?.type || 'continue';
              const road = st.name || 'main road';
              const distM = Math.round(st.distance || 0);
              const distLabel = distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${distM} m`;
              if (type === 'arrive') return `Arrive at destination`;
              if (type === 'depart') return `Head ${mod}on ${road} • ${distLabel}`;
              return `${type.charAt(0).toUpperCase() + type.slice(1)} ${mod}onto ${road} • ${distLabel}`;
            })
            .filter(Boolean);
          setRoadSteps(parsedSteps);

          setRoadStats({
            distanceKm: (route.distance / 1000).toFixed(1),
            durationMin: Math.max(1, Math.round(route.duration / 60)),
          });
          return leafletPoints;
        }
      }
    } catch { } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    // Smooth fallback curve
    const steps = 16;
    const directLine = [];
    for (let i = 0; i <= steps; i++) {
      const r = i / steps;
      const curve = Math.sin(r * Math.PI) * 0.0018;
      directLine.push([
        startPt.lat + (endPt.lat - startPt.lat) * r + curve,
        startPt.lng + (endPt.lng - startPt.lng) * r,
      ]);
    }
    setRoadRoute(directLine);
    setRouteProgressIdx(0);
    setRoadSteps(['Follow highlighted emergency corridor directly to destination']);
    simRoutePointsRef.current = directLine;
    const dist = calcDistKm(startPt.lat, startPt.lng, endPt.lat, endPt.lng) || 0.8;
    setRoadStats({
      distanceKm: dist.toFixed(1),
      durationMin: Math.max(1, Math.round((dist / 35) * 60)),
    });
    return directLine;
  }, []);

  // Automatically fetch road route whenever an active driver or phase target changes
  useEffect(() => {
    if (isSimulating || isPendingAcceptance) return;

    if (tripPhase === 'pickup') {
      if (!patientPos || !driverPos) return;
      const dist = calcDistKm(driverPos.lat, driverPos.lng, patientPos.lat, patientPos.lng);
      if (dist != null && dist < 0.05) {
        setRoadStats({ distanceKm: '0.0', durationMin: 0 });
        return;
      }
      const key = `p_${driverPos.lat.toFixed(3)}_${driverPos.lng.toFixed(3)}_${patientPos.lat.toFixed(3)}_${patientPos.lng.toFixed(3)}`;
      if (lastRouteTargetRef.current === key) return;
      lastRouteTargetRef.current = key;
      fetchRoadRoute(driverPos, patientPos);
    } else {
      if (!selectedHospital) return;
      const startPt = driverPos || patientPos;
      if (!startPt) return;
      const dist = calcDistKm(startPt.lat, startPt.lng, selectedHospital.lat, selectedHospital.lng);
      if (dist != null && dist < 0.05) {
        setRoadStats({ distanceKm: '0.0', durationMin: 0 });
        return;
      }
      const key = `h_${startPt.lat.toFixed(3)}_${startPt.lng.toFixed(3)}_${selectedHospital.id}`;
      if (lastRouteTargetRef.current === key) return;
      lastRouteTargetRef.current = key;
      fetchRoadRoute(startPt, { lat: selectedHospital.lat, lng: selectedHospital.lng });
    }
  }, [
    isPendingAcceptance,
    isSimulating,
    tripPhase,
    selectedHospital?.id,
    selectedHospital?.lat,
    selectedHospital?.lng,
    patientPos?.lat,
    patientPos?.lng,
    driverPos?.lat,
    driverPos?.lng,
    fetchRoadRoute,
  ]);

  // Reusable smooth 60fps road-following engine (used by auto-dispatch, unit switch, and Play button)
  const runSmoothDrive = useCallback(
    (points, targetPt, phase, driverMetaOverride = null) => {
      if (!points || points.length < 2 || !targetPt) return;

      const reqKey = id || 'active_trip';
      const activeStatus = phase === 'pickup' ? 'En Route' : 'Heading to Hospital';
      const activeVehicle =
        driverMetaOverride?.vehicleNumber || booking?.driver?.vehicle_number || 'DHA-4421';
      const activeDriverName =
        driverMetaOverride?.driverName || booking?.driver?.name || 'Assigned Driver';

      simRoutePointsRef.current = points;
      simRouteIndexRef.current = 0;
      setRouteProgressIdx(0);
      setIsSimulating(true);
      if (simIntervalRef.current) clearInterval(simIntervalRef.current);

      simIntervalRef.current = setInterval(() => {
        const allPts = simRoutePointsRef.current;
        if (!allPts || simRouteIndexRef.current >= allPts.length - 1) {
          setIsSimulating(false);
          clearInterval(simIntervalRef.current);

          if (phase === 'pickup') {
            setBooking((prev) => ({ ...prev, status: 'Arrived' }));
            setRoadStats({ distanceKm: '0.0', durationMin: 0 });
            setRouteProgressIdx(Math.max(0, (allPts?.length || 1) - 1));
            setDriverPos({ lat: targetPt.lat, lng: targetPt.lng });
            speakMilestone(`Ambulance ${activeVehicle} has arrived at your pickup location.`);
            updateRequestStatus(reqKey, 'Arrived');
            updateDriverLiveLocation(reqKey, {
              lat: targetPt.lat,
              lng: targetPt.lng,
              speed: 0,
              heading: 0,
              status: 'Arrived',
              driverName: activeDriverName,
              vehicleNumber: activeVehicle,
            });
            dispatchAlert({
              channel: 'both',
              type: 'arrived',
              title: '📍 Ambulance Arrived at Pickup!',
              message: `Unit ${activeVehicle} is outside ${pickupAddress}. Ready to board for ${selectedHospital.shortName} ER.`,
              recipientPhone: '+880 1700-000000',
              bookingId: reqKey,
              link: `/tracking/${reqKey}`,
              syncBackend: true,
            });
          } else {
            setBooking((prev) => ({ ...prev, status: 'Completed' }));
            setRoadStats({ distanceKm: '0.0', durationMin: 0 });
            setRouteProgressIdx(Math.max(0, (allPts?.length || 1) - 1));
            setDriverPos({ lat: targetPt.lat, lng: targetPt.lng });
            speakMilestone(`Patient arrived safely at ${selectedHospital.shortName} Emergency Room.`);
            updateRequestStatus(reqKey, 'Completed');
            updateDriverLiveLocation(reqKey, {
              lat: targetPt.lat,
              lng: targetPt.lng,
              speed: 0,
              heading: 0,
              status: 'Completed',
              driverName: activeDriverName,
              vehicleNumber: activeVehicle,
            });
            dispatchAlert({
              channel: 'both',
              type: 'completed',
              title: '✅ Arrived Safely at Hospital ER!',
              message: `Patient delivered safely to ${selectedHospital.name} Emergency Room. Trip #${reqKey} completed.`,
              recipientPhone: '+880 1700-000000',
              bookingId: reqKey,
              link: `/tracking/${reqKey}`,
              syncBackend: true,
            });
          }
          return;
        }

        // Advance smoothly along real road polyline (respecting 1x / 2x / 3x speed selector)
        const baseStep = allPts.length > 80 ? 2 : 1;
        const stepIncrement = Math.max(1, Math.round(baseStep * simSpeedRef.current));
        const prevIdx = simRouteIndexRef.current;
        const nextIdx = Math.min(prevIdx + stepIncrement, allPts.length - 1);
        simRouteIndexRef.current = nextIdx;
        setRouteProgressIdx(nextIdx);

        const prevPt = allPts[prevIdx];
        const pt = allPts[nextIdx];
        const newLoc = { lat: pt[0], lng: pt[1] };
        const bearing = prevPt ? calcBearing(prevPt[0], prevPt[1], pt[0], pt[1]) : 0;

        setDriverPos(newLoc);
        setDriverHeading(bearing);

        const remaining = calcDistKm(newLoc.lat, newLoc.lng, targetPt.lat, targetPt.lng);
        const speed = Math.round(36 + Math.random() * 10);
        setRoadStats({
          distanceKm: remaining != null && remaining < 0.05 ? '0.0' : remaining != null ? remaining.toFixed(1) : '0.0',
          durationMin: remaining != null && remaining < 0.05 ? 0 : Math.max(1, Math.round(((remaining || 0) / 36) * 60)),
        });

        setLiveStreamStatus({
          active: true,
          source: phase === 'pickup' ? 'Live Drive ➔ Patient Pickup' : `Live Drive ➔ ${selectedHospital.shortName}`,
          speed,
          lastUpdated: new Date().toLocaleTimeString(),
        });

        updateDriverLiveLocation(reqKey, {
          lat: newLoc.lat,
          lng: newLoc.lng,
          speed,
          heading: Math.round(bearing),
          status: activeStatus,
          driverName: activeDriverName,
          vehicleNumber: activeVehicle,
        });
      }, 450);
    },
    [id, booking?.driver?.vehicle_number, booking?.driver?.name, pickupAddress, selectedHospital, speakMilestone]
  );

  // ── 4. Dispatch / Accept Any Nearby Ambulance (1-Click or Auto-Assign + Instant Live Movement) ──
  const handleSelectAmbulance = useCallback(
    async (amb, { autoStartDrive = true } = {}) => {
      if (!amb) return;
      hasAutoDispatchedRef.current = true;
      setDispatchingUnit(true);
      try {
        setIsSimulating(false);
        if (simIntervalRef.current) clearInterval(simIntervalRef.current);

        setSelectedAmbulanceUnit(amb);
        const ambLat = Number(amb.lat || amb.location?.lat);
        const ambLng = Number(amb.lng || amb.location?.lng);
        const driverName = typeof amb.driver === 'object' ? amb.driver?.name : amb.driver || 'Assigned Driver';
        const driverPhone = typeof amb.driver === 'object' ? amb.driver?.phone : '01942809157';
        const vehicleNumber = amb.vehicleNumber || 'DHA-4421';

        const newPos = { lat: ambLat, lng: ambLng };
        setDriverPos(newPos);
        setTripPhase('pickup');
        lastRouteTargetRef.current = '';

        setBooking((prev) => ({
          ...prev,
          status: 'En Route',
          driver: {
            name: driverName,
            phone: driverPhone,
            rating: amb.rating || 4.9,
            vehicle_number: vehicleNumber,
            type: amb.type || 'Advanced',
          },
        }));

        setLiveStreamStatus({
          active: true,
          source: `Unit ${vehicleNumber} Live GPS`,
          speed: 38,
          lastUpdated: new Date().toLocaleTimeString(),
        });

        let routePoints = null;
        if (patientPos) {
          routePoints = await fetchRoadRoute(newPos, patientPos);
        }

        // Sync acceptance & location to Firebase RTDB + localStorage so Driver tab also knows
        try {
          const reqKey = id || 'active_trip';
          await acceptAmbulanceRequest(reqKey, {
            uid: amb.id || 'driver_nearest',
            name: driverName,
            phone: driverPhone,
            vehicleNumber,
            rating: amb.rating || 4.9,
            lat: ambLat,
            lng: ambLng,
          });
          await updateRequestStatus(reqKey, 'En Route');
          await updateDriverLiveLocation(reqKey, {
            lat: ambLat,
            lng: ambLng,
            speed: 38,
            heading: 0,
            status: 'En Route',
            driverName,
            vehicleNumber,
          });
        } catch { }

        // Trigger live SMS & Push Alert confirming ambulance dispatch
        dispatchAlert({
          channel: 'both',
          type: 'enroute',
          title: `🚑 Unit ${vehicleNumber} Dispatched!`,
          message: `Driver ${driverName} (${amb.type || 'ALS'}) is en route (${amb.distance || 0.8} km away). Phone: ${driverPhone}.`,
          recipientPhone: '+880 1700-000000',
          bookingId: id || 'active_trip',
          link: `/tracking/${id || 'active_trip'}`,
          syncBackend: true,
        });

        speakMilestone(`Ambulance ${vehicleNumber} with driver ${driverName} has been dispatched and is en route.`);

        // Smoothly start live road movement right away so the user sees the ambulance & driver moving live!
        if (autoStartDrive && patientPos && routePoints && routePoints.length > 1) {
          runSmoothDrive(routePoints, patientPos, 'pickup', { driverName, vehicleNumber });
        }
      } finally {
        setDispatchingUnit(false);
      }
    },
    [id, patientPos, fetchRoadRoute, runSmoothDrive, speakMilestone]
  );

  // Smooth Auto-Dispatch when a fresh user request opens on /tracking/[id]
  // Shows live radar for ~2s, then automatically dispatches closest matching ambulance & starts live GPS drive!
  useEffect(() => {
    if (
      loading ||
      !isPendingAcceptance ||
      !autoDispatchEnabled ||
      hasAutoDispatchedRef.current ||
      !patientPos ||
      nearbyAmbulances.length === 0
    ) {
      return;
    }

    if (autoDispatchSec <= 0) {
      hasAutoDispatchedRef.current = true;
      const requestedType = String(booking?.ambulanceType || '').toLowerCase();
      const matchedUnit =
        nearbyAmbulances.find((a) => String(a.type || '').toLowerCase() === requestedType) ||
        nearbyAmbulances[0];
      handleSelectAmbulance(matchedUnit, { autoStartDrive: true });
      return;
    }

    const timer = setTimeout(() => {
      setAutoDispatchSec((s) => Math.max(0, s - 1));
    }, 1000);

    return () => clearTimeout(timer);
  }, [
    loading,
    isPendingAcceptance,
    autoDispatchEnabled,
    autoDispatchSec,
    patientPos,
    nearbyAmbulances,
    booking?.ambulanceType,
    handleSelectAmbulance,
  ]);

  // ── 5. Smooth 60FPS Road-Following Live Movement Engine ──
  const startLiveMovement = async () => {
    // If still pending, auto-dispatch the closest nearby ambulance first!
    if (isPendingAcceptance || !driverPos) {
      const closest = nearbyAmbulances[0];
      if (!closest) return;
      await handleSelectAmbulance(closest, { autoStartDrive: true });
      return;
    }

    let startPt = driverPos;
    const targetPt =
      tripPhase === 'pickup'
        ? patientPos
        : { lat: selectedHospital.lat, lng: selectedHospital.lng };
    if (!startPt || !targetPt) return;

    const dist = calcDistKm(startPt.lat, startPt.lng, targetPt.lat, targetPt.lng);
    if (tripPhase === 'pickup' && dist != null && dist < 0.08 && patientPos) {
      const unit = selectedAmbulanceUnit || nearbyAmbulances[0];
      startPt = unit ? { lat: unit.lat, lng: unit.lng } : { lat: patientPos.lat + 0.0045, lng: patientPos.lng + 0.0052 };
      setDriverPos(startPt);
    }

    const points = await fetchRoadRoute(startPt, targetPt);
    if (!points || points.length < 2) return;

    const reqKey = id || 'active_trip';
    const activeStatus = tripPhase === 'pickup' ? 'En Route' : 'Heading to Hospital';
    setBooking((prev) => ({ ...prev, status: activeStatus }));
    updateRequestStatus(reqKey, activeStatus);

    runSmoothDrive(points, targetPt, tripPhase);
  };

  const pauseLiveMovement = () => {
    setIsSimulating(false);
    if (simIntervalRef.current) clearInterval(simIntervalRef.current);
  };

  const resetLiveMovement = () => {
    pauseLiveMovement();
    lastRouteTargetRef.current = '';
    const reqKey = id || 'active_trip';

    if (tripPhase === 'pickup' && patientPos) {
      const unit = selectedAmbulanceUnit || nearbyAmbulances[0];
      const freshDriver = unit ? { lat: unit.lat, lng: unit.lng } : { lat: patientPos.lat + 0.0045, lng: patientPos.lng + 0.0052 };
      setDriverPos(freshDriver);
      setBooking((prev) => ({ ...prev, status: 'En Route' }));
      fetchRoadRoute(freshDriver, patientPos);
      updateRequestStatus(reqKey, 'En Route');
      updateDriverLiveLocation(reqKey, {
        lat: freshDriver.lat,
        lng: freshDriver.lng,
        speed: 38,
        heading: 0,
        status: 'En Route',
      });
    } else if (patientPos && selectedHospital) {
      setDriverPos(patientPos);
      setBooking((prev) => ({ ...prev, status: 'Heading to Hospital' }));
      fetchRoadRoute(patientPos, { lat: selectedHospital.lat, lng: selectedHospital.lng });
      updateRequestStatus(reqKey, 'Heading to Hospital');
      updateDriverLiveLocation(reqKey, {
        lat: patientPos.lat,
        lng: patientPos.lng,
        speed: 40,
        heading: 0,
        status: 'Heading to Hospital',
      });
    }
  };

  // Switch to Phase 2: Patient Boarded -> Heading to Nearest / Selected Hospital ER (with smooth auto-drive)
  const proceedToHospital = async (hospital = selectedHospital) => {
    pauseLiveMovement();
    hasAutoDispatchedRef.current = true;
    hasExplicitHospitalRef.current = true;
    setTripPhase('hospital');
    setSelectedHospital(hospital);
    const activeDriver = booking?.driver || {
      name: nearbyAmbulances[0]?.driver?.name || 'Tanvir Ahmed',
      phone: nearbyAmbulances[0]?.driver?.phone || '01942809157',
      rating: 4.9,
      vehicle_number: nearbyAmbulances[0]?.vehicleNumber || 'DHA-4421',
      type: nearbyAmbulances[0]?.type || 'Advanced',
    };
    setBooking((prev) => ({
      ...prev,
      status: 'Heading to Hospital',
      destination: hospital.name,
      driver: prev?.driver || activeDriver,
    }));

    const startPt = patientPos || driverPos || { lat: 23.8103, lng: 90.4125 };
    setDriverPos(startPt);
    lastRouteTargetRef.current = `h_manual_${hospital.id}`;
    const routePoints = await fetchRoadRoute(startPt, { lat: hospital.lat, lng: hospital.lng });

    const reqKey = id || 'active_trip';
    updateDestinationHospital(reqKey, hospital);
    updateRequestStatus(reqKey, 'Heading to Hospital');
    updateDriverLiveLocation(reqKey, {
      lat: startPt.lat,
      lng: startPt.lng,
      speed: 40,
      heading: 0,
      status: 'Heading to Hospital',
      driverName: activeDriver.name,
      vehicleNumber: activeDriver.vehicle_number || 'DHA-4421',
    });
    updateAmbulanceLocation(reqKey, {
      lat: startPt.lat,
      lng: startPt.lng,
      speed: 40,
      heading: 0,
      status: 'Heading to Hospital',
      source: `Heading to ${hospital.name}`,
    });

    speakMilestone(`Patient onboard. Heading to ${hospital.shortName || hospital.name} Emergency Room.`);
    if (routePoints && routePoints.length > 1) {
      runSmoothDrive(routePoints, { lat: hospital.lat, lng: hospital.lng }, 'hospital', {
        driverName: activeDriver.name,
        vehicleNumber: activeDriver.vehicle_number || 'DHA-4421',
      });
    }
  };

  const returnToPickupPhase = () => {
    pauseLiveMovement();
    setTripPhase('pickup');
    lastRouteTargetRef.current = '';
    setBooking((prev) => ({ ...prev, status: 'En Route' }));
    if (patientPos) {
      const unit = selectedAmbulanceUnit || nearbyAmbulances[0];
      const startDriver = unit ? { lat: unit.lat, lng: unit.lng } : { lat: patientPos.lat + 0.0045, lng: patientPos.lng + 0.0052 };
      setDriverPos(startDriver);
      fetchRoadRoute(startDriver, patientPos);
    }
  };

  useEffect(() => {
    return () => {
      if (simIntervalRef.current) clearInterval(simIntervalRef.current);
    };
  }, []);

  // Mathematically consistent live Distance & ETA
  const displayTarget = tripPhase === 'pickup' ? patientPos : selectedHospital;
  const directDist = driverPos && displayTarget ? calcDistKm(driverPos.lat, driverPos.lng, displayTarget.lat, displayTarget.lng) : null;
  const hasArrivedPickup = tripPhase === 'pickup' && (normalizedStatus === 'Arrived' || (roadStats.distanceKm === '0.0' && !isSimulating && !isPendingAcceptance));
  const hasArrivedHospital = tripPhase === 'hospital' && (normalizedStatus === 'Completed' || (roadStats.distanceKm === '0.0' && !isSimulating));

  const displayDistance = isPendingAcceptance
    ? `${nearbyAmbulances[0]?.distance ?? 0.6} km nearest`
    : hasArrivedPickup
      ? 'Arrived at Pickup'
      : hasArrivedHospital
        ? 'Arrived at Hospital ER'
        : roadStats.distanceKm
          ? `${roadStats.distanceKm} km away`
          : directDist != null
            ? `${directDist.toFixed(1)} km away`
            : 'Calculating...';

  const displayETA = isPendingAcceptance
    ? `~${nearbyAmbulances[0]?.estimatedTime ?? 2} min`
    : hasArrivedPickup || hasArrivedHospital
      ? 'Now'
      : roadStats.durationMin != null
        ? `~${roadStats.durationMin} min`
        : directDist != null
          ? `~${Math.max(1, Math.round((directDist / 35) * 60))} min`
          : '~3 min';

  const handleCancel = async () => {
    if (!confirm('Cancel this ambulance request?')) return;
    setCancelling(true);
    try {
      await completeOrCancelTrip(id, 'cancelled');
      await bookingAPI.cancel(id);
    } catch {
      // Proceed to home even if remote cancel failed locally
    } finally {
      setCancelling(false);
      router.push('/home');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-slate-200 border-t-rose-600 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-sm text-slate-600 font-semibold">Connecting to Live Ambulance GPS & Nearby Fleet…</p>
        </div>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50 px-4">
        <div className="max-w-md w-full bg-white rounded-2xl p-6 border border-rose-100 shadow-xl text-center space-y-4">
          <div className="w-16 h-16 bg-rose-50 text-rose-600 rounded-full flex items-center justify-center mx-auto">
            <AlertCircle size={32} />
          </div>
          <h2 className="text-xl font-bold text-slate-900">Unauthorized Booking Access</h2>
          <p className="text-sm text-slate-600">{authError}</p>
          <div className="pt-2 flex flex-col sm:flex-row gap-3">
            <Link href="/home" className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold">
              Back to Home
            </Link>
            <Link href="/request" className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold shadow-md">
              Request Ambulance
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const currentStep = Math.max(0, STATUS_STEPS.indexOf(normalizedStatus));

  // Show 6 closest available ambulances & 6 closest emergency hospitals around patient's exact location
  const mapNearbyAmbulances = showNearbyUnitsOnMap ? nearbyAmbulances.slice(0, 6) : [];
  const mapNearbyHospitals = showNearbyHospitalsOnMap ? nearbyHospitals.slice(0, 6) : [];

  // Dynamic Traveled vs Remaining Road Corridor + Live Progress %
  const totalRoutePts = roadRoute?.length || 0;
  const clampedProgressIdx = totalRoutePts > 1 ? Math.min(routeProgressIdx, totalRoutePts - 1) : 0;
  const completedRoute =
    !isPendingAcceptance && totalRoutePts > 1 && clampedProgressIdx > 0
      ? roadRoute.slice(0, clampedProgressIdx + 1)
      : null;
  const remainingRoute =
    !isPendingAcceptance && totalRoutePts > 1
      ? roadRoute.slice(clampedProgressIdx)
      : isPendingAcceptance
        ? null
        : roadRoute;
  const routeProgressPct = isPendingAcceptance
    ? 0
    : hasArrivedPickup || hasArrivedHospital
      ? 100
      : totalRoutePts > 1
        ? Math.min(99, Math.round((clampedProgressIdx / (totalRoutePts - 1)) * 100))
        : 0;

  // Dynamic current turn-by-turn navigation cue synced to journey progress
  const currentTurnInstruction = (() => {
    if (isPendingAcceptance) return null;
    if (hasArrivedPickup) return 'Ambulance arrived at pickup spot — ready to board patient';
    if (hasArrivedHospital) return `Arrived at ${selectedHospital.shortName} Emergency Department`;
    if (roadSteps.length === 0) return null;
    const stepIdx = Math.min(
      roadSteps.length - 1,
      Math.floor((routeProgressPct / 100) * roadSteps.length)
    );
    return roadSteps[stepIdx];
  })();

  const etaMinutesNumeric =
    roadStats.durationMin != null
      ? roadStats.durationMin
      : directDist != null
        ? Math.max(1, Math.round((directDist / 35) * 60))
        : null;
  const estimatedClockTime =
    !isPendingAcceptance && !hasArrivedPickup && !hasArrivedHospital
      ? formatArrivalClock(etaMinutesNumeric)
      : null;

  const emergencyKey = String(booking?.emergencyType || 'general').toLowerCase();
  const emergencyGuidance = PRE_ARRIVAL_TIPS[emergencyKey] || PRE_ARRIVAL_TIPS.general;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* ── Top Sticky Command Header ── */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 shadow-xs">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <Link href="/home" className="text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 transition-colors shrink-0">
            ← Home
          </Link>

          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping shrink-0" />
            <h1 className="font-black text-sm sm:text-base text-slate-900 dark:text-white truncate">
              Live Emergency Tracking
            </h1>
            <span
              className="hidden md:inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70 shrink-0"
              title={liveStreamStatus.source}
            >
              <Wifi size={10} />
              <span>{socketConnected ? 'RTDB + Socket Live' : 'Live GPS Sync'}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Voice Milestone Alerts Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !voiceAlertsEnabled;
                setVoiceAlertsEnabled(next);
                if (next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                  try {
                    window.speechSynthesis.cancel();
                    window.speechSynthesis.speak(new SpeechSynthesisUtterance('Live voice tracking alerts enabled.'));
                  } catch {}
                }
              }}
              className={`p-1.5 sm:px-2.5 sm:py-1 rounded-full text-[11px] font-bold border flex items-center gap-1 transition-all cursor-pointer ${
                voiceAlertsEnabled
                  ? 'bg-indigo-600 text-white border-indigo-500 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
              title={voiceAlertsEnabled ? 'Mute Voice Tracking Alerts' : 'Enable Voice Tracking Alerts'}
            >
              {voiceAlertsEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
              <span className="hidden sm:inline">{voiceAlertsEnabled ? 'Voice On' : 'Voice'}</span>
            </button>

            {/* Share Live Tracking Link for Family */}
            <button
              type="button"
              onClick={handleShareTrackingLink}
              className={`p-1.5 sm:px-2.5 sm:py-1 rounded-full text-[11px] font-bold border flex items-center gap-1 transition-all cursor-pointer ${
                copiedLink
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Share live tracking link with family"
            >
              {copiedLink ? <Check size={13} /> : <Share2 size={13} />}
              <span className="hidden sm:inline">{copiedLink ? 'Link Copied!' : 'Share Live'}</span>
            </button>

            <span
              className={`text-[11px] font-extrabold px-3 py-1 rounded-full border ${isPendingAcceptance
                  ? 'bg-amber-50 text-amber-700 border-amber-300 animate-pulse'
                  : normalizedStatus === 'Completed'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : tripPhase === 'hospital'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
            >
              {normalizedStatus}
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto w-full px-4 py-4 space-y-4">
        {/* ── 1. LIVE STATUS & DISPATCH ACTION BANNER (Top Priority) ── */}
        {isPendingAcceptance ? (
          <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-rose-600 text-white rounded-2xl p-4 shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0">
                <Radio size={22} className="animate-pulse" />
              </div>
              <div>
                <p className="text-sm font-black tracking-tight flex items-center gap-2">
                  <span>
                    {autoDispatchEnabled
                      ? `Matching Nearest Available Ambulance (${autoDispatchSec}s)...`
                      : 'Alerting Nearby Ambulances in Your Area...'}
                  </span>
                </p>
                <p className="text-xs text-white/90 mt-0.5">
                  {nearbyAmbulances.length} available ambulances &amp; {nearbyHospitals.length} emergency hospitals detected nearby. Nearest unit: {nearbyAmbulances[0]?.vehicleNumber} ({nearbyAmbulances[0]?.distance} km away • ~{nearbyAmbulances[0]?.estimatedTime} min).
                </p>
              </div>
            </div>

            <div className="flex items-center flex-wrap gap-2 shrink-0">
              <button
                type="button"
                disabled={dispatchingUnit}
                onClick={() => handleSelectAmbulance(nearbyAmbulances[0], { autoStartDrive: true })}
                className="px-4 py-2 rounded-xl text-xs font-extrabold bg-white text-rose-700 hover:bg-rose-50 shadow-md flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
              >
                <Zap size={14} className="fill-rose-600" />
                <span>{dispatchingUnit ? 'Dispatching...' : `Dispatch Nearest (${nearbyAmbulances[0]?.vehicleNumber})`}</span>
              </button>
              {autoDispatchEnabled && (
                <button
                  type="button"
                  onClick={() => setAutoDispatchEnabled(false)}
                  className="px-3 py-2 rounded-xl text-xs font-bold bg-white/15 hover:bg-white/25 text-white border border-white/25 transition-all cursor-pointer"
                  title="Pause auto-dispatch to accept manually from Driver Console"
                >
                  Wait for Manual Driver
                </button>
              )}
              <Link
                href="/dashboard"
                target="_blank"
                className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-900/30 hover:bg-slate-900/50 text-white border border-white/25 transition-all"
                title="Open Driver Console in new tab to accept as Driver"
              >
                Driver View ↗
              </Link>
            </div>
          </div>
        ) : (
          <div
            className={`text-white rounded-2xl p-4 shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-3 ${tripPhase === 'hospital'
                ? 'bg-gradient-to-r from-emerald-600 via-teal-600 to-blue-700'
                : 'bg-gradient-to-r from-rose-600 via-red-600 to-indigo-700'
              }`}
          >
            <div className="flex items-center gap-3">
              <span className="relative flex h-3.5 w-3.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-300"></span>
              </span>
              <div>
                <p className="text-sm font-black leading-tight">
                  {hasArrivedPickup
                    ? '✅ Ambulance Arrived at Patient Pickup!'
                    : hasArrivedHospital
                      ? `🏥 Patient Safely Delivered to ${selectedHospital.shortName} ER!`
                      : isSimulating
                        ? tripPhase === 'pickup'
                          ? `🚑 ${booking?.driver?.vehicle_number || 'DHA-4421'} Driving to Your Location`
                          : `🚑 Heading to ${selectedHospital.shortName} Emergency Room`
                        : tripPhase === 'pickup'
                          ? `🚑 Driver Accepted (${booking?.driver?.vehicle_number || 'DHA-4421'}) — En Route to Pickup`
                          : `🏥 Phase 2: Transporting Patient to ${selectedHospital.shortName} ER`}
                </p>
                <p className="text-xs text-white/85 mt-0.5">
                  {hasArrivedPickup
                    ? `Ready to depart for ${selectedHospital.name} (${selectedHospital.distance ?? 1.2} km away).`
                    : hasArrivedHospital
                      ? 'Emergency handover complete. Thank you for using AmbulanceFinder.'
                      : `${displayDistance} • ETA ${displayETA}${estimatedClockTime ? ` (Arrives ~${estimatedClockTime})` : ''} • ${liveStreamStatus.source}`}
                </p>
              </div>
            </div>

            <div className="flex items-center flex-wrap gap-2 shrink-0">
              {/* Live Drive Speed Selector (1x / 2x / 3x) */}
              {!hasArrivedPickup && !hasArrivedHospital && (
                <div className="flex items-center bg-slate-950/25 rounded-xl p-0.5 border border-white/20 text-[11px] font-extrabold">
                  {[1, 2, 3].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setSimSpeed(spd)}
                      className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                        simSpeed === spd ? 'bg-white text-slate-900 shadow-xs' : 'text-white/80 hover:text-white'
                      }`}
                      title={`Live drive playback speed ${spd}x`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              )}
              {hasArrivedPickup ? (
                <button
                  type="button"
                  onClick={() => proceedToHospital(selectedHospital)}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold bg-emerald-400 text-slate-950 hover:bg-emerald-300 shadow-md flex items-center gap-1.5 transition-all active:scale-95 animate-pulse cursor-pointer"
                >
                  <span>🏥 Board Patient ➔ Head to Hospital ER</span>
                </button>
              ) : hasArrivedHospital ? (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPaymentModal(true)}
                    className={`px-4 py-2 rounded-xl text-xs font-extrabold shadow-md flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${
                      tripPaymentReceipt
                        ? 'bg-emerald-300 text-emerald-950 hover:bg-emerald-200'
                        : 'bg-amber-300 text-slate-950 hover:bg-amber-200 animate-pulse'
                    }`}
                  >
                    <CreditCard size={14} />
                    <span>{tripPaymentReceipt ? '✓ Paid • View Receipt' : '💳 Pay Trip Online'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={returnToPickupPhase}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-white text-emerald-800 hover:bg-emerald-50 shadow-md flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                  >
                    <RotateCcw size={14} />
                    <span>Restart Live Demo</span>
                  </button>
                </>
              ) : !isSimulating ? (
                <button
                  type="button"
                  onClick={startLiveMovement}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold bg-white shadow-md flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${tripPhase === 'hospital' ? 'text-emerald-700 hover:bg-emerald-50' : 'text-rose-700 hover:bg-rose-50'
                    }`}
                >
                  <Play size={14} className={tripPhase === 'hospital' ? 'fill-emerald-700' : 'fill-rose-700'} />
                  <span>{tripPhase === 'pickup' ? 'Watch Live Drive to Pickup' : 'Drive to Hospital ER'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={pauseLiveMovement}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold bg-amber-400 text-slate-950 hover:bg-amber-300 shadow-md flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                >
                  <Pause size={14} className="fill-slate-950" />
                  <span>Pause Drive</span>
                </button>
              )}

              {tripPhase === 'pickup' && !hasArrivedPickup && (
                <button
                  type="button"
                  onClick={() => proceedToHospital(selectedHospital)}
                  className="px-3 py-2 rounded-xl text-xs font-bold bg-white/15 hover:bg-white/25 text-white border border-white/25 transition-all cursor-pointer"
                >
                  Hospital Route ➔
                </button>
              )}

              <button
                type="button"
                onClick={resetLiveMovement}
                className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white transition-all cursor-pointer"
                title="Reset Ambulance Position"
              >
                <RotateCcw size={15} />
              </button>
            </div>
          </div>
        )}

        {/* ── POST-TRIP ONLINE PAYMENT CARD (Appears ONLY After Trip Completed at Hospital ER) ── */}
        {hasArrivedHospital && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border-2 border-emerald-300 dark:border-emerald-800 p-4 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 text-2xl ${tripPaymentReceipt ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                {tripPaymentReceipt ? '✅' : '💳'}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
                    {tripPaymentReceipt ? 'Trip Fare Paid Successfully' : 'Complete Post-Trip Online Payment'}
                  </h2>
                  <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${tripPaymentReceipt ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                    {tripPaymentReceipt
                      ? `PAID • ${tripPaymentReceipt.transactionId}`
                      : `BDT ${(Number(booking?.estimatedFare) || Number(booking?.fare) > 100 ? Number(booking?.estimatedFare || booking?.fare) : getFareBreakdown(booking?.ambulanceType || 'Advanced', booking?.requestMode || 'emergency').totalFare).toLocaleString()} Due`}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {tripPaymentReceipt
                    ? `Paid BDT ${Number(tripPaymentReceipt.amount).toLocaleString()} via ${tripPaymentReceipt.meta?.methodLabel || tripPaymentReceipt.method}. Download your official receipt anytime.`
                    : 'Zero advance collected. Pay securely now via bKash, Nagad, Rocket, Visa/Mastercard, SSLCommerz, or Cash.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {tripPaymentReceipt ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      downloadPaymentReceiptPDF(tripPaymentReceipt, {
                        bookingId: id || booking?.id || 'active_trip',
                        amount: tripPaymentReceipt.amount,
                        patientName: booking?.patientName,
                        ambulanceType: booking?.ambulanceType || 'Advanced',
                        vehicleNumber: booking?.driver?.vehicle_number || 'DHA-4421',
                        driverName: booking?.driver?.name || 'Assigned Driver',
                        pickupAddress,
                        destination: selectedHospital?.name,
                      })
                    }
                    className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Download size={14} />
                    <span>Download PDF Receipt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPaymentModal(true)}
                    className="px-3.5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs transition cursor-pointer"
                  >
                    View Receipt
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(true)}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold text-xs shadow-lg shadow-emerald-600/25 flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <CreditCard size={14} />
                  <span>Pay Online (bKash / Nagad / Card) ➔</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* ── 2. HERO LIVE INTERACTIVE MAP (Front & Center, Close-Up Street Zoom) ── */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-md overflow-hidden">
          {/* Compact Map Toolbar: Phase Switcher + Layer Toggles + Expand Map */}
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={returnToPickupPhase}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${tripPhase === 'pickup'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
              >
                Phase 1: 🚑 Pickup
              </button>
              <button
                type="button"
                onClick={() => proceedToHospital(selectedHospital)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${tripPhase === 'hospital'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
              >
                Phase 2: 🏥 Hospital ER
              </button>
            </div>

            {/* Map Layer Visibility Pills + Fullscreen Expand Toggle */}
            <div className="flex items-center flex-wrap gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setShowNearbyUnitsOnMap((v) => !v)}
                className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 border transition-all cursor-pointer ${showNearbyUnitsOnMap
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                    : 'bg-white dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
                  }`}
              >
                {showNearbyUnitsOnMap ? <Eye size={12} /> : <EyeOff size={12} />}
                <span>Nearby 🚑 ({nearbyAmbulances.slice(0, 6).length})</span>
              </button>

              <button
                type="button"
                onClick={() => setShowNearbyHospitalsOnMap((v) => !v)}
                className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 border transition-all cursor-pointer ${showNearbyHospitalsOnMap
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-white dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
                  }`}
              >
                {showNearbyHospitalsOnMap ? <Eye size={12} /> : <EyeOff size={12} />}
                <span>Nearby 🏥 ({nearbyHospitals.slice(0, 6).length})</span>
              </button>

              <button
                type="button"
                onClick={() => setIsMapExpanded((v) => !v)}
                className="px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 border bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all cursor-pointer"
                title={isMapExpanded ? 'Collapse Map Height' : 'Expand Map View'}
              >
                {isMapExpanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                <span>{isMapExpanded ? 'Compact Map' : 'Expand Map'}</span>
              </button>
            </div>
          </div>

          {/* Live Journey Progress Bar (Real-Time Corridor Completion) */}
          {!isPendingAcceptance && (
            <div className="px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-2 text-[11px]">
              <div className="flex items-center justify-between sm:justify-start gap-2 shrink-0">
                <span className={`font-extrabold ${tripPhase === 'hospital' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                  {tripPhase === 'pickup' ? '🚑 Pickup Progress' : '🏥 ER Transfer Progress'}: {routeProgressPct}%
                </span>
                {estimatedClockTime && (
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    Arrives ~{estimatedClockTime}
                  </span>
                )}
              </div>
              <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    tripPhase === 'hospital'
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                      : 'bg-gradient-to-r from-rose-600 via-orange-500 to-blue-500'
                  }`}
                  style={{ width: `${Math.max(routeProgressPct, 4)}%` }}
                />
              </div>
              {liveStreamStatus.lastUpdated && (
                <span className="text-[10px] font-mono text-slate-400 shrink-0 hidden md:inline">
                  Synced {liveStreamStatus.lastUpdated}
                </span>
              )}
            </div>
          )}

          {/* Interactive Street-Level Live Map */}
          <div className={`${isMapExpanded ? 'h-[76vh] min-h-[540px]' : 'h-[460px] sm:h-[520px]'} w-full relative bg-slate-100 dark:bg-slate-950 transition-all duration-300`}>
            <MapComponent
              pickupLat={patientPos?.lat}
              pickupLng={patientPos?.lng}
              pickupLabel={pickupAddress}
              driverLat={isPendingAcceptance ? null : driverPos?.lat}
              driverLng={isPendingAcceptance ? null : driverPos?.lng}
              driverMeta={{
                vehicleNumber: booking?.driver?.vehicle_number || selectedAmbulanceUnit?.vehicleNumber || 'DHA-4421',
                driverName: booking?.driver?.name || 'Assigned Driver',
                type: booking?.driver?.type || booking?.ambulanceType || 'Advanced',
                speed: liveStreamStatus.speed || 38,
                heading: driverHeading,
              }}
              hospitalLocation={selectedHospital}
              hospitals={mapNearbyHospitals}
              onHospitalClick={proceedToHospital}
              ambulances={mapNearbyAmbulances}
              onAmbulanceClick={handleSelectAmbulance}
              route={remainingRoute}
              completedRoute={completedRoute}
              liveEtaBadge={
                !isPendingAcceptance
                  ? {
                      eta: displayETA,
                      distance: displayDistance,
                      speed: liveStreamStatus.speed || 38,
                    }
                  : null
              }
              nextTurnBanner={currentTurnInstruction}
              phaseKey={`${tripPhase}-${selectedHospital.id}-${booking?.driver?.vehicle_number || 'none'}`}
              height="100%"
            />
          </div>

          {/* ── 3. LIVE TELEMETRY STRIP (Mathematically Synchronized) ── */}
          <div className="p-3.5 bg-white border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="bg-blue-50/70 border border-blue-100 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold text-blue-600 uppercase tracking-wider">📍 Patient Pickup Spot</p>
                <p className="font-bold text-slate-900 truncate mt-0.5">{pickupAddress}</p>
                <p className="font-mono text-[10.5px] text-slate-500 mt-0.5">
                  {patientPos ? `${patientPos.lat.toFixed(4)}, ${patientPos.lng.toFixed(4)}` : 'Detecting...'}
                </p>
              </div>
            </div>

            <div className="bg-rose-50/70 border border-rose-100 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold text-rose-600 uppercase tracking-wider">
                  🚑 {isPendingAcceptance ? 'Waiting for Driver' : `Unit ${booking?.driver?.vehicle_number || 'DHA-4421'}`}
                </p>
                <p className="font-mono font-bold text-slate-900 text-xs mt-0.5">
                  {!isPendingAcceptance && driverPos
                    ? `${driverPos.lat.toFixed(4)}, ${driverPos.lng.toFixed(4)}`
                    : `${nearbyAmbulances.length} Units Standby Nearby`}
                </p>
                <p className="text-[10.5px] text-emerald-700 font-semibold mt-0.5">
                  {isPendingAcceptance ? 'Radar Active • Ready' : `⚡ ${liveStreamStatus.speed || 38} km/h • Live GPS`}
                </p>
              </div>
            </div>

            <div className="bg-emerald-50/70 border border-emerald-100 rounded-xl px-3.5 py-2.5 flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider">
                  {tripPhase === 'pickup' ? '🎯 En Route to Patient' : `🏥 ${selectedHospital.shortName}`}
                </p>
                <p className="font-black text-slate-900 text-sm mt-0.5">
                  {displayDistance}
                </p>
                <p className="text-[10.5px] font-bold text-emerald-700 mt-0.5 flex items-center gap-1">
                  <Clock size={11} />
                  <span>Estimated Arrival: {displayETA}</span>
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ── 4. SIDE-BY-SIDE NEARBY AMBULANCES & NEAREST HOSPITALS SELECTORS ── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Nearby Responding Ambulances */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                  <span>🚑</span>
                  <span>Nearby Ambulances Responding</span>
                </h2>
                <p className="text-[11px] text-slate-500">Tap any unit to immediately assign & route on map</p>
              </div>
              <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                {nearbyAmbulances.slice(0, 6).length} Available
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {nearbyAmbulances.slice(0, 6).map((amb) => {
                const vNum = amb.vehicleNumber;
                const isSelected = !isPendingAcceptance && (booking?.driver?.vehicle_number === vNum || selectedAmbulanceUnit?.vehicleNumber === vNum);
                return (
                  <button
                    key={amb.id}
                    type="button"
                    onClick={() => handleSelectAmbulance(amb, { autoStartDrive: true })}
                    className={`p-3 rounded-xl text-left border-2 transition-all cursor-pointer flex flex-col justify-between ${isSelected
                        ? 'border-rose-500 bg-rose-50/70 ring-2 ring-rose-500/15 shadow-xs'
                        : 'border-slate-200 bg-slate-50/50 hover:border-rose-300 hover:bg-white'
                      }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-extrabold text-xs text-slate-900 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                        <span>🚑 {vNum}</span>
                      </span>
                      <span className="text-[10px] font-extrabold text-rose-700 bg-rose-100 px-2 py-0.5 rounded-full">
                        {amb.distance} km • ~{amb.estimatedTime || 3}m
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 font-medium truncate mt-1">
                      {typeof amb.driver === 'object' ? amb.driver?.name : amb.driver} • ⭐ {amb.rating}
                    </p>
                    <div className="mt-2 pt-1.5 border-t border-slate-200/70 flex items-center justify-between text-[10.5px]">
                      <span className="font-semibold text-slate-500">{amb.type} • Available</span>
                      {isSelected ? (
                        <span className="font-extrabold text-rose-600 flex items-center gap-0.5">
                          <CheckCircle2 size={11} /> Live Tracking
                        </span>
                      ) : (
                        <span className="font-bold text-blue-600">Track Live ➔</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Nearest Emergency Hospitals */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Hospital size={16} className="text-emerald-600" />
                  <span>Nearest Emergency Hospitals</span>
                </h2>
                <p className="text-[11px] text-slate-500">Tap any ER to zoom & route patient directly there</p>
              </div>
              <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Sorted by Distance
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {nearbyHospitals.slice(0, 6).map((h) => {
                const isSelected = selectedHospital?.id === h.id;
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => proceedToHospital(h)}
                    className={`p-3 rounded-xl text-left border-2 transition-all cursor-pointer flex flex-col justify-between ${isSelected
                        ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/15 shadow-xs'
                        : 'border-slate-200 bg-slate-50/50 hover:border-emerald-300 hover:bg-white'
                      }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-extrabold text-xs text-slate-900 truncate">{h.shortName}</span>
                      {h.distance != null && (
                        <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full shrink-0">
                          {h.distance} km
                        </span>
                      )}
                    </div>
                    <p className="text-[10.5px] text-slate-500 truncate mt-1">{h.area}</p>
                    <div className="mt-2 pt-1.5 border-t border-slate-200/70 flex items-center justify-between text-[10px]">
                      <span className="text-slate-400 font-mono">📞 {h.hotline || '999'}</span>
                      {isSelected ? (
                        <span className="font-extrabold text-emerald-700">✓ Active ER</span>
                      ) : (
                        <span className="font-bold text-emerald-600">Route Here ➔</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── 5. BOTTOM STATUS TIMELINE & DRIVER/ER COORDINATION ── */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 6-Step Live Status Timeline */}
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs">
            <h3 className="font-extrabold text-sm mb-4 text-slate-900 flex items-center gap-1.5">
              <span>📋</span>
              <span>Live Dispatch Status Timeline</span>
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {STATUS_STEPS.map((step, i) => {
                const done = i < currentStep;
                const active = i === currentStep;
                return (
                  <div
                    key={step}
                    className={`p-2.5 rounded-xl border flex items-center gap-2.5 transition-all ${active
                        ? 'bg-rose-50 border-rose-300 ring-2 ring-rose-100'
                        : done
                          ? 'bg-emerald-50/50 border-emerald-200'
                          : 'bg-slate-50 border-slate-100'
                      }`}
                  >
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-extrabold shrink-0 ${done ? 'bg-emerald-500 text-white' : active ? 'bg-rose-600 text-white' : 'bg-slate-200 text-slate-400'
                        }`}
                    >
                      {done ? '✓' : i + 1}
                    </div>
                    <span className={`text-xs leading-tight ${active ? 'font-extrabold text-rose-700' : done ? 'font-bold text-slate-800' : 'text-slate-400'}`}>
                      {step}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Driver & Hospital ER Quick Coordination */}
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center text-2xl shrink-0 border border-rose-100">
                  🚑
                </div>
                <div>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Assigned Ambulance & Pilot</p>
                  <p className="font-extrabold text-slate-900 text-base">
                    {booking?.driver?.name || 'Waiting for Driver Acceptance...'}
                  </p>
                  <p className="text-xs text-slate-500 font-mono">
                    {booking?.driver?.vehicle_number || 'Nearest Unit Standby'} • ⭐ {booking?.driver?.rating || 4.9}
                  </p>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="text-[10px] font-bold text-emerald-700 uppercase">Active Destination ER</p>
                <p className="font-extrabold text-emerald-950 truncate">{selectedHospital.name}</p>
              </div>
              <span className="text-xs font-extrabold text-emerald-700 bg-white px-2.5 py-1 rounded-lg border border-emerald-200 shrink-0">
                {selectedHospital.distance != null ? `${selectedHospital.distance} km` : 'Nearest'}
              </span>
            </div>

            <div className="flex gap-2">
              <a
                href={`tel:${(booking?.driver?.phone || '01942809157').replace(/[^0-9+]/g, '')}`}
                className="flex-1 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <Phone size={13} />
                <span>Call Driver</span>
              </a>
              <a
                href={`tel:${(selectedHospital.hotline || '999').replace(/[^0-9+]/g, '')}`}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <Phone size={13} />
                <span>Call Hospital ER</span>
              </a>
            </div>
          </div>
        </div>

        {/* ── 6. CONTEXTUAL PRE-ARRIVAL EMERGENCY GUIDANCE CARD ── */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-rose-200/80 dark:border-rose-900/50 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <span className="w-7 h-7 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center border border-rose-200/70 dark:border-rose-800/60">
                <HeartPulse size={15} />
              </span>
              <span>While You Wait — {emergencyGuidance.label}</span>
            </h3>
            <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
              {booking?.emergencyType || 'Emergency'} Guidance
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {emergencyGuidance.tips.map((tip, idx) => (
              <div
                key={idx}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed"
              >
                <span className="w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5">
                  {idx + 1}
                </span>
                <span>{tip}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Cancel Request Button */}
        {['Pending', 'Accepted', 'En Route'].includes(normalizedStatus) && (
          <div className="flex justify-center pt-1 pb-6">
            <button
              onClick={handleCancel}
              disabled={cancelling}
              className="text-xs font-bold text-rose-600 hover:text-rose-700 border border-rose-300 hover:bg-rose-50 py-2 px-6 rounded-xl transition-all disabled:opacity-50 cursor-pointer"
            >
              {cancelling ? 'Cancelling…' : '✕ Cancel Ambulance Request'}
            </button>
          </div>
        )}
      </main>

      {/* Post-Trip Online Payment Modal (Strictly Post-Completion) */}
      <PostTripPaymentModal
        isOpen={showPaymentModal}
        onClose={() => setShowPaymentModal(false)}
        bookingId={id || booking?.id || 'active_trip'}
        ambulanceType={booking?.ambulanceType || booking?.driver?.type || 'Advanced'}
        requestMode={booking?.requestMode || 'emergency'}
        fare={
          Number(booking?.estimatedFare) > 0
            ? Number(booking.estimatedFare)
            : Number(booking?.fare) > 100
              ? Number(booking.fare)
              : null
        }
        patientName={booking?.patientName || 'Emergency Patient'}
        driverName={booking?.driver?.name || 'Assigned Driver'}
        vehicleNumber={booking?.driver?.vehicle_number || 'DHA-4421'}
        pickupAddress={pickupAddress}
        destination={selectedHospital?.name || booking?.destination || 'Emergency Hospital ER'}
        existingPayment={tripPaymentReceipt}
        onPaymentSuccess={(receipt) => setTripPaymentReceipt(receipt)}
      />
    </div>
  );
}

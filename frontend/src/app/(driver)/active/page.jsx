'use client';
// src/app/(driver)/active/page.jsx — Driver Active Navigation Console & Realtime GPS Dispatch Cockpit
// Features: Responsive Floating Cockpit (Desktop) & Sleek Bottom Sheet (Mobile), 60FPS Road-Following Simulation, OSRM Live Road Route & Distance/ETA Telemetry

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  Phone,
  MapPin,
  ChevronLeft,
  ChevronUp,
  ChevronDown,
  Play,
  Pause,
  RefreshCw,
  Send,
  CheckCircle2,
  Navigation,
  Maximize2,
  Minimize2,
  Gauge,
  Activity,
  Clock,
  Compass,
  Crosshair,
} from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Badge from '@/components/ui/Badge';
import { driverAPI } from '@/lib/api';
import { useGeolocation } from '@/hooks/useGeolocation';
import { emitDriverLocation } from '@/lib/socket';
import {
  updateAmbulanceLocation,
  testFirebaseConnection,
  subscribeToDestinationHospital,
  subscribeToRequest,
  subscribeToUserLiveLocation,
  updateDriverLiveLocation,
  updateRequestStatus,
  updateDestinationHospital,
  completeOrCancelTrip,
} from '@/lib/firebaseTracking';
import { getNearbyHospitals, fetchRealNearbyHospitals } from '@/lib/hospitalData';
import { dispatchAlert } from '@/lib/notifications';

const MapView = dynamic(() => import('@/components/map/MapView'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full bg-slate-900/5 flex flex-col items-center justify-center gap-3">
      <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Loading GPS Navigation Map...</p>
    </div>
  ),
});

const TRIP_STATUSES = ['Accepted', 'En Route', 'Arrived', 'Heading to Hospital', 'Completed'];

const ACTIVE_TRIP = {
  _id: 'active_trip',
  status: 'Accepted',
  patientName: 'Jane Smith',
  emergencyType: 'Cardiac',
  ambulanceType: 'Advanced Life Support',
  vehicleNumber: 'DHA-AMB-4421',
  pickupLocation: 'House 12, Dhanmondi, Dhaka',
  destination: 'Kurmitola General Hospital',
  destinationHospital: {
    name: 'Kurmitola General Hospital',
    lat: 23.8188,
    lng: 90.4074,
    hotline: '01769-010200',
  },
  userPhone: '+880 1700-111111',
  userLocation: { lat: 23.8103, lng: 90.4125 },
};

export default function DriverActivePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tripIdParam = searchParams.get('id') || 'active_trip';

  const { location: geoLoc, loading: geoLoading } = useGeolocation();
  const [trip, setTrip] = useState({ ...ACTIVE_TRIP, _id: tripIdParam });
  const [updating, setUpdating] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [userLiveSyncedAt, setUserLiveSyncedAt] = useState(null);
  const [roadRoute, setRoadRoute] = useState(null);
  const [routeInfo, setRouteInfo] = useState({ distanceKm: '1.8', durationMin: 4 });
  const [driverNearbyHospitals, setDriverNearbyHospitals] = useState([]);
  const lastRouteKeyRef = useRef('');

  // Driver current coordinates
  const [activeLoc, setActiveLoc] = useState({
    lat: 23.8282,
    lng: 90.4163,
    speed: 0,
    heading: 0,
    source: 'Khilkhet, Dhaka',
  });

  const [isSimulating, setIsSimulating] = useState(false);
  const [pinMode, setPinMode] = useState(false);
  const [hasRealGPS, setHasRealGPS] = useState(true);
  const [gpsError, setGpsError] = useState(null);

  // Haversine distance in km — prevents wildly wrong desktop IP GPS (e.g. 400km away in India)
  const getDistanceKm = useCallback((lat1, lng1, lat2, lng2) => {
    if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return 0;
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }, []);

  const isCoordinateValidForTrip = useCallback(
    (lat, lng, maxKm = 25) => {
      if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) return false;
      const refLat = trip.userLocation?.lat ?? 23.8103;
      const refLng = trip.userLocation?.lng ?? 90.4125;
      const dist = getDistanceKm(lat, lng, refLat, refLng);
      return dist <= maxKm;
    },
    [trip.userLocation?.lat, trip.userLocation?.lng, getDistanceKm]
  );

  // Auto-heal if activeLoc ever drifts > 25 km away from active trip (e.g. stale localStorage or bad IP GPS)
  useEffect(() => {
    if (!trip.userLocation?.lat || !trip.userLocation?.lng || !activeLoc?.lat || !activeLoc?.lng) return;
    const dist = getDistanceKm(activeLoc.lat, activeLoc.lng, trip.userLocation.lat, trip.userLocation.lng);
    if (dist > 25) {
      const healedLoc =
        trip.status === 'Heading to Hospital'
          ? { lat: trip.userLocation.lat, lng: trip.userLocation.lng, speed: 38, heading: 0, source: 'Synced to Active Route' }
          : { lat: Number((trip.userLocation.lat + 0.0038).toFixed(6)), lng: Number((trip.userLocation.lng + 0.0044).toFixed(6)), speed: 0, heading: 0, source: 'Nearby Station Dispatch' };
      setActiveLoc(healedLoc);
      try { localStorage.setItem('driver_last_location', JSON.stringify(healedLoc)); } catch {}
    }
  }, [activeLoc?.lat, activeLoc?.lng, trip.userLocation?.lat, trip.userLocation?.lng, trip.status, getDistanceKm]);
  
  // Responsive layout state:
  // On desktop: isCockpitOpen (true: floating panel, false: minimized top pill)
  // On mobile: mobileSheetState ('compact' | 'expanded')
  const [isCockpitOpen, setIsCockpitOpen] = useState(true);
  const [mobileSheetState, setMobileSheetState] = useState('compact'); // 'compact' | 'expanded'
  const touchStartY = useRef(0);

  const [firebaseStatus, setFirebaseStatus] = useState({
    connected: true,
    lastSyncTime: null,
    provider: 'Firebase Realtime DB',
    error: null,
  });

  const autoUploadTimerRef = useRef(null);
  const watchIdRef = useRef(null);
  const routeIndexRef = useRef(0);

  // Auto-clear GPS error when coordinates are active
  useEffect(() => {
    if (hasRealGPS && gpsError) {
      setGpsError(null);
    }
  }, [hasRealGPS, gpsError]);

  // Compute nearby hospitals for quick emergency divert
  const fallbackNearbyHospitals = useMemo(
    () => getNearbyHospitals(trip.userLocation?.lat ?? 23.8103, trip.userLocation?.lng ?? 90.4125, trip.pickupLocation, 12),
    [trip.userLocation?.lat, trip.userLocation?.lng, trip.pickupLocation]
  );
  const allMapHospitals = driverNearbyHospitals.length > 0 ? driverNearbyHospitals : fallbackNearbyHospitals;

  useEffect(() => {
    if (trip.userLocation?.lat && trip.userLocation?.lng) {
      fetchRealNearbyHospitals(trip.userLocation.lat, trip.userLocation.lng, trip.pickupLocation, 5000).then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setDriverNearbyHospitals(list);
        }
      });
    }
  }, [trip.userLocation?.lat, trip.userLocation?.lng, trip.pickupLocation]);

  // Hydrate accepted trip details from localStorage
  useEffect(() => {
    try {
      const rawDriverTrip = localStorage.getItem('driver_active_trip');
      const rawBooking = localStorage.getItem('last_emergency_booking');
      const parsed = rawDriverTrip ? JSON.parse(rawDriverTrip) : (rawBooking ? JSON.parse(rawBooking) : null);
      if (parsed) {
        const uLat = parsed.userLocation?.lat ?? parsed.pickupLat;
        const uLng = parsed.userLocation?.lng ?? parsed.pickupLng;
        const dHosp = parsed.destinationHospital || (parsed.destinationLat && parsed.destinationLng
          ? { name: parsed.destination || 'Destination Hospital', lat: Number(parsed.destinationLat), lng: Number(parsed.destinationLng) }
          : null);
        setTrip((prev) => ({
          ...prev,
          _id: tripIdParam || parsed._id || parsed.id || prev._id,
          status: parsed.status || prev.status,
          patientName: parsed.patientName || prev.patientName,
          emergencyType: parsed.emergencyType || prev.emergencyType,
          ambulanceType: parsed.ambulanceType || prev.ambulanceType,
          pickupLocation: parsed.pickupLocation || parsed.pickupAddress || prev.pickupLocation,
          destination: parsed.destination || prev.destination,
          destinationHospital: dHosp || prev.destinationHospital,
          userPhone: parsed.userPhone || prev.userPhone,
          userLocation: (uLat && uLng) ? { lat: Number(uLat), lng: Number(uLng) } : prev.userLocation,
        }));
        if (parsed.driverStart?.lat && parsed.driverStart?.lng) {
          setActiveLoc({
            lat: Number(parsed.driverStart.lat),
            lng: Number(parsed.driverStart.lng),
            speed: 0,
            heading: 0,
            source: parsed.pickupLocation || 'Khilkhet, Dhaka',
          });
          setHasRealGPS(true);
          setGpsError(null);
        } else if (uLat && uLng) {
          setActiveLoc({
            lat: Number(uLat) - 0.007,
            lng: Number(uLng) + 0.008,
            speed: 0,
            heading: 0,
            source: parsed.pickupLocation || 'Khilkhet, Dhaka',
          });
          setHasRealGPS(true);
          setGpsError(null);
        }
      }
    } catch {}
  }, [tripIdParam]);

  const currentIdx = TRIP_STATUSES.indexOf(trip.status);

  // Test Firebase on mount + continuous GPS watch
  useEffect(() => {
    testFirebaseConnection().then((res) => {
      if (res.ok) {
        setFirebaseStatus((prev) => ({
          ...prev,
          connected: true,
          provider: res.provider || 'Firebase RTDB',
        }));
      }
    });

    // Guard helper: prevents BOTH same-device overlap (<150m) AND inaccurate desktop IP GPS (>25km away, e.g. Aizawl/India)
    const shouldIgnoreAutoGPS = (lat, lng) => {
      try {
        const raw = localStorage.getItem('driver_active_trip');
        const parsed = raw ? JSON.parse(raw) : null;
        const pLat = parsed?.userLocation?.lat ?? trip.userLocation?.lat ?? 23.8103;
        const pLng = parsed?.userLocation?.lng ?? trip.userLocation?.lng ?? 90.4125;
        if (typeof pLat === 'number' && typeof pLng === 'number') {
          const distKm = getDistanceKm(lat, lng, pLat, pLng);
          if (distKm < 0.15 || distKm > 25) return true;
        }
      } catch {}
      return false;
    };

    if (navigator?.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (shouldIgnoreAutoGPS(pos.coords.latitude, pos.coords.longitude)) {
            return;
          }
          const loc = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            speed: pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : 0,
            heading: pos.coords.heading || 0,
            source: 'Device GPS (High Accuracy)',
          };
          setHasRealGPS(true);
          setGpsError(null);
          setActiveLoc(loc);
          broadcastLocation(loc, trip.status, true);
          try { localStorage.setItem('driver_last_location', JSON.stringify(loc)); } catch {}
        },
        () => {},
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );

      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          if (!isSimulating && !shouldIgnoreAutoGPS(pos.coords.latitude, pos.coords.longitude)) {
            const loc = {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              speed: pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : 0,
              heading: pos.coords.heading || 0,
              source: 'Live Device GPS',
            };
            setHasRealGPS(true);
            setGpsError(null);
            setActiveLoc(loc);
            broadcastLocation(loc, trip.status, true);
            try { localStorage.setItem('driver_last_location', JSON.stringify(loc)); } catch {}
          }
        },
        () => {},
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
      );
    }

    return () => {
      if (watchIdRef.current != null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen to patient request, destination & patient GPS from Firebase
  useEffect(() => {
    const unsubRequest = subscribeToRequest(tripIdParam, (reqData) => {
      if (reqData) {
        setTrip((prev) => ({
          ...prev,
          patientName: reqData.patientDetails?.name || reqData.patientName || prev.patientName,
          userPhone: reqData.patientDetails?.phone || reqData.userPhone || prev.userPhone,
          emergencyType: reqData.patientDetails?.emergencyType || reqData.emergencyType || prev.emergencyType,
          pickupLocation: reqData.pickup?.address || reqData.pickupLocation || prev.pickupLocation,
          destination: reqData.destination?.name || prev.destination,
          destinationHospital: reqData.destination || prev.destinationHospital,
          status: reqData.status === 'accepted' ? 'Accepted' : reqData.status || prev.status,
          userLocation: reqData.pickup ? { lat: reqData.pickup.lat, lng: reqData.pickup.lng } : prev.userLocation,
        }));
      }
    });

    const unsubUserLoc = subscribeToUserLiveLocation(tripIdParam, (userLoc) => {
      if (userLoc && typeof userLoc.lat === 'number' && typeof userLoc.lng === 'number') {
        setTrip((prev) => ({
          ...prev,
          userLocation: { lat: userLoc.lat, lng: userLoc.lng },
        }));
        setUserLiveSyncedAt(new Date(userLoc.timestamp || Date.now()).toLocaleTimeString());
      }
    });

    const unsubHospital = subscribeToDestinationHospital(tripIdParam, (hospital) => {
      if (hospital && hospital.name) {
        setTrip((prev) => ({
          ...prev,
          destination: hospital.name,
          destinationHospital: hospital,
        }));
      }
    });

    return () => {
      unsubRequest?.();
      unsubUserLoc?.();
      unsubHospital?.();
    };
  }, [tripIdParam]);

  // Fetch turn-by-turn road route and distance/ETA from OSRM
  useEffect(() => {
    const isHosp = trip.status === 'Heading to Hospital';
    const target = isHosp && trip.destinationHospital
      ? { lat: trip.destinationHospital.lat, lng: trip.destinationHospital.lng }
      : trip.userLocation;

    if (!activeLoc?.lat || !activeLoc?.lng || !target?.lat || !target?.lng) return;

    const key = `${isHosp ? 'h' : 'p'}_${activeLoc.lat.toFixed(3)}_${activeLoc.lng.toFixed(3)}_${target.lat.toFixed(3)}_${target.lng.toFixed(3)}`;
    if (lastRouteKeyRef.current === key) return;
    lastRouteKeyRef.current = key;

    fetch(`https://router.project-osrm.org/route/v1/driving/${activeLoc.lng},${activeLoc.lat};${target.lng},${target.lat}?overview=full&geometries=geojson`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const route = data?.routes?.[0];
        if (route) {
          const coords = route.geometry?.coordinates;
          if (Array.isArray(coords) && coords.length > 1) {
            setRoadRoute(coords.map((c) => [c[1], c[0]]));
          } else {
            setRoadRoute([[activeLoc.lat, activeLoc.lng], [target.lat, target.lng]]);
          }

          if (typeof route.distance === 'number') {
            setRouteInfo({
              distanceKm: (route.distance / 1000).toFixed(1),
              durationMin: Math.max(1, Math.round(route.duration / 60)),
            });
          }
        } else {
          setRoadRoute([[activeLoc.lat, activeLoc.lng], [target.lat, target.lng]]);
        }
      })
      .catch(() => {
        setRoadRoute([[activeLoc.lat, activeLoc.lng], [target.lat, target.lng]]);
      });
  }, [activeLoc?.lat, activeLoc?.lng, trip.userLocation?.lat, trip.userLocation?.lng, trip.destinationHospital?.lat, trip.destinationHospital?.lng, trip.status]);

  // Update activeLoc from useGeolocation hook (skip if identical to patient or > 25km away from trip)
  useEffect(() => {
    if (geoLoc && typeof geoLoc.lat === 'number' && typeof geoLoc.lng === 'number' && !isSimulating) {
      const pLat = trip.userLocation?.lat ?? 23.8103;
      const pLng = trip.userLocation?.lng ?? 90.4125;
      const distKm = getDistanceKm(geoLoc.lat, geoLoc.lng, pLat, pLng);
      if (distKm < 0.15 || distKm > 25) {
        return;
      }
      setActiveLoc((prev) => ({
        ...prev,
        lat: geoLoc.lat,
        lng: geoLoc.lng,
        speed: geoLoc.speed ? Math.round(geoLoc.speed * 3.6) : (prev.speed || 0),
        heading: geoLoc.heading || prev.heading || 0,
        source: geoLoc.label || 'Real Device Location',
      }));
    }
  }, [geoLoc, isSimulating, trip.userLocation?.lat, trip.userLocation?.lng, getDistanceKm]);

  // Broadcast location to Firebase & Socket
  const broadcastLocation = useCallback(async (coords = activeLoc, currentStatus = trip.status, force = false) => {
    if (!coords || typeof coords.lat !== 'number' || typeof coords.lng !== 'number') return;

    if (!force && !hasRealGPS && !isSimulating && coords.source?.startsWith('Default')) {
      return;
    }

    emitDriverLocation(coords.lat, coords.lng);

    try {
      await updateDriverLiveLocation(tripIdParam, {
        lat: coords.lat,
        lng: coords.lng,
        speed: coords.speed || 0,
        heading: coords.heading || 0,
        status: currentStatus,
      });

      const res = await updateAmbulanceLocation(tripIdParam, {
        lat: coords.lat,
        lng: coords.lng,
        speed: coords.speed || 0,
        heading: coords.heading || 0,
        status: currentStatus,
        driverName: 'Assigned Driver',
        vehicleNumber: trip.vehicleNumber || 'DHA-AMB-4421',
        source: coords.source || 'Live Device GPS',
      });

      setFirebaseStatus({
        connected: Boolean(res.success),
        lastSyncTime: new Date().toLocaleTimeString(),
        provider: res.provider || 'Firebase Realtime DB',
        error: null,
      });
    } catch (err) {
      console.error('Firebase upload error:', err);
      setFirebaseStatus((prev) => ({ ...prev, error: err.message }));
    }
  }, [activeLoc, hasRealGPS, isSimulating, tripIdParam, trip.status, trip.vehicleNumber]);

  // Periodic broadcast every 3s
  useEffect(() => {
    if (hasRealGPS || isSimulating || !activeLoc.source?.startsWith('Default')) {
      autoUploadTimerRef.current = setInterval(() => {
        broadcastLocation(activeLoc, trip.status);
      }, 3000);
    }
    return () => clearInterval(autoUploadTimerRef.current);
  }, [activeLoc, trip.status, hasRealGPS, isSimulating, broadcastLocation]);

  // ── Silky 60FPS Road-Following Simulation ──
  useEffect(() => {
    if (isSimulating) {
      const timer = setInterval(() => {
        if (roadRoute && roadRoute.length > 1) {
          routeIndexRef.current = routeIndexRef.current + 1;
          if (routeIndexRef.current >= roadRoute.length) {
            setIsSimulating(false);
            routeIndexRef.current = roadRoute.length - 1;
            return;
          }
          const pt = roadRoute[routeIndexRef.current];
          const prevPt = roadRoute[Math.max(0, routeIndexRef.current - 1)];
          const dLat = pt[0] - prevPt[0];
          const dLng = pt[1] - prevPt[1];
          const heading = Math.round((Math.atan2(dLng, dLat) * 180) / Math.PI);
          const speed = Math.round(36 + Math.random() * 8);

          const newLoc = {
            lat: pt[0],
            lng: pt[1],
            speed,
            heading,
            source: trip.status === 'Heading to Hospital' ? `Navigating to ${trip.destination}` : 'Road Simulation Drive',
          };
          setActiveLoc(newLoc);
          setHasRealGPS(true);
        } else {
          // Fallback direct progression
          setActiveLoc((prev) => {
            const isHosp = trip.status === 'Heading to Hospital';
            const target = isHosp && trip.destinationHospital
              ? { lat: trip.destinationHospital.lat, lng: trip.destinationHospital.lng }
              : (trip.userLocation || { lat: 23.8103, lng: 90.4125 });

            const step = 0.0003;
            const dLat = target.lat - prev.lat;
            const dLng = target.lng - prev.lng;
            const dist = Math.sqrt(dLat * dLat + dLng * dLng);

            if (dist < 0.0002) {
              setIsSimulating(false);
              return prev;
            }

            return {
              lat: prev.lat + (dLat / dist) * step,
              lng: prev.lng + (dLng / dist) * step,
              speed: Math.round(38 + Math.random() * 8),
              heading: Math.round((Math.atan2(dLng, dLat) * 180) / Math.PI),
              source: 'Smooth Drive Simulation',
            };
          });
        }
      }, 350);

      return () => clearInterval(timer);
    } else {
      routeIndexRef.current = 0;
    }
  }, [isSimulating, roadRoute, trip.status, trip.destination, trip.destinationHospital, trip.userLocation]);

  // Advance to next trip status & sync immediately to User's Live Tracking page
  const handleNextStatus = async () => {
    if (currentIdx >= TRIP_STATUSES.length - 1) return;
    const nextStatus = TRIP_STATUSES[currentIdx + 1];
    setUpdating(true);
    try {
      try {
        await driverAPI.updateBookingStatus(tripIdParam, nextStatus);
      } catch {}
      setTrip((t) => ({ ...t, status: nextStatus }));

      // Sync status + location atomically to Firebase RTDB & BroadcastChannel
      await updateRequestStatus(tripIdParam, nextStatus);
      const updatedLoc =
        nextStatus === 'Heading to Hospital' && trip.userLocation
          ? { ...activeLoc, lat: trip.userLocation.lat, lng: trip.userLocation.lng, speed: 40 }
          : activeLoc;
      if (nextStatus === 'Heading to Hospital' && trip.userLocation) {
        setActiveLoc(updatedLoc);
      }
      broadcastLocation(updatedLoc, nextStatus, true);

      // Fire live SMS & Push Alert to patient & control room on every status transition
      const statusAlertMap = {
        'En Route': {
          type: 'enroute',
          title: '🚨 Ambulance En Route to Pickup',
          message: `Unit ${trip.vehicleNumber} is heading to ${trip.pickupLocation} with siren priority.`,
        },
        Arrived: {
          type: 'arrived',
          title: '📍 Ambulance Arrived at Pickup Point!',
          message: `Unit ${trip.vehicleNumber} has arrived outside ${trip.pickupLocation}. Patient ready for boarding.`,
        },
        'Heading to Hospital': {
          type: 'hospital',
          title: '🏥 Patient Boarded ➔ Heading to ER',
          message: `Unit ${trip.vehicleNumber} is transporting ${trip.patientName} to ${trip.destination || 'Nearest Hospital ER'}.`,
        },
        Completed: {
          type: 'completed',
          title: '✅ Trip Completed Safely at ER',
          message: `${trip.patientName} safely delivered to ${trip.destination || 'Hospital ER'}.`,
        },
      };
      const alertInfo = statusAlertMap[nextStatus];
      if (alertInfo) {
        dispatchAlert({
          channel: 'both',
          type: alertInfo.type,
          title: alertInfo.title,
          message: alertInfo.message,
          recipientPhone: trip.userPhone || '+880 1700-000000',
          bookingId: tripIdParam,
          link: `/tracking/${tripIdParam}`,
          syncBackend: false,
        });
      }

      if (nextStatus === 'Completed') {
        setCompleted(true);
        await completeOrCancelTrip(tripIdParam, 'completed');
      }
    } finally {
      setUpdating(false);
    }
  };

  const getActionLabel = () => {
    const next = TRIP_STATUSES[currentIdx + 1];
    const labels = {
      'En Route': '🚑 Mark as En Route (Heading to Patient)',
      'Arrived': '📍 Mark as Arrived (At Pickup Point)',
      'Heading to Hospital': '🏥 Patient Boarded ➔ Head to Hospital ER',
      'Completed': '🏁 Arrived at Hospital ER (Complete Trip)',
    };
    return labels[next] || 'Update Trip Status';
  };

  // Reset ambulance cleanly onto the active trip corridor (pickup station or patient boarding point)
  const handleResetToRoute = () => {
    setIsSimulating(false);
    setPinMode(false);
    setGpsError(null);
    const pLat = trip.userLocation?.lat ?? 23.8103;
    const pLng = trip.userLocation?.lng ?? 90.4125;
    const syncedLoc =
      trip.status === 'Heading to Hospital'
        ? { lat: pLat, lng: pLng, speed: 38, heading: 0, source: 'Active ER Route Start' }
        : { lat: Number((pLat + 0.0038).toFixed(6)), lng: Number((pLng + 0.0044).toFixed(6)), speed: 36, heading: 0, source: 'Nearby Station Dispatch' };
    lastRouteKeyRef.current = '';
    setActiveLoc(syncedLoc);
    setHasRealGPS(true);
    broadcastLocation(syncedLoc, trip.status, true);
    try { localStorage.setItem('driver_last_location', JSON.stringify(syncedLoc)); } catch {}
  };

  // Hardware GPS detect (with 25km sanity check against inaccurate desktop ISP geolocation)
  const handleGetRealDeviceGPS = () => {
    setIsSimulating(false);
    setGpsError(null);
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!isCoordinateValidForTrip(pos.coords.latitude, pos.coords.longitude, 25)) {
            // Desktop ISP returned wrong city/country (e.g. India) — snap cleanly to local active route instead!
            handleResetToRoute();
            return;
          }
          const newLoc = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            speed: pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : 0,
            heading: pos.coords.heading || 0,
            source: 'Device Hardware GPS (High Accuracy)',
          };
          setHasRealGPS(true);
          setGpsError(null);
          setActiveLoc(newLoc);
          broadcastLocation(newLoc, trip.status, true);
          try { localStorage.setItem('driver_last_location', JSON.stringify(newLoc)); } catch {}
        },
        () => {
          handleResetToRoute();
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    } else {
      handleResetToRoute();
    }
  };

  // Click on map to reposition ambulance ONLY when Pin Mode is explicitly enabled (prevents accidental teleports!)
  const handleMapClick = (coords) => {
    if (!pinMode) return;
    if (!isCoordinateValidForTrip(coords.lat, coords.lng, 30)) {
      return; // Ignore far-away clicks outside active city
    }
    const newLoc = {
      lat: coords.lat,
      lng: coords.lng,
      speed: 35,
      heading: 0,
      source: 'Pinned Manually on Map',
    };
    setHasRealGPS(true);
    setGpsError(null);
    setActiveLoc(newLoc);
    setPinMode(false);
    broadcastLocation(newLoc, trip.status, true);
    try { localStorage.setItem('driver_last_location', JSON.stringify(newLoc)); } catch {}
  };

  const handleRestartTrip = () => {
    const initialStatus = 'Accepted';
    setCompleted(false);
    setTrip((t) => ({ ...t, status: initialStatus }));
    broadcastLocation(activeLoc, initialStatus);
  };

  // ── TRIP COMPLETED CELEBRATION MODAL ──
  if (completed) {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col">
        <Navbar />
        <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-md w-full bg-slate-800 text-white rounded-3xl shadow-2xl border border-slate-700/80 p-6 sm:p-8 text-center animate-in fade-in duration-300">
            <div className="relative inline-flex items-center justify-center mb-4">
              <div className="w-20 h-20 bg-emerald-500/20 text-emerald-400 rounded-full flex items-center justify-center text-4xl ring-8 ring-emerald-500/10">
                🏁
              </div>
              <span className="absolute -bottom-1 -right-1 bg-emerald-500 text-white p-1.5 rounded-full shadow-lg">
                <CheckCircle2 size={18} />
              </span>
            </div>

            <h2 className="text-2xl font-black tracking-tight text-white">Trip Completed Successfully!</h2>
            <p className="text-xs text-slate-400 mt-1">Patient safely delivered to Emergency ER department.</p>

            <div className="mt-6 bg-slate-900/80 rounded-2xl p-4 text-left border border-slate-700 space-y-2.5 text-xs sm:text-sm">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <span className="text-slate-400">Patient:</span>
                <span className="font-bold text-white">{trip.patientName}</span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-slate-400 shrink-0">Pickup:</span>
                <span className="font-medium text-slate-200 text-right truncate">{trip.pickupLocation}</span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-slate-400 shrink-0">Hospital ER:</span>
                <span className="font-semibold text-emerald-400 text-right truncate">
                  {trip.destination || 'Kurmitola General Hospital'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                <span className="text-slate-400">Unit:</span>
                <span className="font-mono font-bold text-amber-400">{trip.vehicleNumber}</span>
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleRestartTrip}
                className="w-full py-3 px-4 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-900/40 transition-all active:scale-[0.98] flex items-center justify-center gap-2"
              >
                <RefreshCw size={16} />
                <span>Start New Trip Simulation</span>
              </button>

              <button
                type="button"
                onClick={() => router.push('/dashboard')}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold bg-slate-700/80 hover:bg-slate-700 text-slate-200 transition-colors"
              >
                Back to Driver Dashboard
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-slate-950 overflow-hidden relative">
      <Navbar />

      {/* ── Top Header Navigation Bar ── */}
      <div className="bg-slate-900/95 backdrop-blur-md border-b border-slate-800 px-4 py-2.5 flex items-center justify-between gap-3 z-30 shrink-0 shadow-md">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push('/dashboard')}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            title="Return to Dashboard"
          >
            <ChevronLeft size={18} />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-black text-white text-sm sm:text-base leading-tight tracking-wide">
                Driver GPS Console
              </h1>
              <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30">
                {trip.vehicleNumber}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              <span className="font-semibold text-emerald-400">{trip.status}</span>
              <span>•</span>
              <span className="font-mono text-slate-300 font-semibold">{activeLoc.speed} km/h</span>
              {routeInfo.distanceKm && (
                <>
                  <span>•</span>
                  <span className="font-semibold text-slate-300">
                    {routeInfo.distanceKm} km ({routeInfo.durationMin} min ETA)
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Desktop HUD Toggle */}
          <button
            type="button"
            onClick={() => setIsCockpitOpen((prev) => !prev)}
            className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-all shadow-sm"
          >
            {isCockpitOpen ? (
              <>
                <Minimize2 size={14} className="text-emerald-400" />
                <span>Full Map</span>
              </>
            ) : (
              <>
                <Maximize2 size={14} className="text-emerald-400" />
                <span>Open Cockpit</span>
              </>
            )}
          </button>

          <Badge status={trip.emergencyType.toLowerCase()} label={trip.emergencyType} />

          {/* Quick Call Button */}
          <a
            href={`tel:${trip.userPhone}`}
            className="w-8 h-8 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center transition-transform active:scale-95 shadow-md shadow-emerald-950"
            title="Call Patient"
          >
            <Phone size={14} />
          </a>
        </div>
      </div>

      {/* ── Main Viewport Area: 100% Full Map ── */}
      <div className="flex-1 relative w-full h-full min-h-0 overflow-hidden">
        {/* Full Interactive Map */}
        <div className="absolute inset-0 z-0">
          <MapView
            center={
              activeLoc
                ? [activeLoc.lat, activeLoc.lng]
                : trip.userLocation
                ? [trip.userLocation.lat, trip.userLocation.lng]
                : [23.8103, 90.4125]
            }
            userLocation={trip.userLocation ? { ...trip.userLocation, label: trip.pickupLocation } : null}
            driverLocation={
              activeLoc
                ? {
                    ...activeLoc,
                    vehicleNumber: trip.vehicleNumber || 'DHA-4421',
                    driverName: 'Tanvir Ahmed',
                    type: trip.ambulanceType || 'Advanced',
                  }
                : null
            }
            hospitalLocation={
              trip.destinationHospital
                ? {
                    id: trip.destinationHospital.id,
                    lat: trip.destinationHospital.lat,
                    lng: trip.destinationHospital.lng,
                    name: trip.destinationHospital.name,
                    shortName: trip.destinationHospital.shortName || trip.destinationHospital.name,
                    hotline: trip.destinationHospital.hotline || '',
                  }
                : null
            }
            hospitals={allMapHospitals.slice(0, 6)}
            onHospitalClick={(h) => {
              const hospObj = {
                id: h.id,
                name: h.name,
                shortName: h.shortName || h.name,
                lat: h.lat,
                lng: h.lng,
                hotline: h.hotline || '',
                area: h.area || '',
              };
              setTrip((prev) => ({
                ...prev,
                destination: h.name,
                destinationHospital: hospObj,
              }));
              updateDestinationHospital(tripIdParam, hospObj);
            }}
            phaseKey={trip.status}
            onLocationSelect={handleMapClick}
            route={
              roadRoute && roadRoute.length > 1
                ? roadRoute
                : trip.status === 'Heading to Hospital' && trip.destinationHospital
                ? [
                    [activeLoc.lat, activeLoc.lng],
                    [trip.destinationHospital.lat, trip.destinationHospital.lng],
                  ]
                : activeLoc && trip.userLocation
                ? [
                    [activeLoc.lat, activeLoc.lng],
                    [trip.userLocation.lat, trip.userLocation.lng],
                  ]
                : null
            }
            height="100%"
          />
        </div>

        {/* ── Floating Map Quick Action Pills (Top Right) ── */}
        <div className="absolute top-3 right-3 z-20 flex flex-col items-end gap-2 pointer-events-auto">
          {/* Quick Hardware GPS Detect Pill */}
          <button
            type="button"
            onClick={handleGetRealDeviceGPS}
            disabled={geoLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-900/90 backdrop-blur-md text-emerald-400 shadow-xl border border-emerald-500/40 hover:bg-slate-900 active:scale-95 transition-all cursor-pointer"
            title="Sync to Validated Local GPS"
          >
            <Navigation size={13} className={geoLoading ? 'animate-spin text-emerald-400' : ''} />
            <span>GPS Locate</span>
          </button>

          {/* Safe Pin Mode Toggle */}
          <button
            type="button"
            onClick={() => setPinMode((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold backdrop-blur-md shadow-xl border transition-all active:scale-95 cursor-pointer ${
              pinMode
                ? 'bg-blue-600 text-white border-blue-400 ring-2 ring-blue-300'
                : 'bg-slate-900/90 text-blue-300 border-blue-500/40 hover:bg-slate-900'
            }`}
            title="Toggle safe map-click pinning"
          >
            <Crosshair size={13} />
            <span>{pinMode ? 'Tap Map to Pin...' : 'Set Pin'}</span>
          </button>

          {/* Quick Simulation Drive Pill */}
          <button
            type="button"
            onClick={() => setIsSimulating(!isSimulating)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold backdrop-blur-md shadow-xl border transition-all active:scale-95 cursor-pointer ${
              isSimulating
                ? 'bg-amber-500 text-slate-950 border-amber-300 font-extrabold animate-pulse'
                : 'bg-slate-900/90 text-amber-400 border-amber-500/40 hover:bg-slate-900'
            }`}
          >
            {isSimulating ? <Pause size={12} /> : <Play size={12} />}
            <span>{isSimulating ? 'Pause Drive' : 'Test Drive'}</span>
          </button>

          {/* Snap Back to Active Route */}
          <button
            type="button"
            onClick={handleResetToRoute}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-900/90 backdrop-blur-md text-slate-200 shadow-xl border border-slate-600/60 hover:bg-slate-800 active:scale-95 transition-all cursor-pointer"
            title="Reset ambulance cleanly onto active route"
          >
            <RefreshCw size={12} />
            <span>Reset Route</span>
          </button>
        </div>

        {/* ── DESKTOP FLOATING COCKPIT PANEL (Left Side) ── */}
        {isCockpitOpen ? (
          <div className="hidden md:flex absolute top-4 left-4 bottom-4 w-[400px] lg:w-[430px] z-20 flex-col bg-white/95 backdrop-blur-xl border border-slate-200/90 rounded-3xl shadow-[0_20px_50px_rgba(0,0,0,0.25)] overflow-hidden">
            {/* Panel Top Grab / Header */}
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center font-bold">
                  🚑
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-white">{trip.patientName}</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      {trip.emergencyType}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 truncate max-w-[200px]">{trip.pickupLocation}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <a
                  href={`tel:${trip.userPhone}`}
                  className="w-8 h-8 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center shadow-md transition-colors"
                  title="Call Patient"
                >
                  <Phone size={14} />
                </a>
                <button
                  type="button"
                  onClick={() => setIsCockpitOpen(false)}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
                  title="Minimize Panel"
                >
                  <Minimize2 size={16} />
                </button>
              </div>
            </div>

            {/* Scrollable Cockpit Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {/* Stepped Progress Indicator */}
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200/70">
                <div className="flex items-center justify-between">
                  {TRIP_STATUSES.map((status, idx) => (
                    <div key={status} className="flex items-center">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold transition-all ${
                          idx < currentIdx
                            ? 'bg-emerald-500 text-white shadow-sm'
                            : idx === currentIdx
                            ? 'bg-rose-600 text-white ring-4 ring-rose-100 scale-110 shadow-md'
                            : 'bg-slate-200 text-slate-500'
                        }`}
                      >
                        {idx < currentIdx ? '✓' : idx + 1}
                      </div>
                      {idx < TRIP_STATUSES.length - 1 && (
                        <div
                          className={`h-1 w-6 lg:w-9 rounded-full ${
                            idx < currentIdx ? 'bg-emerald-400' : 'bg-slate-200'
                          }`}
                        />
                      )}
                    </div>
                  ))}
                </div>
                <div className="flex justify-between mt-1.5 text-[10px] font-semibold text-slate-500 px-1">
                  <span>Accept</span>
                  <span>En Route</span>
                  <span>Arrived</span>
                  <span>ER Hospital</span>
                  <span>Done</span>
                </div>
              </div>

              {/* Real-time ETA & Distance Hero Card */}
              <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white p-3.5 rounded-2xl shadow-md border border-slate-700/80">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <Clock size={14} className="text-emerald-400" />
                    <span className="text-xs font-bold text-slate-300">Target ETA & Distance</span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    Live OSRM Routing
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center bg-slate-950/60 p-2.5 rounded-xl border border-slate-800">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      Distance
                    </span>
                    <span className="text-xl font-black text-white">{routeInfo.distanceKm} km</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">ETA</span>
                    <span className="text-xl font-black text-emerald-400">~{routeInfo.durationMin} mins</span>
                  </div>
                </div>

                {/* Primary Action Button */}
                {currentIdx < TRIP_STATUSES.length - 1 && (
                  <button
                    type="button"
                    onClick={handleNextStatus}
                    disabled={updating}
                    className="w-full mt-3 py-3 px-4 rounded-xl text-sm font-bold bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white shadow-lg shadow-rose-950/40 transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                  >
                    {updating ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <span>{getActionLabel()}</span>
                    )}
                  </button>
                )}
              </div>

              {/* Route Destination Card */}
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200/70 space-y-2 text-xs">
                <div className="flex items-start gap-2.5">
                  <div className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                    <MapPin size={13} />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Pickup</span>
                    <p className="font-semibold text-slate-800 truncate">{trip.pickupLocation}</p>
                  </div>
                </div>

                <div className="h-px bg-slate-200/80 my-1" />

                <div className="flex items-start gap-2.5">
                  <div className="w-6 h-6 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 mt-0.5">
                    🏥
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      Destination Hospital ER
                    </span>
                    <p className="font-bold text-rose-700 truncate">
                      {trip.destination || 'Kurmitola General Hospital'}
                    </p>
                    {trip.destinationHospital?.hotline && (
                      <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                        ER Hotline: {trip.destinationHospital.hotline}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Live Telemetry & Firebase RTDB Console */}
              <div className="bg-emerald-950/10 border border-emerald-500/30 rounded-2xl p-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping" />
                    <span className="text-xs font-bold text-emerald-800 uppercase tracking-wide">
                      RTDB Live GPS Stream
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-emerald-700 font-semibold">
                    {firebaseStatus.lastSyncTime ? `Synced: ${firebaseStatus.lastSyncTime}` : 'Connecting...'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-white/80 p-2 rounded-xl border border-emerald-200/60">
                  <div>
                    <span className="text-[9px] text-slate-400 block font-sans">SPEEDOMETER</span>
                    <span className="font-bold text-slate-900">{activeLoc.speed} km/h</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-400 block font-sans">HEADING</span>
                    <span className="font-bold text-slate-900">{activeLoc.heading}° N</span>
                  </div>
                  <div className="col-span-2 pt-1 border-t border-slate-100">
                    <span className="text-[9px] text-slate-400 block font-sans">COORDINATES</span>
                    <span className="font-bold text-emerald-700">
                      {activeLoc.lat.toFixed(5)}, {activeLoc.lng.toFixed(5)}
                    </span>
                  </div>
                </div>

                {/* Simulation & GPS Actions */}
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleGetRealDeviceGPS}
                    className="flex-1 py-1.5 px-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 shadow-sm transition-all"
                  >
                    <Navigation size={12} />
                    <span>Real GPS</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsSimulating(!isSimulating)}
                    className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 shadow-sm transition-all ${
                      isSimulating
                        ? 'bg-amber-500 text-slate-950 font-extrabold animate-pulse'
                        : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {isSimulating ? <Pause size={12} /> : <Play size={12} />}
                    <span>{isSimulating ? 'Pause Drive' : 'Test Drive'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Minimized Bottom-Left Pill on Desktop (Zero overlap with top-left route badge!) */
          <div className="hidden md:flex absolute bottom-5 left-5 z-20 items-center gap-2.5 bg-slate-900/95 backdrop-blur-md text-white px-4 py-2.5 rounded-2xl shadow-2xl border border-slate-700">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
            <span className="text-xs font-bold text-slate-100">
              {trip.patientName} • {trip.status} ({routeInfo.distanceKm} km, ~{routeInfo.durationMin}m)
            </span>
            <button
              type="button"
              onClick={() => setIsCockpitOpen(true)}
              className="ml-1 px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer"
            >
              Open Cockpit
            </button>
          </div>
        )}

        {/* ── MOBILE RESPONSIVE BOTTOM SHEET (Mobile Screens) ── */}
        <div
          className={`md:hidden absolute bottom-0 left-0 right-0 z-20 bg-white rounded-t-3xl shadow-[0_-12px_40px_rgba(0,0,0,0.3)] border-t border-slate-200 flex flex-col transition-all duration-300 ease-out ${
            mobileSheetState === 'compact' ? 'h-36' : 'h-[72%]'
          }`}
        >
          {/* Grab Handle */}
          <div
            className="w-full pt-2 pb-1 cursor-pointer select-none shrink-0 flex flex-col items-center bg-white rounded-t-3xl border-b border-slate-100"
            onClick={() => setMobileSheetState((prev) => (prev === 'compact' ? 'expanded' : 'compact'))}
            onTouchStart={(e) => {
              touchStartY.current = e.touches[0].clientY;
            }}
            onTouchEnd={(e) => {
              const diff = e.changedTouches[0].clientY - touchStartY.current;
              if (diff > 30) setMobileSheetState('compact');
              else if (diff < -30) setMobileSheetState('expanded');
            }}
          >
            <div className="w-12 h-1.5 rounded-full bg-slate-300 mb-1.5" />
            <div className="w-full px-4 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 truncate">
                <span className="font-bold text-slate-900">{trip.patientName}</span>
                <span className="text-emerald-600 font-semibold">• {trip.status}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-700 font-mono">
                  {routeInfo.distanceKm} km ({routeInfo.durationMin}m)
                </span>
                <button
                  type="button"
                  className="p-1 rounded-lg bg-slate-100 text-slate-600"
                >
                  {mobileSheetState === 'compact' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
              </div>
            </div>
          </div>

          {/* Quick Action Button in Compact Mode */}
          <div className="p-3 bg-white shrink-0">
            {currentIdx < TRIP_STATUSES.length - 1 && (
              <button
                type="button"
                onClick={handleNextStatus}
                disabled={updating}
                className="w-full py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-md transition-all active:scale-[0.98] flex items-center justify-center gap-2"
              >
                <span>{getActionLabel()}</span>
              </button>
            )}
          </div>

          {/* Expanded Mobile Details */}
          {mobileSheetState === 'expanded' && (
            <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-3">
              {/* Stepped Progress */}
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                  {TRIP_STATUSES.map((s, idx) => (
                    <span key={s} className={idx === currentIdx ? 'text-rose-600 font-bold' : ''}>
                      {idx + 1}. {s}
                    </span>
                  ))}
                </div>
              </div>

              {/* Route Details */}
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2 text-xs">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 block">PICKUP</span>
                  <p className="font-semibold text-slate-800">{trip.pickupLocation}</p>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 block">HOSPITAL ER</span>
                  <p className="font-bold text-rose-700">{trip.destination}</p>
                </div>
              </div>

              {/* GPS Simulation Pill Row */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleGetRealDeviceGPS}
                  className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1 shadow-sm"
                >
                  <Navigation size={13} />
                  <span>GPS Locate</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsSimulating(!isSimulating)}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1 shadow-sm ${
                    isSimulating ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-800 text-slate-200'
                  }`}
                >
                  {isSimulating ? <Pause size={13} /> : <Play size={13} />}
                  <span>{isSimulating ? 'Pause Drive' : 'Test Drive'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

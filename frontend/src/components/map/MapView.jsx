'use client';
// src/components/map/MapView.jsx
// Professional Emergency Medical Dispatch & Turn-by-Turn Navigation Map
// Features: 60FPS Hardware Gliding, CartoDB Voyager Clean Tiles, Strobe Beacons & Phase-Aware Framing

import { useEffect, useRef, useState, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, Polyline, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Fix default marker icons for Next.js
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// ── Available Map Tile Presets (100% Free, High Reliability, No API Key Required) ──
export const MAP_TILES = {
  clean: {
    id: 'clean',
    name: 'Clean Map',
    icon: '✨',
    url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
    subdomains: ['0', '1', '2', '3'],
    attribution: '&copy; Google Maps &copy; AmbulanceFinder',
    maxZoom: 20,
  },
  voyager: {
    id: 'voyager',
    name: 'Voyager Clean',
    icon: '🧭',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 20,
  },
  standard: {
    id: 'standard',
    name: 'OpenStreetMap',
    icon: '🗺️',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    subdomains: 'abc',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  esri: {
    id: 'esri',
    name: 'Clean Streets',
    icon: '🏥',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    subdomains: 'abc',
    attribution: '&copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
    maxZoom: 18,
  },
  hot: {
    id: 'hot',
    name: 'Humanitarian ER',
    icon: '🚑',
    url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    subdomains: 'abc',
    attribution: '&copy; OpenStreetMap contributors, Humanitarian OpenStreetMap Team',
    maxZoom: 19,
  },
};

// ── Dynamic Cached Icons with Emergency Visuals & Vehicle Plates ──
const ambulanceIconCache = new Map();

export const createAmbulanceIcon = (plate = 'AMB-01', type = 'Basic', isCompact = false, heading = null) => {
  if (typeof window === 'undefined') return null;

  const tagText = (plate && typeof plate === 'string' && plate.length > 0)
    ? (plate.length > 10 ? plate.slice(0, 10) : plate)
    : 'AMB-01';
  const typeStr = (type && typeof type === 'string') ? type.toLowerCase() : 'basic';
  // Quantize heading to 15-degree buckets so icon cache stays small & snappy
  const headingBucket =
    typeof heading === 'number' && Number.isFinite(heading)
      ? ((Math.round(heading / 15) * 15) % 360 + 360) % 360
      : null;
  const cacheKey = `${tagText}_${typeStr}_${isCompact ? 'c' : 'f'}_${headingBucket ?? 'nh'}`;

  if (ambulanceIconCache.has(cacheKey)) {
    return ambulanceIconCache.get(cacheKey);
  }

  const isICU = typeStr.includes('icu');
  const isAdv = typeStr.includes('adv');
  const gradient = isICU
    ? 'linear-gradient(135deg, #DC2626 0%, #991B1B 100%)'
    : isAdv
    ? 'linear-gradient(135deg, #EA580C 0%, #C2410C 100%)'
    : 'linear-gradient(135deg, #EF4444 0%, #DC2626 100%)';
  const badgeBg = isICU ? '#7F1D1D' : isAdv ? '#9A3412' : '#0F172A';

  if (isCompact) {
    const icon = L.divIcon({
      className: 'custom-ambulance-compact-icon',
      html: `
        <div style="position: relative; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; opacity: 0.92;">
          <div style="
            background: ${gradient};
            border: 2px solid #FFFFFF;
            border-radius: 50%;
            width: 30px;
            height: 30px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 14px;
            box-shadow: 0 3px 10px rgba(0,0,0,0.3);
            cursor: pointer;
          ">
            ${isICU ? '🏥' : '🚑'}
          </div>
          <div style="
            position: absolute;
            bottom: -12px;
            left: 50%;
            transform: translateX(-50%);
            background: rgba(15,23,42,0.88);
            color: #F8FAFC;
            font-size: 7.5px;
            font-weight: 700;
            padding: 1px 4px;
            border-radius: 3px;
            white-space: nowrap;
            box-shadow: 0 1px 4px rgba(0,0,0,0.25);
          ">${tagText}</div>
        </div>
      `,
      iconSize: [34, 42],
      iconAnchor: [17, 21],
      popupAnchor: [0, -20],
    });
    ambulanceIconCache.set(cacheKey, icon);
    return icon;
  }

  const headingArrowHtml =
    headingBucket !== null
      ? `<div style="
          position: absolute;
          inset: -6px;
          transform: rotate(${headingBucket}deg);
          pointer-events: none;
          z-index: 4;
        ">
          <div style="
            position: absolute;
            top: -5px;
            left: 50%;
            transform: translateX(-50%);
            width: 0;
            height: 0;
            border-left: 6px solid transparent;
            border-right: 6px solid transparent;
            border-bottom: 10px solid #DC2626;
            filter: drop-shadow(0 1px 2px rgba(255,255,255,0.95));
          "></div>
        </div>`
      : '';

  const icon = L.divIcon({
    className: 'custom-ambulance-icon',
    html: `
      <div style="position: relative; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center;">
        ${headingArrowHtml}
        <!-- Soft Expanding Siren Halo -->
        <div class="animate-radar-sweep" style="
          position: absolute;
          width: 48px;
          height: 48px;
          background: rgba(239, 68, 68, 0.24);
          border-radius: 50%;
          pointer-events: none;
        "></div>

        <!-- Dual Alternating Emergency Strobe LED Beacons -->
        <div style="
          position: absolute;
          top: -6px;
          left: 50%;
          transform: translateX(-50%);
          display: flex;
          gap: 3px;
          z-index: 10;
        ">
          <span class="strobe-red" style="width: 7px; height: 7px; border-radius: 50%; background: #EF4444; border: 1.5px solid white; display: inline-block;"></span>
          <span class="strobe-blue" style="width: 7px; height: 7px; border-radius: 50%; background: #3B82F6; border: 1.5px solid white; display: inline-block;"></span>
        </div>

        <!-- 3D Ambulance Badge -->
        <div style="
          position: relative;
          background: ${gradient};
          border: 3px solid #FFFFFF;
          border-radius: 50%;
          width: 44px;
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 22px;
          box-shadow: 0 4px 18px rgba(220,38,38,0.65);
          cursor: pointer;
        ">
          ${isICU ? '🏥' : '🚑'}
        </div>

        <!-- License Plate / Vehicle ID Tag -->
        <div style="
          position: absolute;
          bottom: -15px;
          left: 50%;
          transform: translateX(-50%);
          background: ${badgeBg};
          color: #F8FAFC;
          font-size: 8.5px;
          font-weight: 800;
          padding: 1.5px 5px;
          border-radius: 4px;
          letter-spacing: 0.3px;
          white-space: nowrap;
          box-shadow: 0 2px 8px rgba(0,0,0,0.35);
          border: 1px solid rgba(255,255,255,0.2);
        ">${tagText}</div>
      </div>
    `,
    iconSize: [48, 54],
    iconAnchor: [24, 27],
    popupAnchor: [0, -27],
  });

  ambulanceIconCache.set(cacheKey, icon);
  return icon;
};

let cachedUserIcon = null;
export const createUserIcon = () => {
  if (typeof window === 'undefined') return null;
  if (!cachedUserIcon) {
    cachedUserIcon = L.divIcon({
      className: 'custom-user-icon',
      html: `
        <div style="position: relative; width: 46px; height: 46px; display: flex; align-items: center; justify-content: center;">
          <!-- Expanding Radar Pulse Wave -->
          <div class="animate-radar-sweep" style="
            position: absolute;
            width: 44px;
            height: 44px;
            background: rgba(37, 99, 235, 0.25);
            border-radius: 50%;
          "></div>

          <!-- 3D Pickup Pin Core -->
          <div style="
            position: relative;
            background: linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%);
            border: 2.5px solid #FFFFFF;
            border-radius: 50%;
            width: 28px;
            height: 28px;
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: 0 4px 14px rgba(37,99,235,0.5);
          ">
            <span style="color: #FFFFFF; font-weight: 800; font-size: 13px; font-family: system-ui, -apple-system, sans-serif; line-height: 1;">📍</span>
          </div>

          <!-- Pickup Tag -->
          <div style="
            position: absolute;
            bottom: -13px;
            left: 50%;
            transform: translateX(-50%);
            background: #1D4ED8;
            color: white;
            font-size: 8.5px;
            font-weight: 800;
            padding: 1.5px 5px;
            border-radius: 4px;
            letter-spacing: 0.4px;
            white-space: nowrap;
            box-shadow: 0 2px 6px rgba(0,0,0,0.25);
          ">PATIENT PICKUP</div>
        </div>
      `,
      iconSize: [46, 50],
      iconAnchor: [23, 25],
      popupAnchor: [0, -25],
    });
  }
  return cachedUserIcon;
};

const hospitalIconCache = new Map();

export const createHospitalIcon = (name = '', distance = null, isCompact = false) => {
  if (typeof window === 'undefined') return null;

  const shortTag = name
    ? (name.length > 16 ? name.slice(0, 15) + '…' : name)
    : 'HOSPITAL ER';
  const tagWithDist = distance != null ? `${shortTag} • ${distance}km` : shortTag;
  const cacheKey = `${tagWithDist}_${isCompact ? 'c' : 'f'}`;

  if (hospitalIconCache.has(cacheKey)) {
    return hospitalIconCache.get(cacheKey);
  }

  if (isCompact) {
    const icon = L.divIcon({
      className: 'custom-hospital-compact-icon',
      html: `
        <div style="position: relative; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; opacity: 0.9;">
          <div style="
            background: linear-gradient(135deg, #059669 0%, #047857 100%);
            border: 2px solid #FFFFFF;
            border-radius: 50%;
            width: 26px;
            height: 26px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 13px;
            box-shadow: 0 2px 8px rgba(5,150,105,0.45);
            cursor: pointer;
          ">🏥</div>
          <div style="
            position: absolute;
            bottom: -12px;
            left: 50%;
            transform: translateX(-50%);
            background: rgba(4,120,87,0.9);
            color: white;
            font-size: 7.5px;
            font-weight: 700;
            padding: 1px 4px;
            border-radius: 3px;
            white-space: nowrap;
            box-shadow: 0 1px 4px rgba(0,0,0,0.2);
          ">${tagWithDist}</div>
        </div>
      `,
      iconSize: [32, 40],
      iconAnchor: [16, 20],
      popupAnchor: [0, -18],
    });
    hospitalIconCache.set(cacheKey, icon);
    return icon;
  }

  const icon = L.divIcon({
    className: 'custom-hospital-icon',
    html: `
      <div style="position: relative; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center;">
        <!-- Green Emergency Glow Wave -->
        <div class="animate-radar-sweep" style="
          position: absolute;
          width: 46px;
          height: 46px;
          background: rgba(16, 185, 129, 0.28);
          border-radius: 50%;
        "></div>

        <!-- 3D Medical Cross Core -->
        <div style="
          position: relative;
          background: linear-gradient(135deg, #10B981 0%, #047857 100%);
          border: 3px solid #FFFFFF;
          border-radius: 50%;
          width: 36px;
          height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 18px;
          box-shadow: 0 4px 16px rgba(5,150,105,0.6);
          cursor: pointer;
        ">
          🏥
        </div>

        <!-- Hospital Tag -->
        <div style="
          position: absolute;
          bottom: -15px;
          left: 50%;
          transform: translateX(-50%);
          background: #065F46;
          color: white;
          font-size: 8.5px;
          font-weight: 800;
          padding: 2px 6px;
          border-radius: 4px;
          letter-spacing: 0.3px;
          white-space: nowrap;
          box-shadow: 0 2px 8px rgba(0,0,0,0.3);
          border: 1px solid rgba(255,255,255,0.25);
        ">${tagWithDist}</div>
      </div>
    `,
    iconSize: [48, 54],
    iconAnchor: [24, 27],
    popupAnchor: [0, -27],
  });

  hospitalIconCache.set(cacheKey, icon);
  return icon;
};

// ── Smooth 60FPS Animated Marker with requestAnimationFrame Interpolation ──
function SmoothMarker({ position, icon, duration = 650, smoothLinear = false, zIndexOffset = 0, children, eventHandlers }) {
  const markerRef = useRef(null);
  const animFrameRef = useRef(null);
  const currentPosRef = useRef(position);
  const targetPosRef = useRef(position);
  const startTimeRef = useRef(null);
  const fromPosRef = useRef(position);

  useEffect(() => {
    if (!position || typeof position[0] !== 'number' || typeof position[1] !== 'number') return;

    // Check if position actually moved
    if (
      currentPosRef.current &&
      currentPosRef.current[0] === position[0] &&
      currentPosRef.current[1] === position[1]
    ) {
      return;
    }

    fromPosRef.current = currentPosRef.current || position;
    targetPosRef.current = position;
    startTimeRef.current = performance.now();

    const animate = (time) => {
      if (!markerRef.current) return;
      const elapsed = time - startTimeRef.current;
      const progress = Math.min(1, elapsed / duration);

      // Continuous linear gliding for moving ambulances (zero stop-start lurch between ticks)
      // Ease-out cubic for discrete pin hops
      const ease = smoothLinear ? progress : 1 - Math.pow(1 - progress, 3);

      const lat = fromPosRef.current[0] + (targetPosRef.current[0] - fromPosRef.current[0]) * ease;
      const lng = fromPosRef.current[1] + (targetPosRef.current[1] - fromPosRef.current[1]) * ease;

      currentPosRef.current = [lat, lng];
      try {
        markerRef.current.setLatLng([lat, lng]);
      } catch {}

      if (progress < 1) {
        animFrameRef.current = requestAnimationFrame(animate);
      }
    };

    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    animFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [position?.[0], position?.[1], duration, smoothLinear]);

  if (!position || typeof position[0] !== 'number' || typeof position[1] !== 'number') return null;

  return (
    <Marker
      ref={markerRef}
      position={position}
      icon={icon}
      zIndexOffset={zIndexOffset}
      eventHandlers={eventHandlers}
    >
      {children}
    </Marker>
  );
}

// ── Smart Bounds Fitter (Phase-Aware & Non-Fighting: Fits active corridor tightly on phase/route change) ──
function MapFitBounds({ userLocation, driverLocation, hospitalLocation, route, phaseKey, followDriver }) {
  const map = useMap();
  const lastPhaseFitRef = useRef('');

  // Fit bounds ONLY during active navigation (route or selected destination hospital)
  // On /home radar map (no route/hospital), MapCenterController frames cleanly at Zoom 14!
  useEffect(() => {
    if ((!route || route.length < 2) && !hospitalLocation) return;

    const isHospital = phaseKey?.toLowerCase().includes('hospital');
    const routeEnd = route && route.length > 1 ? route[route.length - 1] : null;
    const fitKey = `${phaseKey}_${hospitalLocation?.id || ''}_${userLocation?.lat?.toFixed?.(3) || ''}_${routeEnd ? `${routeEnd[0]?.toFixed?.(3)}_${routeEnd[1]?.toFixed?.(3)}` : ''}_${route ? route.length : 0}`;

    if (lastPhaseFitRef.current === fitKey) return;

    if (route && route.length > 1) {
      lastPhaseFitRef.current = fitKey;
      try {
        const bounds = L.latLngBounds(route);
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [65, 65], maxZoom: 16, animate: true, duration: 0.75 });
        }
      } catch {}
      return;
    }

    const validPoints = [];
    if (driverLocation?.lat && driverLocation?.lng) {
      validPoints.push([driverLocation.lat, driverLocation.lng]);
    }
    if (isHospital && hospitalLocation?.lat && hospitalLocation?.lng) {
      validPoints.push([hospitalLocation.lat, hospitalLocation.lng]);
    } else if (userLocation?.lat && userLocation?.lng) {
      validPoints.push([userLocation.lat, userLocation.lng]);
    }

    if (validPoints.length >= 2) {
      lastPhaseFitRef.current = fitKey;
      try {
        const bounds = L.latLngBounds(validPoints);
        map.fitBounds(bounds, { padding: [65, 65], maxZoom: 16, animate: true, duration: 0.75 });
      } catch {}
    } else if (validPoints.length === 1) {
      lastPhaseFitRef.current = fitKey;
      map.setView(validPoints[0], 15, { animate: true, duration: 0.75 });
    }
  }, [userLocation?.lat, userLocation?.lng, hospitalLocation?.id, hospitalLocation?.lat, hospitalLocation?.lng, route, phaseKey, map]);

  // Smooth Follow-Ambulance pan when Follow mode is enabled
  useEffect(() => {
    if (followDriver && driverLocation?.lat && driverLocation?.lng) {
      try {
        map.panTo([driverLocation.lat, driverLocation.lng], { animate: true, duration: 0.55 });
      } catch {}
    }
  }, [followDriver, driverLocation?.lat, driverLocation?.lng, map]);

  return null;
}

// ── Reactive Center Controller (Re-centers map when `center` prop updates) ──
function MapCenterController({ center, hasActiveRoute }) {
  const map = useMap();
  const lastCenterRef = useRef('');

  useEffect(() => {
    if (hasActiveRoute) return; // MapFitBounds handles camera during active navigation routes
    if (!Array.isArray(center) || typeof center[0] !== 'number' || typeof center[1] !== 'number') return;

    const key = `${center[0].toFixed(4)}_${center[1].toFixed(4)}`;
    if (lastCenterRef.current === key) return;
    lastCenterRef.current = key;

    try {
      map.flyTo(center, 14, { animate: true, duration: 0.65 });
    } catch {
      map.setView(center, 14);
    }
  }, [center?.[0], center?.[1], hasActiveRoute, map]);

  return null;
}

// ── Floating In-Map Controller Toolbar ──
function MapControls({
  driverLocation,
  userLocation,
  hospitalLocation,
  route,
  tileStyle,
  onTileChange,
  followDriver,
  onToggleFollow,
}) {
  const map = useMap();

  const handleZoomIn = () => map.zoomIn({ animate: true });
  const handleZoomOut = () => map.zoomOut({ animate: true });

  const handleCenterUser = () => {
    if (followDriver) onToggleFollow?.(false);
    if (userLocation?.lat && userLocation?.lng) {
      map.flyTo([userLocation.lat, userLocation.lng], 15, { animate: true, duration: 0.7 });
    }
  };

  const handleCenterHospital = () => {
    if (followDriver) onToggleFollow?.(false);
    if (hospitalLocation?.lat && hospitalLocation?.lng) {
      map.flyTo([hospitalLocation.lat, hospitalLocation.lng], 16, { animate: true, duration: 0.7 });
    }
  };

  const handleCenterAmbulance = () => {
    const nextFollow = !followDriver;
    onToggleFollow?.(nextFollow);
    if (driverLocation?.lat && driverLocation?.lng) {
      map.flyTo([driverLocation.lat, driverLocation.lng], 16, { animate: true, duration: 0.7 });
    }
  };

  const handleFitRoute = () => {
    if (followDriver) onToggleFollow?.(false);
    if (route && route.length > 1) {
      const bounds = L.latLngBounds(route);
      map.fitBounds(bounds, { padding: [60, 60], maxZoom: 16, animate: true, duration: 0.75 });
    }
  };

  const toggleTile = () => {
    const keys = Object.keys(MAP_TILES);
    const nextIdx = (keys.indexOf(tileStyle) + 1) % keys.length;
    onTileChange(keys[nextIdx]);
  };

  const currentTile = MAP_TILES[tileStyle] || MAP_TILES.clean;

  return (
    <div className="absolute bottom-4 right-3 z-[1000] flex flex-col items-end gap-1.5 select-none pointer-events-auto">
      {/* Compact +/- Zoom Controls */}
      <div className="flex flex-col bg-white/95 dark:bg-slate-900/95 rounded-xl shadow-md border border-gray-200/90 dark:border-slate-700/90 overflow-hidden">
        <button
          type="button"
          onClick={handleZoomIn}
          className="w-8 h-7 flex items-center justify-center text-sm font-black text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-b border-gray-200/80 dark:border-slate-700/80 transition cursor-pointer"
          title="Zoom In"
          aria-label="Zoom In"
        >
          +
        </button>
        <button
          type="button"
          onClick={handleZoomOut}
          className="w-8 h-7 flex items-center justify-center text-sm font-black text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          title="Zoom Out"
          aria-label="Zoom Out"
        >
          −
        </button>
      </div>

      {/* Center on User / Patient Location */}
      {userLocation?.lat && userLocation?.lng && (
        <button
          type="button"
          onClick={handleCenterUser}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white/95 dark:bg-slate-900/95 text-blue-600 dark:text-blue-400 shadow-md border border-gray-200/90 dark:border-slate-700/90 hover:bg-blue-50 dark:hover:bg-slate-800 transition-all active:scale-95 cursor-pointer"
          title="Center on My Location"
        >
          <span>📍</span>
          <span>My Location</span>
        </button>
      )}

      {/* Quick Focus on Active Hospital ER */}
      {hospitalLocation?.lat && hospitalLocation?.lng && (
        <button
          type="button"
          onClick={handleCenterHospital}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white/95 dark:bg-slate-900/95 text-emerald-700 dark:text-emerald-400 shadow-md border border-gray-200/90 dark:border-slate-700/90 hover:bg-emerald-50 dark:hover:bg-slate-800 transition-all active:scale-95 cursor-pointer"
          title="Focus on Destination Hospital ER"
        >
          <span>🏥</span>
          <span>Hospital ER</span>
        </button>
      )}

      {/* Re-center / Follow Ambulance Toggle */}
      {driverLocation && (
        <button
          type="button"
          onClick={handleCenterAmbulance}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold shadow-md border transition-all active:scale-95 cursor-pointer ${
            followDriver
              ? 'bg-rose-600 text-white border-rose-500 ring-2 ring-rose-300'
              : 'bg-white/95 dark:bg-slate-900/95 text-rose-600 dark:text-rose-400 border-gray-200/90 dark:border-slate-700/90 hover:bg-rose-50'
          }`}
          title="Follow Ambulance GPS"
        >
          <span>🎯</span>
          <span>{followDriver ? 'Following 🚑' : 'Follow 🚑'}</span>
        </button>
      )}

      {/* Fit Entire Route */}
      {route && route.length > 1 && (
        <button
          type="button"
          onClick={handleFitRoute}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/95 dark:bg-slate-900/95 text-blue-600 dark:text-blue-400 shadow-md border border-gray-200/90 dark:border-slate-700/90 hover:bg-blue-50 dark:hover:bg-slate-800 transition-all active:scale-95 cursor-pointer"
          title="Fit Active Road Route"
        >
          <span>🔄</span>
          <span>Fit Route</span>
        </button>
      )}

      {/* Map Tile Style Switcher */}
      <button
        type="button"
        onClick={toggleTile}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/95 dark:bg-slate-900/95 text-gray-700 dark:text-gray-300 shadow-md border border-gray-200/90 dark:border-slate-700/90 hover:bg-gray-50 dark:hover:bg-slate-800 transition-all active:scale-95 cursor-pointer"
        title="Change Map Style"
      >
        <span>{currentTile.icon}</span>
        <span>{currentTile.name}</span>
      </button>
    </div>
  );
}

// ── Map Click Listener to pick location ──
function MapClickHandler({ onLocationSelect }) {
  useMapEvents({
    click(e) {
      if (onLocationSelect) {
        onLocationSelect({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
  });
  return null;
}

export default function MapView({
  center = [23.8103, 90.4125], // Default: Dhaka
  zoom = 15,
  userLocation = null,
  ambulances = [],
  hospitals = [],
  driverLocation = null,
  hospitalLocation = null,
  route = null,
  completedRoute = null,
  liveEtaBadge = null,
  nextTurnBanner = null,
  phaseKey = '',
  onAmbulanceClick = null,
  onHospitalClick = null,
  onLocationSelect = null,
  className = '',
  height = '100%',
}) {
  const [tileStyle, setTileStyle] = useState('clean');
  const [followDriver, setFollowDriver] = useState(false);

  const effectiveUserLoc = userLocation && typeof userLocation.lat === 'number' && typeof userLocation.lng === 'number'
    ? userLocation
    : null;

  const activePlate = driverLocation?.vehicleNumber || 'DHA-4421';
  const activeDriverName = driverLocation?.driverName || 'Assigned Driver';
  const activeType = driverLocation?.type || 'Advanced';

  const userIcon = createUserIcon();
  const activeHospIcon = createHospitalIcon(
    hospitalLocation?.shortName || hospitalLocation?.name || 'Hospital ER',
    hospitalLocation?.distance ?? null,
    false
  );

  // Deduplicate standby nearby hospitals so selected hospital isn't drawn twice
  const filteredNearbyHospitals = (hospitals || []).filter((h) => {
    if (!h?.lat || !h?.lng) return false;
    if (hospitalLocation) {
      if (h.id && hospitalLocation.id && h.id === hospitalLocation.id) return false;
      const dLat = Math.abs(Number(h.lat) - Number(hospitalLocation.lat));
      const dLng = Math.abs(Number(h.lng) - Number(hospitalLocation.lng));
      if (dLat < 0.0006 && dLng < 0.0006) return false;
    }
    return true;
  });

  // Deduplicate standby nearby ambulances so the actively dispatched unit isn't drawn twice
  const filteredNearbyAmbulances = (ambulances || []).filter((amb) => {
    const aLat = amb.location?.lat ?? amb.lat;
    const aLng = amb.location?.lng ?? amb.lng;
    if (aLat == null || aLng == null) return false;
    if (driverLocation) {
      const vNum = (amb.vehicleNumber || '').toLowerCase();
      const actNum = activePlate.toLowerCase();
      if (vNum && actNum && (vNum === actNum || actNum.includes(vNum) || vNum.includes(actNum))) {
        return false;
      }
    }
    return true;
  });

  const isHospitalPhase = phaseKey?.toLowerCase().includes('hospital');
  const currentTile = MAP_TILES[tileStyle] || MAP_TILES.clean;

  return (
    <div className={`relative rounded-2xl overflow-hidden ${className}`} style={{ height, width: '100%' }}>
      {/* Dynamic Floating Navigation Route Badge + Live ETA Pill + Turn-by-Turn Cue */}
      {route && route.length > 1 && (
        <div className="absolute top-3 left-3 z-[1000] flex flex-col gap-1.5 pointer-events-none select-none max-w-[calc(100%-24px)]">
          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3.5 py-1.5 rounded-xl shadow-lg border border-gray-200/90 dark:border-slate-700/90 flex items-center gap-2 text-xs font-semibold max-w-full">
              {isHospitalPhase ? (
                <>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] font-black shadow-xs">🚑</span>
                    <span className="text-gray-900 dark:text-gray-100 font-bold">{activePlate} (Patient Onboard)</span>
                  </div>
                  <span className="text-emerald-500 font-bold shrink-0">➔</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-black shadow-xs shrink-0">🏥</span>
                    <span className="text-emerald-800 dark:text-emerald-300 font-bold truncate">
                      {hospitalLocation?.shortName || hospitalLocation?.name || 'Hospital ER'}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] font-black shadow-xs">🚑</span>
                    <span className="text-gray-900 dark:text-gray-100 font-bold">{activePlate}</span>
                  </div>
                  <span className="text-blue-500 font-bold shrink-0">➔</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-black shadow-xs shrink-0">📍</span>
                    <span className="text-blue-700 dark:text-blue-300 font-bold truncate">
                      {effectiveUserLoc?.label || 'Patient Pickup Point'}
                    </span>
                  </div>
                </>
              )}
            </div>

            {liveEtaBadge && (
              <div
                className={`px-3 py-1.5 rounded-xl shadow-lg text-xs font-extrabold text-white flex items-center gap-2 backdrop-blur-md border border-white/25 ${
                  isHospitalPhase ? 'bg-emerald-600/95' : 'bg-rose-600/95'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                <span>{liveEtaBadge.eta}</span>
                {liveEtaBadge.distance && (
                  <span className="text-white/85 font-semibold border-l border-white/30 pl-2">
                    {liveEtaBadge.distance}
                  </span>
                )}
                {typeof liveEtaBadge.speed === 'number' && liveEtaBadge.speed > 0 && (
                  <span className="hidden sm:inline text-white/90 font-mono text-[11px] border-l border-white/30 pl-2">
                    {liveEtaBadge.speed} km/h
                  </span>
                )}
              </div>
            )}
          </div>

          {nextTurnBanner && (
            <div className="self-start bg-slate-900/90 text-white backdrop-blur-md px-3 py-1.5 rounded-xl shadow-lg border border-white/15 flex items-center gap-2 text-[11px] font-bold max-w-[340px]">
              <span className="text-emerald-400 shrink-0">🧭</span>
              <span className="truncate">{nextTurnBanner}</span>
            </div>
          )}
        </div>
      )}

      <MapContainer
        center={center}
        zoom={zoom}
        zoomSnap={0.25}
        zoomDelta={0.5}
        style={{ width: '100%', height: '100%' }}
        zoomControl={false}
        attributionControl={false}
      >
        <TileLayer
          key={currentTile.id}
          url={currentTile.url}
          subdomains={currentTile.subdomains || 'abc'}
          attribution={currentTile.attribution}
          maxZoom={currentTile.maxZoom}
        />

        {/* Phase-Aware Close-Up Camera Bounds Fitter + Follow Mode */}
        <MapFitBounds
          userLocation={effectiveUserLoc}
          driverLocation={driverLocation}
          hospitalLocation={hospitalLocation}
          route={route}
          phaseKey={phaseKey}
          followDriver={followDriver}
        />

        {/* Reactive Center Controller for User Location / Card Selection */}
        <MapCenterController
          center={center}
          hasActiveRoute={Boolean(route && route.length > 1)}
        />

        {/* Floating In-Map Camera & Tile Controls */}
        <MapControls
          driverLocation={driverLocation}
          userLocation={effectiveUserLoc}
          hospitalLocation={hospitalLocation}
          route={route}
          tileStyle={tileStyle}
          onTileChange={setTileStyle}
          followDriver={followDriver}
          onToggleFollow={setFollowDriver}
        />

        {onLocationSelect && <MapClickHandler onLocationSelect={onLocationSelect} />}

        {/* Completed Breadcrumb Trail Behind Active Ambulance */}
        {completedRoute && completedRoute.length > 1 && (
          <Polyline
            key={`completed-${completedRoute.length}`}
            positions={completedRoute}
            pathOptions={{
              color: '#64748B',
              weight: 4,
              opacity: 0.55,
              dashArray: '4, 8',
              lineCap: 'round',
              lineJoin: 'round',
            }}
          />
        )}

        {/* Professional Multi-Layer Turn-by-Turn Road Route */}
        {route && route.length > 1 && (
          <>
            {/* 1. Ambient Drop Shadow Layer */}
            <Polyline
              key={`shadow-${route.length}-${route[0]?.[0]?.toFixed?.(3)}`}
              positions={route}
              pathOptions={{
                color: '#0F172A',
                weight: 10,
                opacity: 0.18,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            {/* 2. Casing Border (High Contrast) */}
            <Polyline
              key={`casing-${route.length}-${route[0]?.[0]?.toFixed?.(3)}`}
              positions={route}
              pathOptions={{
                color: isHospitalPhase ? '#047857' : '#1E40AF',
                weight: 7,
                opacity: 0.95,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            {/* 3. Core Highway Navigation Line */}
            <Polyline
              key={`core-${route.length}-${route[0]?.[0]?.toFixed?.(3)}`}
              positions={route}
              pathOptions={{
                color: isHospitalPhase ? '#10B981' : '#3B82F6',
                weight: 4.5,
                opacity: 1.0,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            {/* 4. Directional Highway Centerline Flow */}
            <Polyline
              key={`flow-${route.length}-${route[0]?.[0]?.toFixed?.(3)}`}
              positions={route}
              pathOptions={{
                color: '#FFFFFF',
                weight: 1.8,
                opacity: 0.85,
                dashArray: '8, 16',
                className: 'leaflet-route-flow',
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </>
        )}

        {/* User / Patient Pickup Location Marker (High Priority zIndex) */}
        {effectiveUserLoc && (
          <SmoothMarker
            position={[effectiveUserLoc.lat, effectiveUserLoc.lng]}
            icon={userIcon}
            duration={700}
            zIndexOffset={900}
          >
            <Popup>
              <div className="text-center p-1.5 min-w-[170px]">
                <p className="font-bold text-sm text-blue-600 flex items-center justify-center gap-1">
                  📍 {effectiveUserLoc.label || 'Patient Pickup'}
                </p>
                <p className="text-xs text-gray-500 font-mono mt-0.5">
                  {effectiveUserLoc.lat.toFixed(4)}, {effectiveUserLoc.lng.toFixed(4)}
                </p>
                <div className="mt-1 text-[11px] bg-blue-50 text-blue-700 py-0.5 px-2 rounded font-semibold">
                  Patient Pickup Spot
                </div>
              </div>
            </Popup>
          </SmoothMarker>
        )}

        {/* Active Destination Hospital ER Marker (Prominent Glowing Pin) */}
        {hospitalLocation && typeof hospitalLocation.lat === 'number' && typeof hospitalLocation.lng === 'number' && (
          <Marker
            position={[hospitalLocation.lat, hospitalLocation.lng]}
            icon={activeHospIcon}
            zIndexOffset={950}
          >
            <Popup>
              <div className="text-center p-1.5 min-w-[200px]">
                <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full mb-1">
                  Active ER Destination
                </span>
                <p className="font-bold text-sm text-emerald-800 flex items-center justify-center gap-1">
                  🏥 {hospitalLocation.name || 'Destination Hospital'}
                </p>
                <p className="text-xs text-gray-500 mt-0.5">{hospitalLocation.area || 'Emergency Department'}</p>
                {hospitalLocation.emergency && (
                  <p className="text-[11px] text-emerald-600 font-medium mt-1 bg-emerald-50 py-0.5 px-1.5 rounded">
                    {hospitalLocation.emergency}
                  </p>
                )}
                {hospitalLocation.hotline && (
                  <a
                    href={`tel:${hospitalLocation.hotline}`}
                    className="inline-block mt-2 text-xs font-bold bg-emerald-600 text-white px-2.5 py-1 rounded-lg hover:bg-emerald-700 transition-colors"
                  >
                    📞 ER Hotline: {hospitalLocation.hotline}
                  </a>
                )}
              </div>
            </Popup>
          </Marker>
        )}

        {/* Nearby Emergency Hospitals (Compact Clean Markers so Active Route Stays Clear) */}
        {filteredNearbyHospitals.map((h, i) => {
          const hospIconWithTag = createHospitalIcon(h.shortName || h.name, h.distance, true);
          return (
            <Marker
              key={h.id || h._id || `hosp-${i}`}
              position={[h.lat, h.lng]}
              icon={hospIconWithTag}
              zIndexOffset={150}
              eventHandlers={{
                click: () => onHospitalClick?.(h),
              }}
            >
              <Popup>
                <div className="text-center p-1.5 min-w-[210px]">
                  <p className="font-bold text-sm text-emerald-800 flex items-center justify-center gap-1">
                    🏥 {h.name || 'Emergency Hospital'}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">{h.area || 'Emergency Department'}</p>
                  {h.distance !== undefined && (
                    <div className="my-1.5 inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                      <span>📍 {h.distance} km away</span>
                      <span>•</span>
                      <span>~{h.estimatedTime || Math.round(h.distance * 3.2)} min</span>
                    </div>
                  )}
                  <div className="mt-2 flex flex-col gap-1.5">
                    {onHospitalClick ? (
                      <button
                        type="button"
                        onClick={() => onHospitalClick(h)}
                        className="w-full flex items-center justify-center gap-1 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white py-1.5 px-3 rounded-lg transition cursor-pointer"
                      >
                        🏥 Route Ambulance to This ER
                      </button>
                    ) : (
                      <a
                        href={`/request?destination=${encodeURIComponent(h.name)}&lat=${effectiveUserLoc?.lat || 23.8103}&lng=${effectiveUserLoc?.lng || 90.4125}&pickup=${encodeURIComponent(effectiveUserLoc?.label || '')}`}
                        className="flex items-center justify-center gap-1 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white py-1.5 px-3 rounded-lg transition shadow-xs"
                      >
                        🚑 Request Ambulance Here
                      </a>
                    )}
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}

        {/* Nearby Standby Ambulance Fleet (Compact Clean Markers) */}
        {filteredNearbyAmbulances.map((amb, i) => {
          const vNum = amb.vehicleNumber || `AMB-0${i + 1}`;
          const icon = createAmbulanceIcon(vNum, amb.type, Boolean(driverLocation));
          return (
            <Marker
              key={amb._id || amb.id || i}
              position={[
                amb.location?.lat || amb.lat || 23.81,
                amb.location?.lng || amb.lng || 90.41,
              ]}
              icon={icon}
              zIndexOffset={200}
              eventHandlers={{
                click: () => onAmbulanceClick?.(amb),
              }}
            >
              <Popup>
                <div className="text-sm">
                  <p className="font-bold text-gray-900">{vNum}</p>
                  <p className="text-red-600 font-medium text-xs">{amb.type || 'Standard'} Ambulance</p>
                  <p className="text-gray-500 text-xs mt-1">
                    Driver: {typeof amb.driver === 'object' ? (amb.driver?.name || amb.driver?.licenseNumber || 'Assigned Driver') : String(amb.driver || 'Assigned Driver')}
                  </p>
                  {amb.distance !== undefined && (
                    <p className="text-blue-600 font-semibold text-xs mt-0.5">📍 {amb.distance} km away</p>
                  )}
                  <div className="mt-2 pt-2 border-t border-gray-100 flex flex-col gap-1">
                    {onAmbulanceClick ? (
                      <button
                        type="button"
                        onClick={() => onAmbulanceClick(amb)}
                        className="w-full flex items-center justify-center gap-1 text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white py-1.5 px-3 rounded-lg transition shadow-xs cursor-pointer"
                      >
                        🚑 Dispatch This Ambulance
                      </button>
                    ) : (
                      <a
                        href={`/request?ambulanceType=${encodeURIComponent(amb.type || 'Basic')}&vehicle=${encodeURIComponent(vNum)}&lat=${effectiveUserLoc?.lat || 23.8103}&lng=${effectiveUserLoc?.lng || 90.4125}`}
                        className="w-full flex items-center justify-center gap-1 text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white py-1.5 px-3 rounded-lg transition shadow-xs text-center"
                      >
                        🚑 Request This Ambulance
                      </a>
                    )}
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}

        {/* Assigned Active Ambulance Live Marker (Top zIndex + 60fps Continuous Gliding + Live Heading Arrow) */}
        {driverLocation && typeof driverLocation.lat === 'number' && typeof driverLocation.lng === 'number' && (
          <SmoothMarker
            position={[driverLocation.lat, driverLocation.lng]}
            icon={createAmbulanceIcon(activePlate, activeType, false, driverLocation.heading ?? null)}
            duration={460}
            smoothLinear
            zIndexOffset={1000}
          >
            <Popup>
              <div className="text-center p-1.5 min-w-[190px]">
                <p className="font-bold text-sm text-red-600 flex items-center justify-center gap-1">
                  🚑 Active Dispatched Unit
                </p>
                <p className="text-xs text-gray-800 font-bold mt-0.5">
                  {activePlate} ({activeType})
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">Driver: {activeDriverName}</p>
                <p className="text-[11px] text-gray-400 font-mono mt-0.5">
                  {driverLocation.lat.toFixed(4)}, {driverLocation.lng.toFixed(4)}
                </p>
                <div className="mt-1.5 flex items-center justify-center gap-2 text-[11px]">
                  <span className="text-emerald-600 font-bold bg-emerald-50 px-1.5 py-0.5 rounded">
                    ⚡ {driverLocation.speed || 38} km/h
                  </span>
                  <span className="text-blue-600 font-bold bg-blue-50 px-1.5 py-0.5 rounded">
                    🟢 Live GPS
                  </span>
                </div>
              </div>
            </Popup>
          </SmoothMarker>
        )}
      </MapContainer>
    </div>
  );
}

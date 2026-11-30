'use client';
// src/components/ambulance/AmbulanceTypeSelector.jsx — Transparent Dual-Tier Pricing (General Base Fare vs Emergency SOS Priority)

import { CheckCircle2, Ambulance, HeartPulse, Activity, Snowflake } from 'lucide-react';

export const AMBULANCE_TYPES = [
  {
    id: 'Basic',
    label: 'Basic (BLS)',
    title: 'Basic Life Support',
    desc: 'Oxygen, stretcher & first aid',
    icon: Ambulance,
    iconBg: 'bg-blue-500/10 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 border-blue-200 dark:border-blue-800',
    accentBorder: 'border-blue-600 ring-4 ring-blue-500/10 shadow-md shadow-blue-500/10',
    generalPrice: 1000,
    emergencySurcharge: 300,
    emergencyPrice: 1300,
    generalEta: '12–18 min',
    emergencyEta: '3–5 min',
    tags: ['Oxygen', 'Stretcher', 'First Aid'],
  },
  {
    id: 'Advanced',
    label: 'Advanced (ALS)',
    title: 'Advanced Life Support',
    desc: 'Cardiac AED, paramedic & IV kit',
    icon: HeartPulse,
    iconBg: 'bg-rose-500/10 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400 border-rose-200 dark:border-rose-800',
    accentBorder: 'border-rose-600 ring-4 ring-rose-500/10 shadow-md shadow-rose-500/10',
    popular: true,
    generalPrice: 1800,
    emergencySurcharge: 500,
    emergencyPrice: 2300,
    generalEta: '12–18 min',
    emergencyEta: '4–6 min',
    tags: ['Paramedic', 'Cardiac AED', 'ALS Kit'],
  },
  {
    id: 'ICU',
    label: 'Mobile ICU',
    title: 'Intensive Critical Care',
    desc: 'Transport ventilator & CCU doctor',
    icon: Activity,
    iconBg: 'bg-purple-500/10 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400 border-purple-200 dark:border-purple-800',
    accentBorder: 'border-purple-600 ring-4 ring-purple-500/10 shadow-md shadow-purple-500/10',
    generalPrice: 3000,
    emergencySurcharge: 800,
    emergencyPrice: 3800,
    generalEta: '15–20 min',
    emergencyEta: '5–8 min',
    tags: ['Ventilator', 'CCU Doctor', 'Infusion'],
  },
  {
    id: 'Freezer',
    label: 'Freezing Mortuary',
    title: 'Freezing Mortuary Unit',
    desc: 'Sub-zero (-5°C to -15°C) transport',
    icon: Snowflake,
    iconBg: 'bg-slate-500/10 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700',
    accentBorder: 'border-slate-800 dark:border-slate-400 ring-4 ring-slate-500/10 shadow-md',
    generalPrice: 3500,
    emergencySurcharge: 500,
    emergencyPrice: 4000,
    generalEta: '15–25 min',
    emergencyEta: '8–12 min',
    tags: ['Sub-Zero', '24h Backup', 'Long-Haul'],
  },
];

export function normalizeAmbulanceType(raw = 'Advanced') {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('basic') || s === 'bls') return 'Basic';
  if (s.includes('icu')) return 'ICU';
  if (s.includes('freez') || s.includes('mortuary')) return 'Freezer';
  if (s.includes('adv') || s === 'als') return 'Advanced';
  return 'Advanced';
}

export function getFareBreakdown(ambulanceType = 'Basic', requestMode = 'emergency') {
  const normalized = normalizeAmbulanceType(ambulanceType);
  const found = AMBULANCE_TYPES.find((t) => t.id === normalized) || AMBULANCE_TYPES[0];
  const isEmergency = requestMode === 'emergency';
  return {
    baseFare: found.generalPrice,
    surcharge: isEmergency ? found.emergencySurcharge : 0,
    totalFare: isEmergency ? found.emergencyPrice : found.generalPrice,
    savings: found.emergencySurcharge,
    eta: isEmergency ? found.emergencyEta : found.generalEta,
  };
}

export function getEstimatedFare(ambulanceType = 'Basic', requestMode = 'emergency') {
  return getFareBreakdown(ambulanceType, requestMode).totalFare;
}

export default function AmbulanceTypeSelector({
  selected,
  onSelect,
  onChange,
  error,
  requestMode = 'emergency',
  nearbyCounts = null,
}) {
  const isEmergency = requestMode === 'emergency';
  const activeSelected = normalizeAmbulanceType(selected || 'Advanced');

  const handleSelect = (typeId) => {
    if (typeof onChange === 'function') onChange(typeId);
    if (typeof onSelect === 'function') onSelect(typeId);
  };

  return (
    <div className="space-y-3">
      {/* Clean 2x2 Grid with clear Emergency vs General price differentiation */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {AMBULANCE_TYPES.map((type) => {
          const isSelected = activeSelected === type.id;
          const fare = isEmergency ? type.emergencyPrice : type.generalPrice;
          const eta = isEmergency ? type.emergencyEta : type.generalEta;
          const availCount = nearbyCounts ? (nearbyCounts[type.id] ?? 2) : 2;
          const IconComp = type.icon;

          return (
            <button
              key={type.id}
              type="button"
              onClick={() => handleSelect(type.id)}
              className={`relative flex flex-col justify-between p-3.5 rounded-2xl border-2 transition-all duration-200 text-left cursor-pointer group active:scale-[0.98] ${
                isSelected
                  ? `bg-white dark:bg-slate-900 ${type.accentBorder}`
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 shadow-2xs'
              }`}
            >
              <div>
                {/* Top Row: Icon + Ready Pill + Checkmark */}
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 ${type.iconBg} transition-transform group-hover:scale-105`}>
                    <IconComp size={18} />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 whitespace-nowrap">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                      {availCount} Ready
                    </span>

                    {isSelected && (
                      <span className={`w-5 h-5 rounded-full text-white flex items-center justify-center shadow-xs shrink-0 ${isEmergency ? 'bg-rose-600' : 'bg-blue-600'}`}>
                        <CheckCircle2 size={13} />
                      </span>
                    )}
                  </div>
                </div>

                {/* Title & Subtitle */}
                <h4 className="font-extrabold text-sm text-slate-900 dark:text-white leading-tight">
                  {type.label}
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {type.desc}
                </p>

                {/* Price & Mode Tier Difference Badge */}
                <div className="mt-2.5 flex items-center justify-between gap-1.5">
                  <span className={`text-base font-black tracking-tight whitespace-nowrap ${isEmergency ? 'text-rose-700 dark:text-rose-400' : 'text-blue-700 dark:text-blue-400'}`}>
                    BDT {fare.toLocaleString()}
                  </span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                    isEmergency
                      ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900'
                      : 'text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-900'
                  }`}>
                    {isEmergency ? `⚡ ${eta}` : `🕒 ${eta}`}
                  </span>
                </div>

                {/* Clear Emergency vs General Fare Difference Indicator */}
                <div className="mt-1">
                  {isEmergency ? (
                    <span className="text-[10px] font-semibold text-rose-600/90 dark:text-rose-400">
                      Base {type.generalPrice.toLocaleString()} + {type.emergencySurcharge} SOS Priority
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      ✓ Base Rate (Save BDT {type.emergencySurcharge})
                    </span>
                  )}
                </div>
              </div>

              {/* Clean Feature Chips */}
              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap gap-1">
                {type.tags.map((tag) => (
                  <span
                    key={tag}
                    className="text-[9.5px] font-semibold bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded-md border border-slate-200/70 dark:border-slate-700/70"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>

      {error && (
        <p className="text-xs text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1 mt-1">
          <span>⚠</span>
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

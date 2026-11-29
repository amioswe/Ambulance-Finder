'use client';
// src/components/ambulance/AmbulanceTypeSelector.jsx — High-End Medical Vehicle Selection Component

import { CheckCircle2, Ambulance, HeartPulse, Activity, Zap, Shield } from 'lucide-react';

const types = [
  {
    id: 'Basic',
    label: 'Basic (BLS)',
    title: 'Basic Life Support',
    desc: 'Oxygen, stretcher & certified driver',
    icon: Ambulance,
    iconBg: 'bg-blue-500/10 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 border-blue-200 dark:border-blue-800',
    accentBorder: 'border-blue-600 ring-4 ring-blue-500/10 shadow-lg shadow-blue-500/10',
    generalPrice: 1000,
    emergencyPrice: 1500,
    generalEta: '12–18 min',
    emergencyEta: '3–5 min',
    tags: ['Oxygen Tank', 'Stretcher', 'First Aid'],
  },
  {
    id: 'Advanced',
    label: 'Advanced (ALS)',
    title: 'Advanced Life Support',
    desc: 'Cardiac monitor, paramedic & IV therapy',
    icon: HeartPulse,
    iconBg: 'bg-rose-500/10 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400 border-rose-200 dark:border-rose-800',
    accentBorder: 'border-rose-600 ring-4 ring-rose-500/10 shadow-lg shadow-rose-500/10',
    popular: true,
    generalPrice: 1500,
    emergencyPrice: 2250,
    generalEta: '10–15 min',
    emergencyEta: '3–5 min',
    tags: ['Paramedic', 'Cardiac Defib', 'ALS Kit'],
  },
  {
    id: 'ICU',
    label: 'Mobile ICU',
    title: 'Intensive Critical Care',
    desc: 'Transport ventilator, CCU doctor & infusion',
    icon: Activity,
    iconBg: 'bg-purple-500/10 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400 border-purple-200 dark:border-purple-800',
    accentBorder: 'border-purple-600 ring-4 ring-purple-500/10 shadow-lg shadow-purple-500/10',
    generalPrice: 4000,
    emergencyPrice: 6000,
    generalEta: '12–18 min',
    emergencyEta: '4–7 min',
    tags: ['Ventilator', 'Doctor Onboard', 'Syringe Pump'],
  },
];

export function getEstimatedFare(ambulanceType = 'Basic', requestMode = 'emergency') {
  const found = types.find((t) => t.id.toLowerCase() === String(ambulanceType).toLowerCase()) || types[0];
  return requestMode === 'emergency' ? found.emergencyPrice : found.generalPrice;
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

  const handleSelect = (typeId) => {
    if (typeof onChange === 'function') onChange(typeId);
    if (typeof onSelect === 'function') onSelect(typeId);
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {types.map((type) => {
          const isSelected = selected === type.id;
          const fare = isEmergency ? type.emergencyPrice : type.generalPrice;
          const eta = isEmergency ? type.emergencyEta : type.generalEta;
          const availCount = nearbyCounts ? nearbyCounts[type.id] ?? 2 : 2;
          const IconComp = type.icon;

          return (
            <button
              key={type.id}
              type="button"
              onClick={() => handleSelect(type.id)}
              className={`relative flex flex-col justify-between p-3.5 sm:p-4 rounded-2xl border-2 transition-all duration-200 text-left cursor-pointer group active:scale-[0.98] ${
                isSelected
                  ? `bg-white dark:bg-slate-900 ${type.accentBorder}`
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 shadow-xs'
              }`}
            >
              {/* Top Row: Icon + Nearby Status + Selected Checkmark */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center border ${type.iconBg} transition-transform group-hover:scale-105`}>
                    <IconComp size={18} />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                      {availCount} Ready
                    </span>

                    {isSelected && (
                      <span className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-xs">
                        <CheckCircle2 size={13} />
                      </span>
                    )}
                  </div>
                </div>

                {/* Title & Description */}
                <h4 className="font-extrabold text-sm text-slate-900 dark:text-white leading-tight">
                  {type.label}
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                  {type.desc}
                </p>

                {/* Price & Priority Pill */}
                <div className="mt-2.5 flex items-baseline justify-between gap-1">
                  <span className="text-base font-black text-slate-950 dark:text-white tracking-tight">
                    BDT {fare.toLocaleString()}
                  </span>
                  <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-1.5 py-0.5 rounded border border-rose-200 dark:border-rose-900">
                    ⚡ {eta}
                  </span>
                </div>
              </div>

              {/* Feature Chips */}
              <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap gap-1">
                {type.tags.map((tag) => (
                  <span
                    key={tag}
                    className="text-[9.5px] font-medium bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded-md border border-slate-200/60 dark:border-slate-700/60"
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

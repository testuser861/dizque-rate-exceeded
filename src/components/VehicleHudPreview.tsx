import React from 'react';
import type { VehicleBannerInfo } from '../game/types';

interface VehicleHudPreviewProps {
  banner: VehicleBannerInfo;
}

export const VehicleHudPreview: React.FC<VehicleHudPreviewProps> = ({ banner }) => {
  const { name, kind, color, accentColor, maxSpeedKmh } = banner;

  return (
    <div
      className="pointer-events-none rounded-md border border-amber-400/55 px-3 py-2 shadow-2xl flex items-center gap-2.5 min-w-[235px]"
      style={{ backgroundColor: 'rgba(11, 15, 20, 0.92)' }}
    >
      <svg
        viewBox="0 0 120 68"
        className="w-24 h-14 shrink-0"
        role="img"
        aria-label={name}
      >
        <ellipse cx="60" cy="56" rx="46" ry="7" fill="rgba(0,0,0,0.55)" />

        {kind === 'moto' ? (
          <g>
            <circle cx="32" cy="46" r="11" fill="#18181b" stroke="#cbd5e1" strokeWidth="2.5" />
            <circle cx="88" cy="46" r="11" fill="#18181b" stroke="#cbd5e1" strokeWidth="2.5" />
            <path d="M32 44 L54 32 L78 24 L88 44" stroke="#334155" strokeWidth="5" fill="none" strokeLinecap="round" />
            <path d="M44 26 L72 22 L84 30 L52 34 Z" fill={color} stroke="#0f172a" strokeWidth="1.5" />
            <line x1="74" y1="16" x2="84" y2="30" stroke="#e2e8f0" strokeWidth="3" strokeLinecap="round" />
            <circle cx="86" cy="28" r="4" fill="#fef08a" />
          </g>
        ) : kind === 'chiva' ? (
          <g>
            <rect x="14" y="14" width="90" height="34" rx="5" fill={color} stroke="#0f172a" strokeWidth="1.8" />
            <rect x="18" y="18" width="80" height="13" rx="2" fill="#0f172a" fillOpacity="0.85" />
            <rect x="14" y="34" width="90" height="6" fill={accentColor} />
            <rect x="26" y="10" width="64" height="4" rx="1" fill="#334155" />
            <circle cx="32" cy="50" r="8" fill="#171717" stroke="#cbd5e1" strokeWidth="2.5" />
            <circle cx="86" cy="50" r="8" fill="#171717" stroke="#cbd5e1" strokeWidth="2.5" />
          </g>
        ) : kind === 'suv' ? (
          <g>
            <path
              d="M14 45 L14 31 L24 20 L74 20 L86 30 L106 33 L106 45 Z"
              fill={color}
              stroke="#0f172a"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M27 23 L70 23 L81 31 L25 31 Z" fill="#0f172a" fillOpacity="0.85" />
            <rect x="28" y="17" width="40" height="3" fill="#334155" />
            <circle cx="11" cy="36" r="6" fill="#171717" />
            <circle cx="33" cy="48" r="8.5" fill="#171717" stroke="#cbd5e1" strokeWidth="2.5" />
            <circle cx="86" cy="48" r="8.5" fill="#171717" stroke="#cbd5e1" strokeWidth="2.5" />
          </g>
        ) : (
          <g>
            <path
              d="M12 46 L14 34 L34 22 L70 22 L86 32 L108 35 L108 46 Z"
              fill={kind === 'police' ? '#f8fafc' : color}
              stroke="#0f172a"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M36 24 L67 24 L80 32 L28 32 Z" fill="#0f172a" fillOpacity="0.85" />
            {kind === 'police' && (
              <>
                <rect x="14" y="36" width="92" height="5" fill={accentColor} />
                <rect x="46" y="18" width="8" height="4" fill="#ef4444" />
                <rect x="54" y="18" width="8" height="4" fill="#3b82f6" />
              </>
            )}
            {kind === 'taxi' && (
              <rect x="48" y="17" width="14" height="5" rx="1" fill="#fef08a" stroke="#111827" strokeWidth="1" />
            )}
            <rect x="103" y="36" width="5" height="4" fill="#fef08a" />
            <circle cx="32" cy="48" r="8" fill="#171717" stroke="#cbd5e1" strokeWidth="2.5" />
            <circle cx="87" cy="48" r="8" fill="#171717" stroke="#cbd5e1" strokeWidth="2.5" />
          </g>
        )}
      </svg>

      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
          Vehículo abordado
        </div>
        <div className="font-display text-xl font-bold text-[#f4f1ea] leading-tight truncate">
          {name}
        </div>
        <div className="mt-1 flex items-center gap-2">
          <div className="h-1.5 flex-1 rounded-sm bg-white/15 overflow-hidden">
            <div
              className="h-full bg-emerald-400"
              style={{ width: `${Math.min(100, Math.round((maxSpeedKmh / 155) * 100))}%` }}
            />
          </div>
          <span className="font-mono-num text-[10px] text-[#f4f1ea]/75">
            {maxSpeedKmh} km/h
          </span>
        </div>
      </div>
    </div>
  );
};

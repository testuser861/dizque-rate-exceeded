import React from 'react';
import type { WeaponId } from '../game/types';

export const MolotovIcon: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
    <path
      fill="#fb923c"
      d="M27.5 3.5c1.8 2.4 2.8 4.4 2.1 6.7-.4 1.3-1.6 2.2-2.8 2.2-1.5 0-2.7-1.1-2.7-2.6 0-1.6 1.2-3 3.4-6.3z"
    />
    <path fill="currentColor" d="M21 11.5h6l1.5 4.2h-9l1.5-4.2z" />
    <path
      fill="currentColor"
      d="M21.5 16h5v5.4c2.8 1.5 4.5 4 4.5 7.4V40c0 2.2-1.8 4-4 4h-6c-2.2 0-4-1.8-4-4V28.8c0-3.4 1.7-5.9 4.5-7.4V16z"
    />
  </svg>
);

export const GrenadeIcon: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
    {/* Safety pull ring */}
    <circle cx="15.5" cy="11.5" r="4" fill="none" stroke="#e2e8f0" strokeWidth="2.4" />
    {/* Fuse head & striker lever */}
    <path
      fill="#cbd5e1"
      d="M20.5 7.5h7v6h-7zM27.5 8.5h3.8c1.4 0 2.4 1 2.7 2.4l2.1 11.2-2.7.5-1.9-10.1h-4v-4z"
    />
    {/* Grenade ribbed body */}
    <rect x="14.5" y="15" width="18" height="27" rx="8.5" fill="currentColor" />
    {/* Fragmentation grid */}
    <path
      stroke="rgba(9,13,19,0.52)"
      strokeWidth="1.6"
      fill="none"
      d="M15.5 23h16M15 29h17M16 35h15M23.5 15.5v26"
    />
  </svg>
);

export const PistolIcon: React.FC<{ className?: string }> = ({ className = 'w-7 h-5' }) => (
  <svg viewBox="0 0 64 40" className={className} aria-hidden="true">
    <path
      fill="currentColor"
      d="M8 10h44c1.6 0 2.8 1.2 2.8 2.7v5.6c0 1.4-1.2 2.6-2.7 2.6H34l-1.4 3.4c-.4 1-1.3 1.7-2.4 1.7H27l-3.4 10.6c-.4 1.2-1.5 2-2.8 2H13.5c-1.7 0-2.9-1.6-2.4-3.2L15 21H10c-1.1 0-2-.9-2-2v-7c0-1.1.9-2 2-2zm22 10.5h3.2l1-2.5h-3.1l-1.1 2.5z"
    />
  </svg>
);

export const UnarmedIcon: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
    <path
      fill="currentColor"
      d="M15 21V11a2.5 2.5 0 0 1 5 0v8h1V9a2.5 2.5 0 0 1 5 0v10h1V11a2.5 2.5 0 0 1 5 0v9h1v-5a2.5 2.5 0 0 1 5 0v13.5c0 6.8-5.1 12.5-12 12.5h-2.5c-5.8 0-10.5-4.3-11.2-10l-1.2-9.5a2.4 2.4 0 0 1 4.7-.7L15 21z"
    />
  </svg>
);

export function renderWeaponIcon(weapon: WeaponId, className?: string): React.ReactNode {
  switch (weapon) {
    case 'pistol':
      return <PistolIcon className={className ?? 'w-7 h-4 text-amber-300'} />;
    case 'molotov':
      return <MolotovIcon className={className ?? 'w-5 h-5 text-orange-300'} />;
    case 'grenade':
      return <GrenadeIcon className={className ?? 'w-5 h-5 text-lime-400'} />;
    default:
      return <UnarmedIcon className={className ?? 'w-5 h-5 text-[#f4f1ea]/85'} />;
  }
}

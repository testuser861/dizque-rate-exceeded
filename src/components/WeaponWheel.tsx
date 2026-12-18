import React from 'react';
import { getGamepadLabels, type GamepadProfile } from '../game/gamepad';
import { GRENADE_MAX_AMMO, MOLOTOV_MAX_AMMO } from '../game/molotov';
import type { WeaponId } from '../game/types';
import { getWeaponSlotMeta } from '../game/weapons';
import { GrenadeIcon, MolotovIcon, PistolIcon, UnarmedIcon } from './WeaponIcons';

interface WeaponWheelProps {
  open: boolean;
  selectedWeapon: WeaponId;
  topSlotWeapon: 'molotov' | 'grenade';
  pointerDx: number;
  pointerDy: number;
  pistolAmmo: number;
  pistolMagSize: number;
  molotovAmmo?: number;
  molotovMaxAmmo?: number;
  grenadeAmmo?: number;
  grenadeMaxAmmo?: number;
  gamepadConnected?: boolean;
  gamepadProfile?: GamepadProfile;
  pcWheelKeyLabel?: string;
  gpWheelLabel?: string;
  onStepTopSlot?: () => void;
}

function buildRingSectorPath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number,
  gapPx = 3
): string {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const dOut = gapPx / rOuter;
  const dIn = gapPx / rInner;
  const a1O = sRad + dOut;
  const a2O = eRad - dOut;
  const a1I = sRad + dIn;
  const a2I = eRad - dIn;

  const x1O = cx + Math.cos(a1O) * rOuter;
  const y1O = cy + Math.sin(a1O) * rOuter;
  const x2O = cx + Math.cos(a2O) * rOuter;
  const y2O = cy + Math.sin(a2O) * rOuter;

  const x2I = cx + Math.cos(a2I) * rInner;
  const y2I = cy + Math.sin(a2I) * rInner;
  const x1I = cx + Math.cos(a1I) * rInner;
  const y1I = cy + Math.sin(a1I) * rInner;

  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1O.toFixed(1)} ${y1O.toFixed(1)} A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${x2O.toFixed(1)} ${y2O.toFixed(1)} L ${x2I.toFixed(1)} ${y2I.toFixed(1)} A ${rInner} ${rInner} 0 ${largeArc} 0 ${x1I.toFixed(1)} ${y1I.toFixed(1)} Z`;
}

const SECTOR_TOP_PATH = buildRingSectorPath(160, 160, 56, 138, -150, -30, 2.5);
const SECTOR_RIGHT_PATH = buildRingSectorPath(160, 160, 56, 138, -30, 90, 2.5);
const SECTOR_LEFT_PATH = buildRingSectorPath(160, 160, 56, 138, 90, 210, 2.5);

export const WeaponWheel: React.FC<WeaponWheelProps> = React.memo(({
  open,
  selectedWeapon,
  topSlotWeapon,
  pointerDx,
  pointerDy,
  pistolAmmo,
  pistolMagSize,
  molotovAmmo = MOLOTOV_MAX_AMMO,
  molotovMaxAmmo = MOLOTOV_MAX_AMMO,
  grenadeAmmo = GRENADE_MAX_AMMO,
  grenadeMaxAmmo = GRENADE_MAX_AMMO,
  gamepadConnected,
  gamepadProfile = 'xbox',
  pcWheelKeyLabel = 'Tab',
  gpWheelLabel,
  onStepTopSlot,
}) => {
  if (!open) return null;

  const gpLabels = gamepadConnected ? getGamepadLabels(gamepadProfile) : null;
  const activeMeta = getWeaponSlotMeta(selectedWeapon);

  const mag = Math.hypot(pointerDx, pointerDy);
  const dotRadius = mag > 4 ? Math.min(56, mag) : 0;
  const dotX = mag > 1 ? (pointerDx / mag) * dotRadius : 0;
  const dotY = mag > 1 ? (pointerDy / mag) * dotRadius : 0;

  const leftSelected = selectedWeapon === 'unarmed';
  const topSelected = selectedWeapon === 'molotov' || selectedWeapon === 'grenade';
  const rightSelected = selectedWeapon === 'pistol';
  const isGrenadeActive = topSlotWeapon === 'grenade';

  const resolvedGpLabel =
    gpWheelLabel ??
    (gamepadProfile === 'playstation' ? 'L1' : gamepadProfile === 'switch' ? 'L' : 'LB');
  const gpRbLabel =
    gamepadProfile === 'playstation' ? 'R1' : gamepadProfile === 'switch' ? 'R' : 'RB';

  const topFill = topSelected
    ? isGrenadeActive
      ? 'rgba(132, 204, 22, 0.24)'
      : 'rgba(249, 115, 22, 0.28)'
    : 'rgba(18, 25, 36, 0.92)';
  const topStroke = topSelected
    ? isGrenadeActive
      ? '#a3e635'
      : '#fb923c'
    : 'rgba(255, 255, 255, 0.16)';

  const hubStroke = topSelected
    ? isGrenadeActive
      ? 'rgba(163, 230, 53, 0.72)'
      : 'rgba(251, 146, 60, 0.7)'
    : 'rgba(245, 158, 11, 0.55)';

  return (
    <div
      data-testid="weapon-wheel"
      data-slowmo="true"
      className="fixed inset-0 z-30 pointer-events-none flex items-center justify-center"
      style={{ backgroundColor: 'rgba(6, 9, 14, 0.34)' }}
    >
      <div className="relative w-[348px] h-[348px] flex items-center justify-center select-none">
        {/* Radial SVG 3-Sector Wheel */}
        <svg viewBox="0 0 320 320" className="w-full h-full drop-shadow-2xl">
          <circle
            cx="160"
            cy="160"
            r="146"
            fill="rgba(9, 13, 19, 0.86)"
            stroke="rgba(255, 255, 255, 0.14)"
            strokeWidth="1.5"
          />

          {/* Top Sector: Throwables (Molotov / Grenade) (-150° to -30°) */}
          <path
            d={SECTOR_TOP_PATH}
            fill={topFill}
            stroke={topStroke}
            strokeWidth={topSelected ? '3' : '1.5'}
          />

          {/* Bottom-Right / East Sector: Pistol 9mm (-30° to +90°) */}
          <path
            d={SECTOR_RIGHT_PATH}
            fill={rightSelected ? 'rgba(245, 158, 11, 0.24)' : 'rgba(18, 25, 36, 0.92)'}
            stroke={rightSelected ? '#f59e0b' : 'rgba(255, 255, 255, 0.16)'}
            strokeWidth={rightSelected ? '3' : '1.5'}
          />

          {/* Bottom-Left / West Sector: Unarmed (+90° to +210°) */}
          <path
            d={SECTOR_LEFT_PATH}
            fill={leftSelected ? 'rgba(245, 158, 11, 0.24)' : 'rgba(18, 25, 36, 0.92)'}
            stroke={leftSelected ? '#f59e0b' : 'rgba(255, 255, 255, 0.16)'}
            strokeWidth={leftSelected ? '3' : '1.5'}
          />

          {/* Center hub */}
          <circle
            cx="160"
            cy="160"
            r="56"
            fill="rgba(8, 12, 18, 0.96)"
            stroke={hubStroke}
            strokeWidth="2"
          />

          {mag > 4 && (
            <circle
              cx={160 + dotX}
              cy={160 + dotY}
              r="5.5"
              fill={topSelected ? (isGrenadeActive ? '#a3e635' : '#fb923c') : '#fbbf24'}
              stroke="#080c12"
              strokeWidth="2"
            />
          )}
        </svg>

        {/* Top slot icon & label (Molotov / Granada sub-slot with 2 side arrows) */}
        <div
          data-testid="weapon-wheel-throwable-slot"
          className="absolute left-1/2 -translate-x-1/2 top-4 w-[134px] flex flex-col items-center text-center gap-0.5"
        >
          <div className="flex items-center justify-center gap-2">
            {/* Left arrow indicating multiple weapons in this slot */}
            <button
              type="button"
              tabIndex={-1}
              data-testid="wheel-throwable-prev"
              onClick={(e) => {
                e.stopPropagation();
                onStepTopSlot?.();
              }}
              className={`pointer-events-auto p-0.5 transition-transform active:scale-90 cursor-pointer ${
                topSelected
                  ? isGrenadeActive
                    ? 'text-lime-300'
                    : 'text-orange-300'
                  : 'text-[#f4f1ea]/55 hover:text-[#f4f1ea]'
              }`}
              aria-label="Explosivo anterior"
            >
              <svg viewBox="0 0 16 16" className="w-4 h-4">
                <path fill="currentColor" d="M10.5 2.5L4.5 8l6 5.5V2.5z" />
              </svg>
            </button>

            {isGrenadeActive ? (
              <GrenadeIcon
                className={`w-9 h-9 ${topSelected ? 'text-lime-400' : 'text-[#f4f1ea]/85'}`}
              />
            ) : (
              <MolotovIcon
                className={`w-9 h-9 ${topSelected ? 'text-orange-400' : 'text-[#f4f1ea]/85'}`}
              />
            )}

            {/* Right arrow indicating multiple weapons in this slot */}
            <button
              type="button"
              tabIndex={-1}
              data-testid="wheel-throwable-next"
              onClick={(e) => {
                e.stopPropagation();
                onStepTopSlot?.();
              }}
              className={`pointer-events-auto p-0.5 transition-transform active:scale-90 cursor-pointer ${
                topSelected
                  ? isGrenadeActive
                    ? 'text-lime-300'
                    : 'text-orange-300'
                  : 'text-[#f4f1ea]/55 hover:text-[#f4f1ea]'
              }`}
              aria-label="Siguiente explosivo"
            >
              <svg viewBox="0 0 16 16" className="w-4 h-4">
                <path fill="currentColor" d="M5.5 2.5L11.5 8l-6 5.5V2.5z" />
              </svg>
            </button>
          </div>

          <span
            className={`text-[11px] font-extrabold uppercase tracking-wider leading-tight ${
              topSelected
                ? isGrenadeActive
                  ? 'text-lime-300'
                  : 'text-orange-300'
                : 'text-[#f4f1ea]/85'
            }`}
          >
            {isGrenadeActive ? 'Granada' : 'Molotov'}
          </span>

          <div className="flex items-center gap-1.5 leading-none">
            <span
              className={`font-mono-num text-[10px] font-bold ${
                isGrenadeActive ? 'text-lime-200/85' : 'text-orange-200/85'
              }`}
            >
              {isGrenadeActive
                ? `${grenadeAmmo}/${grenadeMaxAmmo}`
                : `${molotovAmmo}/${molotovMaxAmmo}`}
            </span>
            <span className="text-[8px] font-bold uppercase tracking-wider px-1 py-0.2 rounded-sm border border-white/20 bg-white/10 text-[#f4f1ea]/80">
              {gpLabels ? gpRbLabel : 'Q/E'}
            </span>
          </div>

          {/* 2-item indicator dots */}
          <div className="flex items-center gap-1 mt-0.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                !isGrenadeActive ? 'bg-orange-400' : 'bg-white/25'
              }`}
            />
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isGrenadeActive ? 'bg-lime-400' : 'bg-white/25'
              }`}
            />
          </div>
        </div>

        {/* Left slot icon & label (Unarmed) */}
        <div className="absolute left-7 bottom-[74px] w-[94px] flex flex-col items-center text-center gap-1">
          <UnarmedIcon className={`w-9 h-9 ${leftSelected ? 'text-amber-400' : 'text-[#f4f1ea]/80'}`} />
          <span className={`text-[11px] font-extrabold uppercase tracking-wider ${leftSelected ? 'text-amber-300' : 'text-[#f4f1ea]/80'}`}>
            Sin arma
          </span>
        </div>

        {/* Right slot icon & label (Pistol 9mm) */}
        <div className="absolute right-7 bottom-[70px] w-[94px] flex flex-col items-center text-center gap-1">
          <PistolIcon className={`w-11 h-7 ${rightSelected ? 'text-amber-400' : 'text-[#f4f1ea]/85'}`} />
          <span className={`text-[11px] font-extrabold uppercase tracking-wider ${rightSelected ? 'text-amber-300' : 'text-[#f4f1ea]/85'}`}>
            Pistola 9mm
          </span>
          <span className="font-mono-num text-[10px] font-bold text-amber-200/80 leading-none">
            {pistolAmmo}/{pistolMagSize}
          </span>
        </div>

        {/* Center active weapon readout */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-16 pointer-events-none">
          <div
            className={`text-[10px] font-bold uppercase tracking-widest ${
              topSelected
                ? isGrenadeActive
                  ? 'text-lime-400'
                  : 'text-orange-400'
                : 'text-amber-400'
            }`}
          >
            {activeMeta.name}
          </div>
          <div className="mt-0.5 text-[10px] text-[#f4f1ea]/65 leading-tight max-w-[92px]">
            {activeMeta.id === 'pistol'
              ? `${pistolAmmo}/${pistolMagSize} balas`
              : activeMeta.id === 'molotov'
              ? `${molotovAmmo}/${molotovMaxAmmo} botellas`
              : activeMeta.id === 'grenade'
              ? `${grenadeAmmo}/${grenadeMaxAmmo} granadas`
              : 'Manos libres'}
          </div>
          <div className="mt-1 text-[8px] font-bold uppercase tracking-widest text-amber-300/75">
            Lento
          </div>
        </div>

        {/* Bottom instruction hint */}
        <div
          className="absolute -bottom-9 left-1/2 -translate-x-1/2 whitespace-nowrap px-3 py-1 rounded-sm border border-white/15 text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/85"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
        >
          {gpLabels
            ? `Suelta ${resolvedGpLabel} equipar · Stick Der elegir · ${gpRbLabel} cambiar explosivo`
            : `Mouse elegir · Rueda / Q / E cambiar explosivo · Suelta ${pcWheelKeyLabel}`}
        </div>
      </div>
    </div>
  );
});

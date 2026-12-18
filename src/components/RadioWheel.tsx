import React, { useState } from 'react';
import { Radio, VolumeX } from 'lucide-react';
import {
  getStationWheelAngleRad,
  RADIO_OFF_STATION_ID,
  type RadioWheelStationSlot,
} from '../game/radio';
import { getPreloadedCoverSrc } from '../game/radioPlayer';

interface RadioWheelProps {
  open: boolean;
  selectedStationId: string;
  pointerDx: number;
  pointerDy: number;
  stations: RadioWheelStationSlot[];
  gamepadConnected?: boolean;
  pcRadioKeyLabel?: string;
}

function describeSectorPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startRad: number,
  endRad: number
): string {
  const x1 = cx + Math.cos(startRad) * rOuter;
  const y1 = cy + Math.sin(startRad) * rOuter;
  const x2 = cx + Math.cos(endRad) * rOuter;
  const y2 = cy + Math.sin(endRad) * rOuter;
  const x3 = cx + Math.cos(endRad) * rInner;
  const y3 = cy + Math.sin(endRad) * rInner;
  const x4 = cx + Math.cos(startRad) * rInner;
  const y4 = cy + Math.sin(startRad) * rInner;
  const largeArc = endRad - startRad > Math.PI ? 1 : 0;
  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
    'Z',
  ].join(' ');
}

export const RadioWheel: React.FC<RadioWheelProps> = React.memo(({
  open,
  selectedStationId,
  pointerDx,
  pointerDy,
  stations,
  gamepadConnected,
  pcRadioKeyLabel = 'Q',
}) => {
  const [failedCovers, setFailedCovers] = useState<Record<string, true>>({});

  const selectedSlot =
    stations.find((s) => s.id === selectedStationId) ?? stations[0] ?? null;

  if (!open || !selectedSlot) return null;

  const mag = Math.hypot(pointerDx, pointerDy);
  const dotRadius = mag > 4 ? Math.min(34, mag * 0.42) : 0;
  const dotX = mag > 1 ? (pointerDx / mag) * dotRadius : 0;
  const dotY = mag > 1 ? (pointerDy / mag) * dotRadius : 0;

  const total = Math.max(1, stations.length);
  const halfSpan = Math.PI / total - 0.045;
  const isOffSlot = selectedSlot.id === RADIO_OFF_STATION_ID;
  const selectedCoverKey = selectedSlot.coverUrl ? `${selectedSlot.id}:${selectedSlot.coverUrl}` : '';
  const hasCover =
    !isOffSlot &&
    Boolean(selectedSlot.coverUrl) &&
    !failedCovers[selectedCoverKey];
  const trackLabel = isOffSlot ? 'Sin música' : selectedSlot.trackTitle ?? 'Sin pistas';

  return (
    <div
      data-testid="radio-wheel"
      data-slowmo="true"
      className="fixed inset-0 z-30 pointer-events-none flex flex-col items-center justify-center gap-2 select-none"
      style={{ backgroundColor: 'rgba(6, 9, 14, 0.40)' }}
    >
      {/* Compact Cash-and-Stars-sized active station/track readout */}
      <div
        data-testid="radio-wheel-card"
        className="w-[220px] rounded-sm border border-white/15 px-2.5 py-1.5 shadow-xl flex items-center gap-2.5"
        style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
      >
        <div
          data-testid="radio-cover-frame"
          className="relative w-10 h-10 shrink-0 rounded-sm overflow-hidden border border-white/15 flex items-center justify-center"
          style={{ backgroundColor: 'rgba(18, 25, 36, 0.95)' }}
        >
          {stations.map((slot) => {
            if (slot.id === RADIO_OFF_STATION_ID || !slot.coverUrl) return null;
            const coverKey = `${slot.id}:${slot.coverUrl}`;
            if (failedCovers[coverKey]) return null;
            const isSelected = slot.id === selectedSlot.id;
            const resolvedSrc = getPreloadedCoverSrc(slot.coverUrl) ?? slot.coverUrl;
            const altLabel = slot.trackTitle ?? slot.name;
            return (
              <img
                key={coverKey}
                src={resolvedSrc}
                alt={altLabel}
                width={40}
                height={40}
                loading="eager"
                decoding="sync"
                referrerPolicy="no-referrer"
                aria-hidden={!isSelected}
                onError={() =>
                  setFailedCovers((prev) =>
                    prev[coverKey] ? prev : { ...prev, [coverKey]: true }
                  )
                }
                className={`absolute inset-0 w-full h-full object-cover block ${
                  isSelected ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              />
            );
          })}
          {!hasCover &&
            (isOffSlot ? (
              <VolumeX className="relative z-10 w-4 h-4 text-rose-400/90" aria-hidden="true" />
            ) : (
              <Radio className="relative z-10 w-4 h-4 text-amber-400/85" aria-hidden="true" />
            ))}
        </div>

        <div className="min-w-0 flex-1">
          <div
            data-testid="radio-track-title"
            title={trackLabel}
            className="text-[11px] font-bold text-[#f4f1ea] leading-tight truncate"
          >
            {trackLabel}
          </div>
          <div
            data-testid="radio-station-name"
            className="mt-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-300 leading-none truncate"
          >
            {selectedSlot.name}
          </div>
        </div>
      </div>

      {/* Compact 3-sector radial wheel controlled by Right Stick / Mouse */}
      <div className="relative w-[208px] h-[208px] flex items-center justify-center">
        <svg viewBox="0 0 208 208" className="w-full h-full drop-shadow-2xl">
          <circle
            cx="104"
            cy="104"
            r="96"
            fill="rgba(9, 13, 19, 0.86)"
            stroke="rgba(255, 255, 255, 0.14)"
            strokeWidth="1.2"
          />

          {stations.map((slot, idx) => {
            const centerRad = getStationWheelAngleRad(idx, total);
            const active = slot.id === selectedSlot.id;
            const pathD = describeSectorPath(
              104,
              104,
              92,
              36,
              centerRad - halfSpan,
              centerRad + halfSpan
            );
            return (
              <path
                key={slot.id}
                d={pathD}
                fill={active ? 'rgba(245, 158, 11, 0.26)' : 'rgba(18, 25, 36, 0.92)'}
                stroke={active ? '#f59e0b' : 'rgba(255, 255, 255, 0.16)'}
                strokeWidth={active ? '2.4' : '1.2'}
              />
            );
          })}

          <circle
            cx="104"
            cy="104"
            r="34"
            fill="rgba(8, 12, 18, 0.96)"
            stroke="rgba(245, 158, 11, 0.55)"
            strokeWidth="1.6"
          />

          {mag > 4 && (
            <circle
              cx={104 + dotX}
              cy={104 + dotY}
              r="4.5"
              fill="#fbbf24"
              stroke="#080c12"
              strokeWidth="1.5"
            />
          )}
        </svg>

        {stations.map((slot, idx) => {
          const angle = getStationWheelAngleRad(idx, total);
          const labelRadius = 64;
          const x = 104 + Math.cos(angle) * labelRadius;
          const y = 104 + Math.sin(angle) * labelRadius;
          const active = slot.id === selectedSlot.id;
          const slotOff = slot.id === RADIO_OFF_STATION_ID;
          return (
            <div
              key={slot.id}
              data-testid={`radio-slot-${slot.id}`}
              data-selected={active ? 'true' : 'false'}
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center text-center pointer-events-none"
              style={{ left: `${x}px`, top: `${y}px` }}
            >
              {slotOff ? (
                <VolumeX
                  className={`w-3.5 h-3.5 ${active ? 'text-rose-300' : 'text-[#f4f1ea]/70'}`}
                  aria-hidden="true"
                />
              ) : (
                <Radio
                  className={`w-3.5 h-3.5 ${active ? 'text-amber-300' : 'text-[#f4f1ea]/70'}`}
                  aria-hidden="true"
                />
              )}
              <span
                className={`mt-0.5 text-[9px] font-extrabold uppercase tracking-wide leading-tight max-w-[54px] ${
                  active ? (slotOff ? 'text-rose-300' : 'text-amber-300') : 'text-[#f4f1ea]/80'
                }`}
              >
                {slot.name}
              </span>
            </div>
          );
        })}

        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
          <span className="text-[9px] font-bold uppercase tracking-widest text-amber-300 leading-none">
            Radio
          </span>
          <span className="mt-0.5 text-[8px] font-semibold uppercase tracking-wider text-[#f4f1ea]/60 leading-none">
            Lento
          </span>
        </div>
      </div>

      {/* Compact single-line control hint */}
      <div
        className="px-2.5 py-1 rounded-sm border border-white/15 text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/80 whitespace-nowrap"
        style={{ backgroundColor: 'rgba(9, 13, 19, 0.90)' }}
      >
        {gamepadConnected
          ? 'Stick Der elegir · Suelta D-Pad ←'
          : `Mouse elegir · Suelta [${pcRadioKeyLabel}]`}
      </div>
    </div>
  );
});

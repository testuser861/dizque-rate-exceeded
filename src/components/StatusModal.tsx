import React from 'react';
import {
  Clock,
  Compass,
  Crosshair,
  DollarSign,
  Home,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Play,
  RotateCcw,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import { getGamepadMenuHints } from '../game/gamepadMenu';
import type { HudSnapshot } from '../game/types';

interface StatusModalProps {
  hud: HudSnapshot;
  isFullscreen?: boolean;
  onResume: () => void;
  onOpenMap: () => void;
  onOpenSettings: () => void;
  onToggleFullscreen: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
}

export const StatusModal: React.FC<StatusModalProps> = ({
  hud,
  isFullscreen,
  onResume,
  onOpenMap,
  onOpenSettings,
  onToggleFullscreen,
  onRestart,
  onReturnTitle,
}) => {
  if (hud.phase !== 'paused' && hud.phase !== 'gameover') return null;

  const isGameOver = hud.phase === 'gameover';
  const titleText = isGameOver
    ? hud.endReason === 'busted'
      ? 'Arrestado en Caldas'
      : 'Fuera de combate'
    : 'Pausa';

  const subtitleText = isGameOver
    ? hud.endReason === 'busted'
      ? 'La patrulla cerró el perímetro urbano.'
      : 'Tu salud llegó a cero. Puedes volver a intentarlo desde el Parque Principal.'
    : 'Caldas, Antioquia · Zona Sur 1:1';

  const mins = Math.floor(hud.elapsedSec / 60);
  const secs = Math.floor(hud.elapsedSec % 60);
  const timeFormatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const gpHints = hud.gamepadConnected
    ? getGamepadMenuHints(hud.gamepadProfile ?? 'xbox')
    : null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(6, 9, 14, 0.82)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-heading"
    >
      <div
        data-gp-menu="status"
        className="w-full max-w-lg rounded-md border border-white/15 bg-[#0c1118] shadow-2xl overflow-hidden"
      >
        {/* Top Accent Header */}
        <div
          className={`px-6 pt-5 pb-4 border-b border-white/10 ${
            isGameOver ? 'bg-rose-950/35' : 'bg-[#090d13]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-amber-400">
            <span className="flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5" />
              <span>{hud.sectorName}</span>
            </span>
            <span className="text-[#f4f1ea]/55">
              {hud.weatherLabel} · {hud.altitudeM} m
            </span>
          </div>

          <h2
            id="modal-heading"
            className={`mt-1.5 font-display text-4xl font-extrabold uppercase tracking-wide leading-none ${
              isGameOver ? 'text-rose-400' : 'text-[#f8fafc]'
            }`}
          >
            {titleText}
          </h2>
          <p className="mt-1 text-xs text-[#f4f1ea]/70">{subtitleText}</p>
        </div>

        {/* Clean 4-Card Telemetry Strip */}
        <div className="grid grid-cols-4 gap-2 px-6 py-4 border-b border-white/10 bg-[#0f151e]">
          <div className="rounded-sm border border-white/10 bg-white/[0.03] px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/55">
              <DollarSign className="w-3 h-3 text-emerald-400" />
              <span>Efectivo</span>
            </div>
            <div className="mt-0.5 font-mono-num text-lg font-extrabold text-emerald-400 leading-tight">
              ${Math.round(hud.cash)}
            </div>
          </div>

          <div className="rounded-sm border border-white/10 bg-white/[0.03] px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/55">
              <Crosshair className="w-3 h-3 text-amber-400" />
              <span>Misiones</span>
            </div>
            <div className="mt-0.5 font-mono-num text-lg font-extrabold text-amber-400 leading-tight">
              {hud.completedMissionsCount}/5
            </div>
          </div>

          <div className="rounded-sm border border-white/10 bg-white/[0.03] px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/55">
              <ShieldAlert className="w-3 h-3 text-sky-400" />
              <span>Búsqueda</span>
            </div>
            <div className="mt-0.5 font-mono-num text-lg font-extrabold text-sky-300 leading-tight">
              {hud.wantedLevel} ★
            </div>
          </div>

          <div className="rounded-sm border border-white/10 bg-white/[0.03] px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/55">
              <Clock className="w-3 h-3 text-[#f4f1ea]/70" />
              <span>Tiempo</span>
            </div>
            <div className="mt-0.5 font-mono-num text-lg font-extrabold text-[#f4f1ea] leading-tight">
              {timeFormatted}
            </div>
          </div>
        </div>

        {/* Action Stack */}
        <div className="p-6 flex flex-col gap-2.5">
          {!isGameOver && (
            <button
              type="button"
              data-gp-default="true"
              onClick={(e) => {
                e.currentTarget.blur();
                onResume();
              }}
              className="w-full py-3 px-4 rounded-sm bg-amber-500 hover:bg-amber-400 text-[#080c12] font-display text-lg font-extrabold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Reanudar partida</span>
            </button>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            {!isGameOver && (
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onOpenMap();
                }}
                className="py-2.5 px-3.5 rounded-sm border border-white/15 bg-white/[0.04] hover:border-amber-400/70 hover:bg-white/[0.08] text-[#f4f1ea] font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <MapIcon className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Mapa 1:1</span>
              </button>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenSettings();
              }}
              className={`${
                isGameOver ? 'col-span-2' : ''
              } py-2.5 px-3.5 rounded-sm border border-white/15 bg-white/[0.04] hover:border-amber-400/70 hover:bg-white/[0.08] text-[#f4f1ea] font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer`}
            >
              <Sliders className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Opciones</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleFullscreen();
              }}
              className="py-2.5 px-3.5 rounded-sm border border-white/12 bg-white/[0.03] hover:border-white/30 text-[#f4f1ea]/90 font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Salir completa</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Pantalla comp.</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-start={isGameOver ? 'true' : undefined}
              data-gp-default={isGameOver ? 'true' : undefined}
              onClick={(e) => {
                e.currentTarget.blur();
                onRestart();
              }}
              className={`py-2.5 px-3.5 rounded-sm font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                isGameOver
                  ? 'bg-amber-500 hover:bg-amber-400 text-[#080c12] font-bold'
                  : 'border border-white/12 bg-white/[0.03] hover:border-white/30 text-[#f4f1ea]/90'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>{isGameOver ? 'Intentar de nuevo' : 'Reiniciar'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onReturnTitle();
            }}
            className="w-full py-2.5 px-4 rounded-sm border border-white/10 hover:border-rose-400/40 hover:bg-rose-500/10 text-[#f4f1ea]/75 hover:text-[#f4f1ea] text-xs font-semibold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Home className="w-3.5 h-3.5 shrink-0" />
            <span>Menú principal</span>
          </button>
        </div>

        {gpHints && (
          <div className="px-6 py-2.5 border-t border-white/10 bg-[#090d13] text-[10px] text-[#f4f1ea]/65 flex items-center justify-between gap-2 uppercase tracking-wider">
            <span>D-Pad / Stick: Navegar</span>
            <span>
              {gpHints.confirm}: Elegir {!isGameOver ? `· ${gpHints.back}: Reanudar` : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

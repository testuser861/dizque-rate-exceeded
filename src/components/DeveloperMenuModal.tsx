import React, { useState } from 'react';
import {
  Car,
  CloudRain,
  Compass,
  Feather,
  Moon,
  Shield,
  Sun,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  ALL_DEV_VEHICLE_OPTIONS,
  DEV_TELEPORT_SPOTS,
  type DevPedRoleOption,
  type DevTeleportSpot,
} from '../game/devTools';
import type { VehicleKind, WeatherType } from '../game/types';

export interface DeveloperMenuStateSnapshot {
  weather: WeatherType;
  solarHours: number;
  headlightsOn: boolean;
  noclip: boolean;
  noclipSpeed: number;
  godMode: boolean;
  wantedLevel: number;
  inVehicle: boolean;
  vehicleName: string | null;
  posX: number;
  posZ: number;
  posY: number;
}

interface DeveloperMenuModalProps {
  open: boolean;
  state: DeveloperMenuStateSnapshot;
  onClose: () => void;
  onSpawnVehicle: (kind: VehicleKind, autoBoard: boolean) => void;
  onRepairVehicle: () => void;
  onClearExtraVehicles: () => void;
  onSetWeather: (weather: WeatherType) => void;
  onSetSolarHours: (hours: number) => void;
  onToggleHeadlights: () => void;
  onSpawnNpcs: (role: DevPedRoleOption, count: number) => void;
  onClearExtraNpcs: () => void;
  onToggleNoclip: () => void;
  onSetNoclipSpeed: (mult: number) => void;
  onToggleGodMode: () => void;
  onHealFull: () => void;
  onAddCash: (amount: number) => void;
  onGiveAmmo: () => void;
  onSetWantedLevel: (level: number) => void;
  onTeleport: (spot: DevTeleportSpot) => void;
}

const WEATHER_CHOICES: ReadonlyArray<{ id: WeatherType; label: string }> = [
  { id: 'clear', label: 'Despejado' },
  { id: 'rain', label: 'Lluvia' },
  { id: 'storm', label: 'Tormenta' },
  { id: 'fog', label: 'Neblina' },
  { id: 'night', label: 'Noche' },
];

const PED_ROLE_CHOICES: ReadonlyArray<{ id: DevPedRoleOption; label: string }> = [
  { id: 'random', label: 'Aleatorio' },
  { id: 'citizen', label: 'Ciudadano' },
  { id: 'vendor', label: 'Vendedor' },
  { id: 'police', label: 'Policía' },
];

const NOCLIP_SPEEDS = [1, 2.5, 5];

function formatHourClock(hours: number): string {
  const norm = ((hours % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.floor((norm - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const DeveloperMenuModal: React.FC<DeveloperMenuModalProps> = ({
  open,
  state,
  onClose,
  onSpawnVehicle,
  onRepairVehicle,
  onClearExtraVehicles,
  onSetWeather,
  onSetSolarHours,
  onToggleHeadlights,
  onSpawnNpcs,
  onClearExtraNpcs,
  onToggleNoclip,
  onSetNoclipSpeed,
  onToggleGodMode,
  onHealFull,
  onAddCash,
  onGiveAmmo,
  onSetWantedLevel,
  onTeleport,
}) => {
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleKind>('sedan');
  const [autoBoard, setAutoBoard] = useState<boolean>(true);
  const [selectedPedRole, setSelectedPedRole] = useState<DevPedRoleOption>('random');

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Menú de Desarrollador"
    >
      <div
        className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-lg border border-amber-400/35 text-[#f4f1ea] shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'rgba(11, 15, 22, 0.97)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-2.5 border-b border-white/10">
          <div className="flex items-baseline gap-3 min-w-0">
            <h2 className="font-display text-lg font-extrabold tracking-tight text-amber-300 whitespace-nowrap">
              Menú de Desarrollador
            </h2>
            <span className="text-xs text-[#f4f1ea]/65 font-mono tabular-nums truncate">
              X {state.posX.toFixed(1)} · Z {state.posZ.toFixed(1)} · Y {state.posY.toFixed(1)} · {formatHourClock(state.solarHours)}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-[#f4f1ea]/55 whitespace-nowrap">Tecla Ñ para cerrar</span>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-[#f4f1ea] transition-colors cursor-pointer"
              aria-label="Cerrar menú developer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto p-4 space-y-4">
          {/* 1. Vehicles */}
          <section aria-labelledby="dev-vehicles-heading">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
              <div className="flex items-center gap-2">
                <Car className="w-4 h-4 text-amber-400 shrink-0" />
                <h3 id="dev-vehicles-heading" className="text-sm font-bold text-[#f4f1ea]">
                  Spawnear Vehículos
                </h3>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#f4f1ea]/80 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoBoard}
                  onChange={(e) => setAutoBoard(e.target.checked)}
                  className="accent-amber-400 w-4 h-4 cursor-pointer"
                />
                <span>Subirse automáticamente al spawnear</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
              {ALL_DEV_VEHICLE_OPTIONS.map((v) => {
                const active = selectedVehicle === v.kind;
                return (
                  <button
                    key={v.kind}
                    type="button"
                    onClick={() => {
                      setSelectedVehicle(v.kind);
                      onSpawnVehicle(v.kind, autoBoard);
                    }}
                    className={`text-left px-3.5 py-2.5 rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'border-amber-400/75 bg-amber-500/15 text-[#f4f1ea]'
                        : 'border-white/12 bg-white/[0.03] hover:bg-white/[0.08] text-[#f4f1ea]'
                    }`}
                  >
                    <div className="text-xs font-bold truncate">{v.name}</div>
                    <div className="mt-0.5 text-[11px] text-[#f4f1ea]/65 font-mono tabular-nums">
                      {v.maxSpeedKmh} km/h · {v.hp} HP
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onSpawnVehicle(selectedVehicle, autoBoard)}
                className="px-4 py-2 rounded-md bg-amber-500 hover:bg-amber-400 text-[#090d14] text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Spawnear seleccionado
              </button>
              <button
                type="button"
                onClick={onRepairVehicle}
                disabled={!state.inVehicle}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  state.inVehicle
                    ? 'border-white/15 bg-white/5 hover:bg-white/10 text-[#f4f1ea] cursor-pointer'
                    : 'border-white/10 bg-white/[0.02] text-[#f4f1ea]/35 cursor-not-allowed'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Reparar actual</span>
              </button>
              <button
                type="button"
                onClick={onClearExtraVehicles}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea]/85 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Limpiar vehículos spawneados
              </button>
            </div>
          </section>

          <hr className="border-white/10" />

          {/* 2. Weather & Day/Night */}
          <section aria-labelledby="dev-weather-heading">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <CloudRain className="w-4 h-4 text-amber-400 shrink-0" />
                <h3 id="dev-weather-heading" className="text-sm font-bold text-[#f4f1ea]">
                  Clima y Hora del Día
                </h3>
              </div>
              <button
                type="button"
                onClick={onToggleHeadlights}
                className={`px-3 py-1.5 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  state.headlightsOn
                    ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                    : 'border-white/15 bg-white/5 hover:bg-white/10 text-[#f4f1ea]/80'
                }`}
              >
                {state.headlightsOn ? 'Farolas: Encendidas' : 'Farolas: Apagadas'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-3">
              <button
                type="button"
                onClick={() => onSetSolarHours(12.5)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-amber-300/30 bg-amber-400/10 hover:bg-amber-400/20 text-xs font-semibold text-amber-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Hacer de Día</span>
              </button>
              <button
                type="button"
                onClick={() => onSetSolarHours(17.75)}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Atardecer
              </button>
              <button
                type="button"
                onClick={() => onSetSolarHours(22.5)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-semibold text-sky-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Hacer de Noche</span>
              </button>
              <button
                type="button"
                onClick={() => onSetSolarHours(6.2)}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Amanecer
              </button>
            </div>

            <div className="flex items-center gap-3 mb-3.5">
              <label htmlFor="dev-solar-slider" className="text-xs text-[#f4f1ea]/75 whitespace-nowrap">
                Hora solar
              </label>
              <input
                id="dev-solar-slider"
                type="range"
                min={0}
                max={23.9}
                step={0.1}
                value={state.solarHours}
                onChange={(e) => onSetSolarHours(parseFloat(e.target.value))}
                className="flex-1 accent-amber-400 cursor-pointer"
              />
              <span className="text-xs font-mono tabular-nums text-amber-300 w-12 text-right">
                {formatHourClock(state.solarHours)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {WEATHER_CHOICES.map((w) => {
                const active = state.weather === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onSetWeather(w.id)}
                    className={`px-3.5 py-2 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border-amber-400/75 bg-amber-500/20 text-amber-200'
                        : 'border-white/15 bg-white/5 hover:bg-white/10 text-[#f4f1ea]/85'
                    }`}
                  >
                    {w.label}
                  </button>
                );
              })}
            </div>
          </section>

          <hr className="border-white/10" />

          {/* 3. NPCs */}
          <section aria-labelledby="dev-npcs-heading">
            <div className="flex items-center gap-2 mb-3">
              <Users className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 id="dev-npcs-heading" className="text-sm font-bold text-[#f4f1ea]">
                Spawnear NPCs
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-1 rounded-md border border-white/12 bg-white/[0.03]">
                {PED_ROLE_CHOICES.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedPedRole(r.id)}
                    className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedPedRole === r.id
                        ? 'bg-amber-500 text-[#090d14]'
                        : 'text-[#f4f1ea]/75 hover:text-[#f4f1ea]'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onSpawnNpcs(selectedPedRole, 1)}
                className="px-4 py-2 rounded-md bg-amber-500 hover:bg-amber-400 text-[#090d14] text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Spawnear 1 NPC
              </button>
              <button
                type="button"
                onClick={() => onSpawnNpcs(selectedPedRole, 5)}
                className="px-4 py-2 rounded-md border border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Spawnear +5 NPCs
              </button>
              <button
                type="button"
                onClick={onClearExtraNpcs}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea]/85 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Limpiar NPCs spawneados
              </button>
            </div>
          </section>

          <hr className="border-white/10" />

          {/* 4. Noclip & Player Cheats */}
          <section aria-labelledby="dev-player-heading">
            <div className="flex items-center gap-2 mb-3">
              <Feather className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 id="dev-player-heading" className="text-sm font-bold text-[#f4f1ea]">
                Noclip, Jugador y Combate
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 mb-3">
              <button
                type="button"
                onClick={onToggleNoclip}
                className={`px-4 py-2 rounded-md border text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  state.noclip
                    ? 'border-emerald-400/80 bg-emerald-500/25 text-emerald-200'
                    : 'border-white/15 bg-white/5 hover:bg-white/10 text-[#f4f1ea]'
                }`}
              >
                {state.noclip ? 'Modo Noclip: Activo' : 'Activar Modo Noclip'}
              </button>

              <div className="inline-flex items-center gap-1 p-1 rounded-md border border-white/12 bg-white/[0.03]">
                <span className="px-2 text-[11px] text-[#f4f1ea]/65 whitespace-nowrap">Velocidad</span>
                {NOCLIP_SPEEDS.map((mult) => (
                  <button
                    key={mult}
                    type="button"
                    onClick={() => onSetNoclipSpeed(mult)}
                    className={`px-2.5 py-1 rounded text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer ${
                      state.noclipSpeed === mult
                        ? 'bg-amber-500 text-[#090d14]'
                        : 'text-[#f4f1ea]/75 hover:text-[#f4f1ea]'
                    }`}
                  >
                    {mult}x
                  </button>
                ))}
              </div>

              <span className="text-xs text-[#f4f1ea]/60">
                WASD volar · Espacio subir · Ctrl/C bajar · Shift turbo
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleGodMode}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  state.godMode
                    ? 'border-emerald-400/80 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/15 bg-white/5 hover:bg-white/10 text-[#f4f1ea]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>{state.godMode ? 'Modo Dios: Activo' : 'Modo Dios: Inactivo'}</span>
              </button>
              <button
                type="button"
                onClick={onHealFull}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Curar 100% + Stamina
              </button>
              <button
                type="button"
                onClick={() => onAddCash(5000)}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                +$5,000 COP
              </button>
              <button
                type="button"
                onClick={onGiveAmmo}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Pistola + Munición Full
              </button>
              <button
                type="button"
                onClick={() => onSetWantedLevel(0)}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Limpiar búsqueda (0★)
              </button>
              <button
                type="button"
                onClick={() => onSetWantedLevel(Math.min(5, state.wantedLevel + 1))}
                className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                +1★ Búsqueda ({state.wantedLevel}★)
              </button>
            </div>
          </section>

          <hr className="border-white/10" />

          {/* 5. Teleport */}
          <section aria-labelledby="dev-teleport-heading">
            <div className="flex items-center gap-2 mb-3">
              <Compass className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 id="dev-teleport-heading" className="text-sm font-bold text-[#f4f1ea]">
                Teletransporte Rápido
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {DEV_TELEPORT_SPOTS.map((spot) => (
                <button
                  key={spot.id}
                  type="button"
                  onClick={() => onTeleport(spot)}
                  className="px-3.5 py-2 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-[#f4f1ea] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {spot.label}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

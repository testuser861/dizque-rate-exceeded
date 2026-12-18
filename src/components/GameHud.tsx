import React from 'react';
import { Gamepad2, Navigation, X } from 'lucide-react';
import { getGamepadInputLabel, getGamepadLabels } from '../game/gamepad';
import {
  formatPcBindingLabel,
  getDefaultDisplaySettings,
  getDefaultGamepadControls,
  getDefaultPcControls,
  type DisplaySettings,
  type GamepadButtonBindings,
  type PcKeyBindings,
} from '../game/settings';
import type { HudSnapshot, SideMission } from '../game/types';
import { CaldasrottenMinimap, type CaldasrottenMinimapLiveState } from './CaldasrottenMinimap';
import { VehicleHudPreview } from './VehicleHudPreview';
import {
  GrenadeIcon,
  MolotovIcon,
  PistolIcon,
  UnarmedIcon,
  renderWeaponIcon,
} from './WeaponIcons';

interface GameHudProps {
  hud: HudSnapshot;
  missions: SideMission[];
  missionBoardOpen: boolean;
  minimapLiveRef: React.MutableRefObject<CaldasrottenMinimapLiveState>;
  showFpsCounter?: boolean;
  fpsReadout?: number;
  displaySettings?: DisplaySettings;
  pcBindings?: PcKeyBindings;
  gpBindings?: GamepadButtonBindings;
  onStartMission: (missionId: string) => void;
  onOpenMap: () => void;
  onClearWaypoint: () => void;
  onTriggerInteract: () => void;
  onTriggerMissionKey: () => void;
}

export const GameHud: React.FC<GameHudProps> = React.memo(({
  hud,
  missions,
  missionBoardOpen,
  minimapLiveRef,
  showFpsCounter,
  fpsReadout,
  displaySettings,
  pcBindings,
  gpBindings,
  onStartMission,
  onOpenMap,
  onClearWaypoint,
  onTriggerInteract,
  onTriggerMissionKey,
}) => {
  if (hud.phase === 'title') return null;

  const disp = displaySettings ?? getDefaultDisplaySettings();
  const pcKeys = pcBindings ?? getDefaultPcControls().bindings;
  const gpBtns = gpBindings ?? getDefaultGamepadControls().bindings;
  const gpProfile = hud.gamepadProfile ?? 'xbox';
  const gpLabels = hud.gamepadConnected ? getGamepadLabels(gpProfile) : null;

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const secondaryPct =
    hud.inVehicle && hud.vehicleMaxHp > 0
      ? Math.max(0, Math.min(100, (hud.vehicleHp / hud.vehicleMaxHp) * 100))
      : Math.max(0, Math.min(100, hud.stamina));
  const speedRatio = hud.inVehicle ? Math.max(0, Math.min(1, (hud.speedKmh - 75) / 70)) : 0;

  // Crosshair renders ONLY while actively aiming a weapon
  const showCrosshair =
    hud.phase === 'playing' &&
    hud.equippedWeapon === 'pistol' &&
    Boolean(hud.isAiming);
  const spreadPx = Math.round(4 + Math.min(18, (hud.crosshairSpread ?? 0) * 14));

  const hudScaleFactor =
    disp.hudScale === 'compact' ? 0.88 : disp.hudScale === 'large' ? 1.12 : 1.0;

  const badge = hud.quickWeaponBadge ?? null;

  const gpVehAimLbl = getGamepadInputLabel(gpBtns.vehicleAim, gpProfile);
  const gpVehFireLbl = getGamepadInputLabel(gpBtns.vehicleFire, gpProfile);
  const gpVehSwitchLbl = getGamepadInputLabel(gpBtns.vehicleWeaponSwitch, gpProfile);
  const gpFootAimLbl = getGamepadInputLabel(gpBtns.onFootAim, gpProfile);
  const gpFootFireLbl = getGamepadInputLabel(gpBtns.onFootFire, gpProfile);
  const gpWheelLbl = getGamepadInputLabel(gpBtns.weaponWheel, gpProfile);
  const gpRbLbl =
    gpProfile === 'playstation' ? 'R1' : gpProfile === 'switch' ? 'R' : 'RB';
  const gpBoardLbl = getGamepadInputLabel(gpBtns.boardVehicle, gpProfile);
  const gpMissionLbl = getGamepadInputLabel(gpBtns.mission, gpProfile);

  const pcInteractLbl = formatPcBindingLabel(pcKeys.interact);
  const pcMissionLbl = formatPcBindingLabel(pcKeys.mission);
  const pcAimLbl = formatPcBindingLabel(pcKeys.aim);
  const pcFireLbl = formatPcBindingLabel(pcKeys.fire);
  const pcWheelLbl = formatPcBindingLabel(pcKeys.weaponWheel);
  const pcQuickSwitchLbl = formatPcBindingLabel(pcKeys.quickWeaponSwitch);

  return (
    <div className="fixed inset-0 z-20 pointer-events-none">
      {showFpsCounter && (
        <div
          className="absolute top-3 left-3 px-2.5 py-1 rounded-sm border border-emerald-400/40 font-mono-num text-xs font-bold text-emerald-300 shadow"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.88)' }}
        >
          {Math.round(fpsReadout ?? 60)} FPS
        </div>
      )}

      {speedRatio > 0.04 && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-150"
          style={{
            opacity: speedRatio * 0.55,
            background:
              'radial-gradient(ellipse at center, rgba(0,0,0,0) 60%, rgba(245,158,11,0.16) 92%, rgba(245,158,11,0.28) 100%)',
          }}
        />
      )}

      {/* CENTER: 3rd-Person Weapon Crosshair (Aiming Only) + Independent Hitmarker */}
      {showCrosshair && (
        <div
          data-testid="weapon-crosshair"
          className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
        >
          <div className="w-1.5 h-1.5 rounded-full bg-amber-300 shadow-[0_0_4px_rgba(0,0,0,0.9)]" />
          <div
            className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ bottom: `${spreadPx + 2}px` }}
          />
          <div
            className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ top: `${spreadPx + 2}px` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ right: `${spreadPx + 2}px` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2 bg-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
            style={{ left: `${spreadPx + 2}px` }}
          />
        </div>
      )}

      {hud.phase === 'playing' && hud.hitMarkerActive && (
        <svg
          data-testid="weapon-hitmarker"
          viewBox="0 0 28 28"
          className={`fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 pointer-events-none ${
            hud.hitMarkerKill ? 'text-rose-500' : 'text-amber-300'
          }`}
        >
          <line x1="4" y1="4" x2="10" y2="10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="24" y1="4" x2="18" y2="10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="4" y1="24" x2="10" y2="18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="24" y1="24" x2="18" y2="18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      )}

      {badge && (
        <div
          data-testid="quick-weapon-badge"
          className="fixed left-1/2 top-[24%] -translate-x-1/2 flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-sm border border-white/15 shadow-xl pointer-events-none select-none transition-opacity duration-150"
          style={{
            backgroundColor: 'rgba(9, 13, 19, 0.82)',
            opacity: badge.progress01 < 0.2 ? Math.max(0.15, badge.progress01 * 5) : 1,
            transform: `scale(${hudScaleFactor})`,
          }}
          aria-label={`Arma seleccionada: ${
            badge.weapon === 'pistol'
              ? 'Pistola 9mm'
              : badge.weapon === 'molotov'
              ? 'Molotov'
              : badge.weapon === 'grenade'
              ? 'Granada'
              : 'Sin arma'
          }`}
        >
          {badge.weapon === 'pistol' ? (
            <PistolIcon className="w-7 h-4 text-amber-300 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          ) : badge.weapon === 'molotov' ? (
            <MolotovIcon className="w-5 h-5 text-orange-300 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          ) : badge.weapon === 'grenade' ? (
            <GrenadeIcon className="w-5 h-5 text-lime-400 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          ) : (
            <UnarmedIcon className="w-5 h-5 text-[#f4f1ea]/90 drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]" />
          )}
          <span className="text-[9px] font-bold uppercase tracking-wider text-[#f4f1ea]/90 leading-none">
            {badge.weapon === 'pistol'
              ? 'Pistola 9mm'
              : badge.weapon === 'molotov'
              ? 'Molotov'
              : badge.weapon === 'grenade'
              ? 'Granada'
              : 'Sin arma'}
          </span>
        </div>
      )}

      {/* TOP-CENTER: Transient Zone Banner + Active Mission / GPS Strip */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-md">
        {disp.showZoneBanners && hud.zoneBanner && (
          <div
            className="px-3.5 py-1 rounded-sm border border-amber-400/45 shadow-lg flex items-center gap-2"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.9)' }}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            <div className="text-xs font-bold uppercase tracking-wider text-[#f4f1ea] leading-tight">
              {hud.zoneBanner.title}
            </div>
            <span className="font-mono-num text-[10px] text-[#f4f1ea]/55">
              {hud.zoneBanner.altitudeM} m
            </span>
          </div>
        )}

        {hud.activeMission && (
          <div
            className="rounded-sm border-l-2 border-l-emerald-400 border border-white/15 px-3.5 py-2 shadow-lg"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-400 truncate">
                  {hud.activeMission.title} · +${hud.activeMission.rewardCash}
                </div>
                <div className="text-xs text-[#f4f1ea] truncate">
                  {hud.activeMission.objectiveText}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono-num text-sm font-bold text-amber-400">
                  {Math.round(hud.activeMission.distanceM)} m
                </div>
                <div className="font-mono-num text-[11px] text-[#f4f1ea]/75">
                  {Math.ceil(hud.activeMission.timeLeftSec)}s
                </div>
              </div>
            </div>
          </div>
        )}

        {hud.customWaypoint && (
          <div
            className="pointer-events-auto rounded-sm border-l-2 border-l-sky-400 border border-white/15 px-3 py-1.5 flex items-center gap-2.5 shadow-lg"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            <Navigation className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <div className="text-xs text-[#f4f1ea] truncate max-w-[190px]">
              GPS: <span className="font-semibold text-sky-300">{hud.customWaypoint.label}</span>
            </div>
            <span className="font-mono-num text-xs font-bold text-sky-300 shrink-0">
              {Math.round(hud.customWaypoint.distanceM)} m
            </span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onClearWaypoint();
              }}
              className="w-5 h-5 rounded hover:bg-white/10 flex items-center justify-center text-[#f4f1ea]/70 hover:text-white cursor-pointer"
              aria-label="Cancelar destino GPS"
              title="Cancelar ruta GPS"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {hud.toastText && !hud.activeMission && (
          <div
            className="rounded-sm border border-amber-400/45 px-3.5 py-1 text-xs font-semibold text-amber-200 max-w-[90vw] truncate shadow-md"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.9)' }}
          >
            {hud.toastText}
          </div>
        )}
      </div>

      {/* TOP-RIGHT: Cash + Wanted Stars + Controller Badge */}
      <div
        className="absolute top-3 right-3 flex flex-col items-end gap-2 origin-top-right"
        style={{ transform: `scale(${hudScaleFactor})` }}
      >
        <div
          className="rounded-sm border border-white/12 px-3 py-1.5 flex flex-col items-end shadow-lg"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.84)' }}
        >
          <div className="flex items-baseline gap-2.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#f4f1ea]/55 font-mono-num">
              {hud.completedMissionsCount}/5
            </span>
            <span className="font-mono-num text-2xl font-extrabold text-emerald-400 leading-none tracking-tight">
              ${Math.round(hud.cash)}
            </span>
          </div>

          <div
            className="mt-1 flex items-center gap-0.5"
            aria-label={`Nivel de búsqueda ${hud.wantedLevel} de 6`}
          >
            {[1, 2, 3, 4, 5, 6].map((star) => {
              const active = star <= hud.wantedLevel;
              const isPassive = hud.wantedState === 'passive';
              return (
                <svg
                  key={star}
                  viewBox="0 0 20 20"
                  className={`w-3.5 h-3.5 ${
                    active
                      ? isPassive
                        ? 'text-sky-400 fill-sky-400/40 stroke-sky-300'
                        : 'text-amber-400 fill-amber-400'
                      : 'text-white/15 fill-white/10'
                  }`}
                >
                  <path d="M10 1.5l2.55 5.17 5.7.83-4.12 4.02.97 5.68L10 14.52l-5.1 2.68.97-5.68L1.75 7.5l5.7-.83L10 1.5z" />
                </svg>
              );
            })}
          </div>
          {hud.wantedLevel > 0 && (
            <div
              className={`mt-1 text-[9px] font-extrabold uppercase tracking-wider font-mono-num ${
                hud.wantedState === 'passive'
                  ? 'text-sky-300'
                  : hud.wantedDispatching
                  ? 'text-amber-300'
                  : 'text-rose-400'
              }`}
            >
              {hud.wantedState === 'passive'
                ? `PASIVO · ${Math.max(1, Math.ceil(hud.wantedCooldownLeft))}s`
                : hud.wantedDispatching
                ? 'AVISO · DESPACHANDO'
                : 'PERSECUCIÓN'}
            </div>
          )}
        </div>

        {hud.wantedLevel > 0 && hud.wantedState === 'passive' && (
          <div
            data-testid="wanted-evasion-panel"
            className="w-[236px] px-2.5 py-2 rounded-sm border border-sky-400/50 shadow-lg"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            <div className="flex justify-between items-center text-[10px] font-bold uppercase text-sky-300">
              <span>Búsqueda pasiva</span>
              <span className="font-mono-num text-xs">
                {Math.max(1, Math.ceil(hud.wantedCooldownLeft))}s
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full bg-sky-950 overflow-hidden rounded-full">
              <div
                className="h-full bg-sky-400 transition-all duration-100"
                style={{ width: `${Math.round(hud.wantedEvadeProgress * 100)}%` }}
              />
            </div>
            <div className="mt-1 text-[9px] text-sky-200/80 leading-tight text-right">
              Evita que te vea una patrulla para perderlas
            </div>
          </div>
        )}

        {hud.gamepadConnected && (
          <div
            className="px-2 py-0.5 rounded-sm border border-emerald-400/40 text-[10px] font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.84)' }}
          >
            <Gamepad2 className="w-3 h-3 text-emerald-400" />
            <span>{hud.gamepadLabel ?? 'Control'}</span>
          </div>
        )}

        {/* Quick Mission Board Drawer */}
        {missionBoardOpen && (
          <div
            data-gp-menu="mission-board"
            className="pointer-events-auto w-72 rounded-sm border border-white/15 p-3.5 shadow-xl"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.95)' }}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-2.5">
              <span className="font-display text-lg font-bold tracking-wide uppercase text-[#f4f1ea]">
                Misiones
              </span>
              <span className="text-[11px] font-mono-num text-[#f4f1ea]/65">
                {hud.completedMissionsCount}/5
              </span>
            </div>
            <div className="flex flex-col gap-2 max-h-64 overflow-y-auto">
              {missions.map((m, idx) => (
                <div
                  key={m.id}
                  className="rounded-sm border border-white/10 p-2.5 bg-white/[0.03]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#f4f1ea] truncate">
                      {m.title}
                    </span>
                    <span className="font-mono-num text-xs font-bold text-emerald-400 shrink-0">
                      +${m.rewardCash}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#f4f1ea]/65 mt-0.5 truncate">
                    {m.targetName}
                  </div>
                  <div className="mt-2 flex justify-end">
                    {m.status === 'completed' ? (
                      <span className="text-[11px] font-semibold text-emerald-400">Completada</span>
                    ) : m.status === 'active' ? (
                      <span className="text-[11px] font-semibold text-amber-400">En curso</span>
                    ) : (
                      <button
                        type="button"
                        data-gp-default={idx === 0 ? 'true' : undefined}
                        onClick={(e) => {
                          e.currentTarget.blur();
                          onStartMission(m.id);
                        }}
                        className="px-2.5 py-1 rounded-sm bg-amber-500 hover:bg-amber-400 text-[#080c12] text-[11px] font-bold uppercase cursor-pointer"
                      >
                        Aceptar
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM-LEFT: Tactical Radar + Integrated Vitality Bars */}
      <div
        className="absolute bottom-3 left-3 flex flex-col items-start gap-1.5 pointer-events-auto origin-bottom-left"
        style={{ transform: `scale(${hudScaleFactor})` }}
      >
        <div
          className="px-2 py-0.5 rounded-sm border border-white/15 text-[11px] font-semibold text-[#f4f1ea] max-w-[252px] truncate flex items-center gap-1.5"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.88)' }}
        >
          <span className="text-amber-400 shrink-0">{hud.sectorName}</span>
          {hud.roadName &&
            !hud.roadName.toLowerCase().includes(hud.sectorName.toLowerCase()) && (
              <>
                <span className="text-white/30">·</span>
                <span className="text-[#f4f1ea]/80 truncate">{hud.roadName}</span>
              </>
            )}
        </div>

        <CaldasrottenMinimap liveStateRef={minimapLiveRef} onOpenFullMap={onOpenMap} />

        <div
          className="w-[252px] grid grid-cols-2 gap-1 p-1 rounded-sm border border-white/15"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
        >
          <div className="h-2 bg-white/10 overflow-hidden" title={`Salud ${Math.round(hud.hp)}`}>
            <div
              className={`h-full transition-all duration-150 ${
                hpPct < 30 ? 'bg-red-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${hpPct}%` }}
            />
          </div>
          <div
            className="h-2 bg-white/10 overflow-hidden"
            title={hud.inVehicle ? 'Integridad vehículo' : 'Resistencia'}
          >
            <div
              className={`h-full transition-all duration-100 ${
                hud.inVehicle
                  ? hud.vehicleOnFire || secondaryPct < 25
                    ? 'bg-orange-500'
                    : 'bg-sky-400'
                  : 'bg-amber-400'
              }`}
              style={{ width: `${secondaryPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* BOTTOM-RIGHT: Contextual Prompts & Speedometer */}
      <div
        className="absolute bottom-3 right-3 flex flex-col items-end gap-2 origin-bottom-right"
        style={{ transform: `scale(${hudScaleFactor})` }}
      >
        {hud.vehicleBanner && <VehicleHudPreview banner={hud.vehicleBanner} />}

        {disp.showControlHints && (hud.nearbyVehicleName || hud.inVehicle) && (
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onTriggerInteract();
            }}
            className="pointer-events-auto px-3 py-1.5 rounded-sm border border-amber-400/75 text-xs font-bold text-amber-300 cursor-pointer shadow-lg truncate"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            {hud.inVehicle
              ? `${gpLabels ? `[${pcInteractLbl} / ${gpBoardLbl}]` : `[${pcInteractLbl}]`} Bajar`
              : `${gpLabels ? `[${pcInteractLbl} / ${gpBoardLbl}]` : `[${pcInteractLbl}]`} ${hud.nearbyVehicleName}`}
          </button>
        )}

        {disp.showControlHints && hud.nearbyMissionTitle && !hud.activeMission && (
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onTriggerMissionKey();
            }}
            className="pointer-events-auto px-3 py-1.5 rounded-sm border border-emerald-400/75 text-xs font-bold text-emerald-300 cursor-pointer shadow-lg truncate"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
          >
            {`${gpLabels ? `[${pcMissionLbl} / ${gpMissionLbl}]` : `[${pcMissionLbl}]`} ${hud.nearbyMissionTitle}`}
          </button>
        )}

        {!hud.inVehicle && (
          <div
            data-testid="weapon-hud-badge"
            className="rounded-sm border border-white/15 px-3 py-1.5 text-right shadow-lg flex items-center gap-2.5"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.88)' }}
          >
            {!hud.swimming && (
              <div
                data-testid="weapon-hud-icon"
                className={`w-7 h-7 rounded-sm border flex items-center justify-center shrink-0 ${
                  hud.equippedWeapon === 'molotov'
                    ? 'border-orange-400/45 bg-orange-500/10'
                    : hud.equippedWeapon === 'grenade'
                    ? 'border-lime-400/45 bg-lime-500/10'
                    : hud.equippedWeapon === 'pistol'
                    ? 'border-amber-400/40 bg-amber-500/10'
                    : 'border-white/10 bg-white/5'
                }`}
              >
                {renderWeaponIcon(
                  hud.equippedWeapon ?? 'unarmed',
                  hud.equippedWeapon === 'pistol'
                    ? 'w-6 h-4 text-amber-300'
                    : hud.equippedWeapon === 'molotov'
                    ? 'w-5 h-5 text-orange-300'
                    : hud.equippedWeapon === 'grenade'
                    ? 'w-5 h-5 text-lime-400'
                    : 'w-4 h-4 text-[#f4f1ea]/80'
                )}
              </div>
            )}
            <div className="flex flex-col items-end">
              <span
                className={`text-[10px] font-extrabold uppercase tracking-wider ${
                  hud.equippedWeapon === 'molotov'
                    ? 'text-orange-300'
                    : hud.equippedWeapon === 'grenade'
                    ? 'text-lime-300'
                    : 'text-amber-300'
                }`}
              >
                {hud.swimming
                  ? 'Nadando'
                  : hud.equippedWeapon === 'pistol'
                  ? 'Pistola 9mm'
                  : hud.equippedWeapon === 'molotov'
                  ? 'Molotov'
                  : hud.equippedWeapon === 'grenade'
                  ? 'Granada'
                  : 'Sin arma'}
              </span>
              {disp.showControlHints && (
                <span className="text-[9px] font-semibold uppercase tracking-wider text-[#f4f1ea]/60">
                  {hud.swimming
                    ? 'WASD Nadar · Espacio Impulso'
                    : hud.isReloading
                    ? 'Recargando...'
                    : hud.equippedWeapon === 'pistol'
                    ? gpLabels
                      ? `${gpFootFireLbl} Disparar · ${gpFootAimLbl} Apuntar`
                      : `${pcFireLbl} Disparar · ${pcAimLbl} Apuntar`
                    : hud.equippedWeapon === 'molotov' || hud.equippedWeapon === 'grenade'
                    ? gpLabels
                      ? `${gpFootFireLbl} Lanzar · ${gpFootAimLbl} Arco · ${gpRbLbl} Cambiar`
                      : `${pcFireLbl} Lanzar · ${pcAimLbl} Arco · ${pcQuickSwitchLbl} Cambiar`
                    : gpLabels
                    ? `Mantén ${gpWheelLbl} · Rueda de armas`
                    : `Mantén ${pcWheelLbl} · Rueda de armas`}
                </span>
              )}
            </div>
            {!hud.swimming && hud.equippedWeapon === 'pistol' && (
              <span className="font-mono-num text-xl font-extrabold text-[#f8fafc] leading-none">
                {hud.pistolAmmo ?? 12}
                <span className="text-xs text-[#f4f1ea]/55">/{hud.pistolMagSize ?? 12}</span>
              </span>
            )}
            {!hud.swimming && hud.equippedWeapon === 'molotov' && (
              <span className="font-mono-num text-xl font-extrabold text-orange-300 leading-none">
                {hud.molotovAmmo ?? 6}
                <span className="text-xs text-[#f4f1ea]/55">/{hud.molotovMaxAmmo ?? 8}</span>
              </span>
            )}
            {!hud.swimming && hud.equippedWeapon === 'grenade' && (
              <span className="font-mono-num text-xl font-extrabold text-lime-300 leading-none">
                {hud.grenadeAmmo ?? 4}
                <span className="text-xs text-[#f4f1ea]/55">/{hud.grenadeMaxAmmo ?? 6}</span>
              </span>
            )}
          </div>
        )}

        {hud.inVehicle && hud.vehicleOnFire && (
          <div
            data-testid="vehicle-fire-alert"
            className="px-3 py-1.5 rounded-sm border border-orange-500/80 text-xs font-extrabold uppercase tracking-wider text-orange-300 shadow-lg animate-pulse"
            style={{ backgroundColor: 'rgba(42, 14, 6, 0.92)' }}
          >
            {`¡VEHÍCULO EN LLAMAS! SAL EN ${Math.max(1, Math.ceil(hud.vehicleFireTimeLeft ?? 5))}s`}
          </div>
        )}

        {hud.inVehicle && (
          <div
            className="rounded-sm border border-white/15 px-3.5 py-2 text-right min-w-[186px] shadow-lg"
            style={{ backgroundColor: 'rgba(9, 13, 19, 0.9)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-amber-300 truncate max-w-[120px]">
                {hud.vehicleName}
              </span>
              {hud.vehicleOnFire ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-orange-500/25 text-orange-300 border border-orange-400/60">
                  EN LLAMAS
                </span>
              ) : hud.vehicleWaterDamaged ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-cyan-500/20 text-cyan-200 border border-cyan-400/50">
                  AHOGADO
                </span>
              ) : hud.motoWheelie ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  CABALLITO
                </span>
              ) : hud.motoStoppie ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-sky-500/20 text-sky-300 border border-sky-400/40">
                  INVERTIDO
                </span>
              ) : hud.motoTuck ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-cyan-500/20 text-cyan-300 border border-cyan-400/40">
                  AERO
                </span>
              ) : hud.vehicleDrifting ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-amber-500/20 text-amber-300 border border-amber-400/40">
                  DRIFT
                </span>
              ) : hud.vehicleHandbraking ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-red-500/20 text-red-300 border border-red-400/40">
                  F. MANO
                </span>
              ) : hud.vehicleBraking ? (
                <span className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-red-500/20 text-red-300 border border-red-400/40">
                  FRENO
                </span>
              ) : null}
            </div>
            <div className="flex items-baseline justify-end gap-2 mt-0.5">
              <span className="font-mono-num text-3xl font-extrabold text-[#f8fafc] leading-none">
                {Math.round(hud.speedKmh)}
              </span>
              <span className="text-[10px] font-bold text-[#f4f1ea]/60">KM/H</span>
              <span className="font-mono-num text-xs font-extrabold px-1.5 py-0.5 rounded-sm bg-white/10 text-amber-300 leading-none">
                {hud.vehicleGear === 0 ? 'R' : hud.vehicleGear ?? 1}
              </span>
            </div>
            <div className="mt-1.5 h-1 w-full bg-white/10 overflow-hidden rounded-full">
              <div
                className={`h-full transition-all duration-75 ${
                  (hud.vehicleRpmNorm ?? 0) > 0.84 ? 'bg-red-500' : 'bg-amber-400'
                }`}
                style={{
                  width: `${Math.round(
                    Math.max(8, Math.min(100, (hud.vehicleRpmNorm ?? 0.18) * 100))
                  )}%`,
                }}
              />
            </div>
            {disp.showControlHints && (
              <div className="mt-1.5 pt-1 border-t border-white/10 flex items-center justify-between gap-2 text-[9px] font-semibold uppercase tracking-wider text-[#f4f1ea]/65">
                <span
                  className={`flex items-center gap-1 ${
                    hud.equippedWeapon === 'molotov'
                      ? 'text-orange-300'
                      : hud.equippedWeapon === 'grenade'
                      ? 'text-lime-300'
                      : hud.equippedWeapon === 'pistol'
                      ? 'text-amber-300'
                      : ''
                  }`}
                >
                  {hud.equippedWeapon === 'molotov' && <MolotovIcon className="w-3 h-3 shrink-0" />}
                  {hud.equippedWeapon === 'grenade' && <GrenadeIcon className="w-3 h-3 shrink-0" />}
                  {hud.equippedWeapon === 'pistol'
                    ? `9mm ${hud.pistolAmmo ?? 12}/${hud.pistolMagSize ?? 12}`
                    : hud.equippedWeapon === 'molotov'
                    ? `Molotov ${hud.molotovAmmo ?? 6}/${hud.molotovMaxAmmo ?? 8}`
                    : hud.equippedWeapon === 'grenade'
                    ? `Granada ${hud.grenadeAmmo ?? 4}/${hud.grenadeMaxAmmo ?? 6}`
                    : hud.isMoto
                    ? gpLabels
                      ? 'Stick ↓↑ Caballito/Aero'
                      : '↓↑ / Ctrl·Shift Moto'
                    : 'Sin arma'}
                </span>
                <span className="truncate">
                  {gpLabels
                    ? hud.equippedWeapon !== 'unarmed'
                      ? `${gpVehAimLbl}/${gpVehFireLbl} · ${gpVehSwitchLbl} Arma`
                      : `${gpVehSwitchLbl} Arma`
                    : hud.equippedWeapon !== 'unarmed'
                    ? `${pcAimLbl}/${pcFireLbl} · ${pcKeys.quickWeaponSwitch !== 'none' ? pcQuickSwitchLbl : pcWheelLbl} Arma`
                    : `${pcKeys.quickWeaponSwitch !== 'none' ? `${pcWheelLbl}/${pcQuickSwitchLbl}` : pcWheelLbl} Arma`}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

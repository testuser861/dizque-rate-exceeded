import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createOutdoorEnvironmentCubemaps } from '../game3d/environmentCubemap3d';
import { GameAudio, computeSirenSpatialMix } from '../game/audio';
import {
  CALDAS_CENTER,
  CALDAS_OFFLINE_PLACES,
  CALDAS_URBAN_BOUNDS,
  elevationMetersAtXZ,
  findNearestRoadNode,
  findShortestRoadPath,
  getRoadNameAtXZ,
  getSectorName,
  getSurfaceAtXZ,
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZ,
  groundHeightAtXZ,
  haversineMeters,
  latLngToMetersXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  surfaceHeightAtXZ,
} from '../game/geo';
import {
  computeDualHeadlightPosesInPlace,
  computeIndependentWheelAndChassisPoseInPlace,
  computeTaillightEmitterPosesInPlace,
  computeWheelVisualHubY,
  createDualHeadlightEmitterSetScratch,
  createIndependentVehiclePoseScratch,
  createTaillightEmitterSetScratch,
  getVehicleChassisSpec,
  getVehicleHullBounds,
} from '../game/vehicleSuspension';
import {
  activateMission,
  buildMissionsFromAnchors,
  consumeRouteProgress,
  findNearestAvailableMission,
  stepActiveMission,
} from '../game/missions';
import {
  exitVehicle,
  findNearestStealableVehicle,
  findOutOfViewPoliceSpawn,
  normalizeAngle,
  pushPointOutOfWorld,
  resolveCollisions,
  stepPedestrians,
  stepPlayerOnFoot,
  stepPoliceDisembark,
  stepPolicePursuitAndEscape,
  stepTrafficAI,
  stepVehiclePhysics,
  stepWantedDecay,
} from '../game/physics';
import {
  createSpeechBubblePool,
  selectVisibleSpeechBubbles,
  triggerAimedWeaponPanic,
  type SpeechBubbleCandidate,
} from '../game/pedDialogue';
import { triggerMotoCrashEjection } from '../game/vehicleImpactPhysics';
import { computeGamepadMotoPitchInput } from '../game/motoPhysics';
import { triggerRagdoll } from '../game/ragdollPhysics';
import {
  createInitialTrafficSignalPoles,
  stepTrafficSignalPoles,
  stepVehicleTrafficPoleCollisions,
  type TrafficSignalPole,
} from '../game/trafficSignalPoles';
import {
  startHijackSequence,
  stepHijackSequence,
  type HijackSequenceState,
} from '../game/hijack';
import {
  canPlayerBoardVehicle,
  startVehicleApproach,
  stepVehicleApproach,
  type VehicleApproachState,
} from '../game/vehicleApproach';
import { resetVehiclePanelDamage } from '../game/vehiclePanelDamage';
import {
  startVehicleExit,
  stepVehicleExitSequence,
  type VehicleExitSequenceState,
} from '../game/vehicleExit';
import {
  findArrestingOfficerInReach,
  startPoliceArrestSequence,
  stepPoliceArrestSequence,
  type PoliceArrestSequenceState,
} from '../game/policeArrest';
import {
  stepBurningVehicles,
  VEHICLE_FIRE_DURATION_SEC,
} from '../game/vehicleFireExplosion';
import type {
  CaldasPlace,
  CameraPreset,
  CustomWaypoint,
  DrivingSurface,
  GamePhase,
  HudSnapshot,
  InputSnapshot,
  LatLng,
  Pedestrian,
  PlayerState,
  SideMission,
  Vehicle,
  VehicleBannerInfo,
  WeaponId,
  WeatherState,
  WeatherType,
  ZoneBannerInfo,
} from '../game/types';
import { createInitialWeather, cycleWeather, getWeatherModifiers, stepWeather, WEATHER_LABELS } from '../game/weather';
import {
  createInitialPedestrians,
  createInitialPlayer,
  createInitialVehicles,
  PLAYER_MAX_HP,
  VEHICLE_SPECS,
} from '../game/worldInit';
import {
  createChaseCameraState,
  createExplosionCameraFeedback,
  stepChaseCamera,
  stepExplosionCameraFeedback,
  triggerExplosionCameraFeedback,
  type ChaseCameraState,
  type ExplosionCameraFeedbackState,
} from '../game/camera';
import {
  computeVehicleSurfaceRumble,
  createGamepadEdgeTracker,
  decodeGamepad,
  detectGamepadProfile,
  getGamepadDisplayName,
  getGamepadInputLabel,
  isGamepadInputEdge,
  isGamepadInputHeld,
  isGamepadLiveInput,
  selectActiveGamepad,
  shouldAllowGamepadRumble,
  stepGamepadEdges,
  triggerGamepadRumble,
  type GamepadProfile,
} from '../game/gamepad';
import {
  applyGamepadMenuEventToDom,
  clearGamepadMenuFocus,
  createGamepadMenuRepeater,
  ensureDefaultGamepadFocus,
  stepGamepadMenuNav,
} from '../game/gamepadMenu';
import {
  GRENADE_INITIAL_AMMO,
  GRENADE_MAX_AMMO,
  GRENADE_THROW_COOLDOWN_SEC,
  MOLOTOV_INITIAL_AMMO,
  MOLOTOV_MAX_AMMO,
  MOLOTOV_THROW_COOLDOWN_SEC,
  computeMolotovThrowLaunch,
  createMolotovArcPreviewScratch,
  sampleMolotovTrajectoryArcInPlace,
  spawnMolotovProjectile,
  stepMolotovSystem,
  type MolotovArcPreview,
  type MolotovFireZone,
  type MolotovProjectile,
  type ThrowableKind,
} from '../game/molotov';
import {
  PISTOL_COOLDOWN_SEC,
  PISTOL_MAG_SIZE,
  PISTOL_MAX_RANGE_M,
  PISTOL_RELOAD_SEC,
  QUICK_WEAPON_BADGE_SEC,
  applyUnarmedMeleeAttack,
  applyWeaponShotImpact,
  castWeaponRay,
  computeGameplayTimeScale,
  cycleNextWeapon,
  isThrowableWeapon,
  resolveHipFireShot,
  selectWeaponFromWheelVector,
  toggleThrowableWeapon,
  type ScreenCameraBasis,
} from '../game/weapons';
import {
  applyCharacterAimPose,
  applyCharacterEuphoriaPose,
  applyCharacterExitPose,
  applyCharacterHijackPose,
  applyCharacterKnockdownPose,
  applyCharacterMolotovPose,
  applyCharacterPoliceArrestPose,
  applyCharacterRagdollPose,
  applyCharacterSeatedPose,
  applyCharacterSwimPose,
  applyEjectedDriverPose,
  createCharacterGroup,
  resetCharacterStandingPose,
  setCharacterLodAndShadow,
  setVehicleLodAndShadow,
  updateVehicleDamageVisuals,
  updateVehicleWindowVisuals,
  type CharacterRig,
  type VehicleRig,
} from '../game3d/models3d';
import { computeCharacterAimAnglesFromLocalTargetInPlace } from '../game/aiming';
import {
  CharacterRigPool,
  VehicleRigPool,
  disposeActiveCharacterRig,
  disposeActiveVehicleRig,
} from '../game3d/rigPool';
import { detectTextureCompressionCaps } from '../game3d/textureCompression';
import {
  computeEffectiveBudgets,
  getDefaultGraphicsSettings,
  loadGraphicsSettings,
  saveGraphicsSettings,
  type EffectiveRenderBudgets,
  type GraphicsSettings,
  type PerformanceTelemetry,
} from '../game/graphicsSettings';
import {
  formatPcBindingLabel,
  getDefaultAudioSettings,
  getDefaultDisplaySettings,
  getDefaultGamepadControls,
  getDefaultPcControls,
  loadAudioSettings,
  loadDisplaySettings,
  loadGamepadControls,
  loadPcControls,
  saveAudioSettings,
  saveDisplaySettings,
  saveGamepadControls,
  savePcControls,
  type AudioSettings,
  type DisplaySettings,
  type GamepadControlsSettings,
  type PcActionId,
  type PcControlsSettings,
} from '../game/settings';
import { syncWorldPopulationBubble } from '../game/populationStreaming';
import { createBulletDecalPool3D, type BulletDecalPool3D } from '../game3d/bulletDecals3d';
import { DynamicLightPool3D } from '../game3d/dynamicLights3d';
import { FireFx3D } from '../game3d/fireFx3d';
import { ParticlePool3D } from '../game3d/particles3d';
import { PuddleField3D } from '../game3d/puddles3d';
import { createWeather3DRig, type Weather3DRig } from '../game3d/weather3d';
import { createCaldasWorldProps3D, type WorldProps3D } from '../game3d/worldProps3d';
import {
  computePuddleSplashParams,
  getInitialWetnessForWeather,
  stepPuddleWetness,
} from '../game/puddles';
import type { OptionsTabId } from './GraphicsSettingsModal';
import type { CaldasrottenMinimapLiveState } from './CaldasrottenMinimap';
import { TitleOverlay } from './TitleOverlay';
import { RadioWheel } from './RadioWheel';
import {
  DeveloperMenuModal,
  type DeveloperMenuStateSnapshot,
} from './DeveloperMenuModal';
import {
  exitNoclipSafely,
  isDevMenuToggleKey,
  spawnDevPedestriansInFront,
  spawnDevVehicleInFront,
  stepNoclipMovement,
  type DevPedRoleOption,
  type DevTeleportSpot,
} from '../game/devTools';

const GameHud = React.lazy(() => import('./GameHud').then((m) => ({ default: m.GameHud })));
const GraphicsSettingsModal = React.lazy(() =>
  import('./GraphicsSettingsModal').then((m) => ({ default: m.GraphicsSettingsModal }))
);
const MapPickerModal = React.lazy(() =>
  import('./MapPickerModal').then((m) => ({ default: m.MapPickerModal }))
);
const StatusModal = React.lazy(() =>
  import('./StatusModal').then((m) => ({ default: m.StatusModal }))
);
const WeaponWheel = React.lazy(() =>
  import('./WeaponWheel').then((m) => ({ default: m.WeaponWheel }))
);
import {
  clampWheelVectorRadial,
  createRadioHoldState,
  getStationWheelAngleRad,
  RADIO_HOLD_THRESHOLD_SEC,
  RADIO_OFF_STATION_ID,
  selectStationFromWheelVector,
  stepRadioHold,
  stepRadioWheelStationByOffset,
  stepWheelPointerDelta,
  type RadioWheelUiState,
} from '../game/radio';
import { RadioPlayer } from '../game/radioPlayer';

const EMPTY_ROUTE: LatLng[] = [];

function findVehicleById(vehicles: ReadonlyArray<Vehicle>, id: string | null): Vehicle | null {
  if (!id) return null;
  for (let i = 0; i < vehicles.length; i++) {
    if (vehicles[i].id === id) return vehicles[i];
  }
  return null;
}

const CAMERA_SEQUENCE: CameraPreset[] = ['chase', 'far', 'hood'];

const CAMERA_LABELS: Record<CameraPreset, string> = {
  chase: 'Tercera persona',
  far: 'Cámara amplia',
  hood: 'Capó / Cerca',
};

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  hp: PLAYER_MAX_HP,
  maxHp: PLAYER_MAX_HP,
  stamina: 100,
  cash: 250,
  wantedLevel: 0,
  wantedState: 'none',
  wantedDispatching: false,
  wantedEscaping: false,
  wantedEvadeProgress: 0,
  wantedCooldownLeft: 0,
  bustedProgress: 0,
  speedKmh: 0,
  inVehicle: false,
  vehicleName: '',
  vehicleHp: 0,
  vehicleMaxHp: 0,
  gamepadConnected: false,
  gamepadProfile: 'generic',
  gamepadLabel: '',
  nearbyVehicleName: null,
  nearbyMissionTitle: null,
  activeMission: null,
  customWaypoint: null,
  availableMissionsCount: 5,
  completedMissionsCount: 0,
  stolenVehiclesCount: 0,
  weather: 'clear',
  weatherLabel: WEATHER_LABELS.clear,
  sectorName: 'Parque Principal',
  roadName: 'Calle 129 Sur',
  altitudeM: 1753,
  mapType: 'hybrid',
  cameraMode: 'chase',
  muted: false,
  placesLoadedCount: CALDAS_OFFLINE_PLACES.length,
  elapsedSec: 0,
  endReason: null,
  toastText: null,
  vehicleBanner: null,
  zoneBanner: null,
  equippedWeapon: 'unarmed',
  pistolAmmo: PISTOL_MAG_SIZE,
  pistolMagSize: PISTOL_MAG_SIZE,
  molotovAmmo: MOLOTOV_INITIAL_AMMO,
  molotovMaxAmmo: MOLOTOV_MAX_AMMO,
  grenadeAmmo: GRENADE_INITIAL_AMMO,
  grenadeMaxAmmo: GRENADE_MAX_AMMO,
  isReloading: false,
  isAiming: false,
  crosshairSpread: 0,
  hitMarkerActive: false,
  hitMarkerKill: false,
  quickWeaponBadge: null,
  swimming: false,
  vehicleWaterDamaged: false,
  vehicleOnFire: false,
  vehicleFireTimeLeft: 0,
  radio: null,
};

function hudSnapshotsEqual(a: HudSnapshot, b: HudSnapshot): boolean {
  if (
    a.phase !== b.phase ||
    a.hp !== b.hp ||
    a.stamina !== b.stamina ||
    a.cash !== b.cash ||
    a.wantedLevel !== b.wantedLevel ||
    a.wantedState !== b.wantedState ||
    Boolean(a.wantedDispatching) !== Boolean(b.wantedDispatching) ||
    a.wantedEscaping !== b.wantedEscaping ||
    Math.round(a.wantedEvadeProgress * 100) !== Math.round(b.wantedEvadeProgress * 100) ||
    Math.ceil(a.wantedCooldownLeft) !== Math.ceil(b.wantedCooldownLeft) ||
    Math.round(a.bustedProgress * 100) !== Math.round(b.bustedProgress * 100) ||
    a.speedKmh !== b.speedKmh ||
    a.inVehicle !== b.inVehicle ||
    a.vehicleName !== b.vehicleName ||
    a.vehicleHp !== b.vehicleHp ||
    a.vehicleGear !== b.vehicleGear ||
    a.vehicleBraking !== b.vehicleBraking ||
    a.vehicleHandbraking !== b.vehicleHandbraking ||
    a.vehicleDrifting !== b.vehicleDrifting ||
    Boolean(a.isMoto) !== Boolean(b.isMoto) ||
    Boolean(a.motoWheelie) !== Boolean(b.motoWheelie) ||
    Boolean(a.motoStoppie) !== Boolean(b.motoStoppie) ||
    Boolean(a.motoTuck) !== Boolean(b.motoTuck) ||
    Boolean(a.swimming) !== Boolean(b.swimming) ||
    Boolean(a.vehicleWaterDamaged) !== Boolean(b.vehicleWaterDamaged) ||
    Boolean(a.vehicleOnFire) !== Boolean(b.vehicleOnFire) ||
    Math.ceil(a.vehicleFireTimeLeft ?? 0) !== Math.ceil(b.vehicleFireTimeLeft ?? 0) ||
    Math.round((a.vehicleRpmNorm ?? 0) * 20) !== Math.round((b.vehicleRpmNorm ?? 0) * 20) ||
    Boolean(a.gamepadConnected) !== Boolean(b.gamepadConnected) ||
    a.gamepadProfile !== b.gamepadProfile ||
    a.nearbyVehicleName !== b.nearbyVehicleName ||
    a.nearbyMissionTitle !== b.nearbyMissionTitle ||
    a.availableMissionsCount !== b.availableMissionsCount ||
    a.completedMissionsCount !== b.completedMissionsCount ||
    a.stolenVehiclesCount !== b.stolenVehiclesCount ||
    a.weather !== b.weather ||
    a.sectorName !== b.sectorName ||
    a.roadName !== b.roadName ||
    a.cameraMode !== b.cameraMode ||
    a.muted !== b.muted ||
    a.endReason !== b.endReason ||
    a.toastText !== b.toastText ||
    a.vehicleBanner !== b.vehicleBanner ||
    a.zoneBanner !== b.zoneBanner ||
    a.equippedWeapon !== b.equippedWeapon ||
    a.pistolAmmo !== b.pistolAmmo ||
    (a.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) !== (b.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) ||
    (a.grenadeAmmo ?? GRENADE_INITIAL_AMMO) !== (b.grenadeAmmo ?? GRENADE_INITIAL_AMMO) ||
    Boolean(a.isReloading) !== Boolean(b.isReloading) ||
    Boolean(a.isAiming) !== Boolean(b.isAiming) ||
    Math.round((a.crosshairSpread ?? 0) * 10) !== Math.round((b.crosshairSpread ?? 0) * 10) ||
    Boolean(a.hitMarkerActive) !== Boolean(b.hitMarkerActive) ||
    Boolean(a.hitMarkerKill) !== Boolean(b.hitMarkerKill) ||
    Boolean(a.quickWeaponBadge) !== Boolean(b.quickWeaponBadge) ||
    (a.quickWeaponBadge &&
      b.quickWeaponBadge &&
      (a.quickWeaponBadge.weapon !== b.quickWeaponBadge.weapon ||
        Math.round(a.quickWeaponBadge.progress01 * 20) !==
          Math.round(b.quickWeaponBadge.progress01 * 20)))
  ) {
    return false;
  }
  if (a.phase !== 'playing' && Math.floor(a.elapsedSec) !== Math.floor(b.elapsedSec)) {
    return false;
  }
  if (Boolean(a.activeMission) !== Boolean(b.activeMission)) return false;
  if (a.activeMission && b.activeMission) {
    if (
      a.activeMission.title !== b.activeMission.title ||
      a.activeMission.objectiveText !== b.activeMission.objectiveText ||
      Math.ceil(a.activeMission.timeLeftSec) !== Math.ceil(b.activeMission.timeLeftSec) ||
      Math.round(a.activeMission.distanceM) !== Math.round(b.activeMission.distanceM)
    ) {
      return false;
    }
  }
  if (Boolean(a.customWaypoint) !== Boolean(b.customWaypoint)) return false;
  if (a.customWaypoint && b.customWaypoint) {
    if (
      a.customWaypoint.label !== b.customWaypoint.label ||
      Math.round(a.customWaypoint.distanceM) !== Math.round(b.customWaypoint.distanceM)
    ) {
      return false;
    }
  }
  if (Boolean(a.radio) !== Boolean(b.radio)) return false;
  if (a.radio && b.radio) {
    if (
      a.radio.stationId !== b.radio.stationId ||
      a.radio.trackId !== b.radio.trackId ||
      a.radio.isPlaying !== b.radio.isPlaying ||
      Math.round(a.radio.holdProgress01 * 20) !== Math.round(b.radio.holdProgress01 * 20)
    ) {
      return false;
    }
  }
  return true;
}

export const CaldasWorld: React.FC = () => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const speechBubbleRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const speechTextRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null, null]);
  const speechRoleRefs = useRef<Array<HTMLSpanElement | null>>([null, null, null, null]);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [missionBoardOpen, setMissionBoardOpen] = useState(false);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [devMenuOpen, setDevMenuOpen] = useState(false);
  const [devMenuState, setDevMenuState] = useState<DeveloperMenuStateSnapshot>({
    weather: 'clear',
    solarHours: 9.5,
    headlightsOn: true,
    noclip: false,
    noclipSpeed: 1,
    godMode: false,
    wantedLevel: 0,
    inVehicle: false,
    vehicleName: null,
    posX: 0,
    posZ: 0,
    posY: 0,
  });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const [graphicsSettings, setGraphicsSettings] = useState<GraphicsSettings>(() =>
    loadGraphicsSettings(false)
  );
  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(() =>
    loadDisplaySettings()
  );
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() =>
    loadAudioSettings()
  );
  const [pcControls, setPcControls] = useState<PcControlsSettings>(() =>
    loadPcControls()
  );
  const [gamepadControls, setGamepadControls] = useState<GamepadControlsSettings>(() =>
    loadGamepadControls()
  );
  const [perfTelemetry, setPerfTelemetry] = useState<PerformanceTelemetry>({
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    visibleChunks: 0,
    totalChunks: 0,
    activeVehicles: 0,
    activePeds: 0,
    renderWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
    renderHeight: typeof window !== 'undefined' ? window.innerHeight : 720,
  });
  const [missionsUi, setMissionsUi] = useState<SideMission[]>(() =>
    buildMissionsFromAnchors(CALDAS_OFFLINE_PLACES)
  );
  const [placesUi] = useState<CaldasPlace[]>(() => CALDAS_OFFLINE_PLACES);
  const [customWaypointUi, setCustomWaypointUi] = useState<CustomWaypoint | null>(null);

  const mapModalOpenRef = useRef(false);
  mapModalOpenRef.current = mapModalOpen;
  const settingsModalOpenRef = useRef(false);
  settingsModalOpenRef.current = settingsModalOpen;
  const devMenuOpenRef = useRef(false);
  devMenuOpenRef.current = devMenuOpen;
  const settingsCapturingRef = useRef(false);
  const missionBoardOpenRef = useRef(false);
  missionBoardOpenRef.current = missionBoardOpen;
  const noclipRef = useRef(false);
  const noclipSpeedRef = useRef(1);
  const godModeRef = useRef(false);
  const devSpawnIdRef = useRef(1);
  const weatherRigRef = useRef<Weather3DRig | null>(null);
  const dynamicLightPool3dRef = useRef<DynamicLightPool3D | null>(null);
  const fireFx3dRef = useRef<FireFx3D | null>(null);
  const molotovProjectilesRef = useRef<MolotovProjectile[]>([]);
  const molotovZonesRef = useRef<MolotovFireZone[]>([]);
  const molotovArcScratchRef = useRef<MolotovArcPreview>(createMolotovArcPreviewScratch());
  const molotovAimPreviewActiveRef = useRef<boolean>(false);
  const hijackSeqRef = useRef<HijackSequenceState | null>(null);
  const vehicleApproachRef = useRef<VehicleApproachState | null>(null);
  const exitSeqRef = useRef<VehicleExitSequenceState | null>(null);
  const policeArrestSeqRef = useRef<PoliceArrestSequenceState | null>(null);
  const graphicsSettingsRef = useRef<GraphicsSettings>(graphicsSettings);
  graphicsSettingsRef.current = graphicsSettings;
  const displaySettingsRef = useRef<DisplaySettings>(displaySettings);
  displaySettingsRef.current = displaySettings;
  const audioSettingsRef = useRef<AudioSettings>(audioSettings);
  audioSettingsRef.current = audioSettings;
  const pcControlsRef = useRef<PcControlsSettings>(pcControls);
  pcControlsRef.current = pcControls;
  const gamepadControlsRef = useRef<GamepadControlsSettings>(gamepadControls);
  gamepadControlsRef.current = gamepadControls;
  const budgetsRef = useRef<EffectiveRenderBudgets>(computeEffectiveBudgets(graphicsSettings));
  budgetsRef.current = computeEffectiveBudgets(graphicsSettings);
  const isSoftwareGlRef = useRef<boolean>(false);
  const perfTelemetryRef = useRef<PerformanceTelemetry>(perfTelemetry);
  const streamIdCounterRef = useRef({ vehicle: 1, ped: 1 });
  const lastStreamRef = useRef({ x: 0, z: 0, timer: 0, densityKey: '' });

  const phaseRef = useRef<GamePhase>('title');
  const cameraPresetRef = useRef<CameraPreset>('chase');
  const chaseCamStateRef = useRef<ChaseCameraState>(createChaseCameraState(-Math.PI / 2));
  const userOrbitOffsetRef = useRef<number>(0);
  const cameraPitchRef = useRef<number>(0.2);
  const cameraZoomOffsetRef = useRef<number>(0);
  const orbitIdleTimeRef = useRef<number>(2.0);
  const lookBehindRef = useRef<boolean>(false);
  const headlightsManualRef = useRef<boolean>(true);
  const steerInputRef = useRef<number>(0);
  const throttleInputRef = useRef<number>(0);
  const draggingLookRef = useRef<{ active: boolean; lastX: number; lastY: number; movedDist: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
  });

  const playerRef = useRef<PlayerState>(createInitialPlayer());
  const vehiclesRef = useRef<Vehicle[]>(createInitialVehicles());
  const pedestriansRef = useRef<Pedestrian[]>(createInitialPedestrians());
  const trafficSignalPolesRef = useRef<TrafficSignalPole[]>(createInitialTrafficSignalPoles());
  const missionsRef = useRef<SideMission[]>(buildMissionsFromAnchors(CALDAS_OFFLINE_PLACES));
  const customWaypointRef = useRef<CustomWaypoint | null>(null);
  const placesRef = useRef<CaldasPlace[]>(CALDAS_OFFLINE_PLACES);
  const minimapLiveRef = useRef<CaldasrottenMinimapLiveState>({
    player: playerRef.current,
    vehicles: vehiclesRef.current,
    missions: missionsRef.current,
    customWaypoint: customWaypointRef.current,
    cameraYaw: chaseCamStateRef.current.yaw,
    timeSec: 0,
  });
  const weatherRef = useRef<WeatherState>(createInitialWeather());
  const audioRef = useRef<GameAudio>(new GameAudio());
  const [radioPlayerInstance] = useState<RadioPlayer>(() => new RadioPlayer());
  const radioPlayerRef = useRef<RadioPlayer>(radioPlayerInstance);

  const worldPropsRef = useRef<WorldProps3D | null>(null);
  const maxAnisotropyRef = useRef<number>(4);
  const particles3dRef = useRef<ParticlePool3D | null>(null);
  const puddleField3dRef = useRef<PuddleField3D | null>(null);
  const puddleWetnessRef = useRef<number>(0);
  const lastRainAmountRef = useRef<number>(0);
  const footSplashCooldownRef = useRef<number>(0);
  const puddleAudioCooldownRef = useRef<number>(0);
  const wheelSplashCooldownsRef = useRef<number[]>([0, 0, 0, 0, 0, 0]);
  const npcSplashCooldownsRef = useRef<Map<string, number>>(new Map());
  const bulletDecals3dRef = useRef<BulletDecalPool3D | null>(null);
  const wheelLastPointerRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });
  const radioWheelSyncedRef = useRef<{
    selectedStationId: string;
    dxQ: number;
    dyQ: number;
    sig: string;
  }>({
    selectedStationId: '',
    dxQ: 0,
    dyQ: 0,
    sig: '',
  });

  const topThrowableRef = useRef<ThrowableKind>('molotov');
  const [weaponWheelUi, setWeaponWheelUi] = useState<{
    open: boolean;
    selected: WeaponId;
    topSlotWeapon: ThrowableKind;
    dx: number;
    dy: number;
    ammo: number;
    magSize: number;
    molotovAmmo: number;
    molotovMaxAmmo: number;
    grenadeAmmo: number;
    grenadeMaxAmmo: number;
  }>({
    open: false,
    selected: 'unarmed',
    topSlotWeapon: 'molotov',
    dx: 0,
    dy: 0,
    ammo: PISTOL_MAG_SIZE,
    magSize: PISTOL_MAG_SIZE,
    molotovAmmo: MOLOTOV_INITIAL_AMMO,
    molotovMaxAmmo: MOLOTOV_MAX_AMMO,
    grenadeAmmo: GRENADE_INITIAL_AMMO,
    grenadeMaxAmmo: GRENADE_MAX_AMMO,
  });
  const weaponWheelRef = useRef<{
    open: boolean;
    selected: WeaponId;
    topSlotWeapon: ThrowableKind;
    dx: number;
    dy: number;
    lastSyncMs: number;
  }>({
    open: false,
    selected: 'unarmed',
    topSlotWeapon: 'molotov',
    dx: 0,
    dy: 0,
    lastSyncMs: 0,
  });
  const [radioWheelUi, setRadioWheelUi] = useState<RadioWheelUiState>({
    open: false,
    selectedStationId: 'emisora1',
    activeStationId: 'emisora1',
    dx: 0,
    dy: -44,
    stations: [],
  });
  const radioWheelRef = useRef<{
    open: boolean;
    selectedStationId: string;
    activeStationId: string;
    dx: number;
    dy: number;
    openedAtMs: number;
    stickMoved: boolean;
    lastSyncMs: number;
  }>({
    open: false,
    selectedStationId: 'emisora1',
    activeStationId: 'emisora1',
    dx: 0,
    dy: -44,
    openedAtMs: 0,
    stickMoved: false,
    lastSyncMs: 0,
  });
  const mouseButtonsHeldRef = useRef<Record<number, boolean>>({});
  const mouseButtonJustPressedRef = useRef<Record<number, boolean>>({});
  const reloadRequestedRef = useRef<boolean>(false);
  const quickWeaponBadgeRef = useRef<{ weapon: WeaponId; timer: number } | null>(null);
  const weaponVisualStateRef = useRef<{
    isAiming: boolean;
    activelyAiming: boolean;
    aimPitch: number;
    recoil01: number;
    muzzleFlashActive: boolean;
    molotovThrow01: number;
  }>({
    isAiming: false,
    activelyAiming: false,
    aimPitch: 0,
    recoil01: 0,
    muzzleFlashActive: false,
    molotovThrow01: 0,
  });

  const traumaRef = useRef<number>(0);
  const explosionCamRef = useRef<ExplosionCameraFeedbackState>(createExplosionCameraFeedback());
  const elapsedSecRef = useRef<number>(0);
  const stolenCountRef = useRef<number>(0);
  const completedCountRef = useRef<number>(0);
  const endReasonRef = useRef<'wasted' | 'busted' | null>(null);
  const toastRef = useRef<{ text: string; timer: number } | null>(null);
  const vehicleBannerRef = useRef<{ info: VehicleBannerInfo; timer: number } | null>(null);
  const zoneBannerRef = useRef<{ info: ZoneBannerInfo; timer: number } | null>(null);
  const lastSectorRef = useRef<string>(getSectorName(CALDAS_CENTER.lat, CALDAS_CENTER.lng));
  const nextPoliceSpawnIdRef = useRef<number>(1);

  const keysHeldRef = useRef<Record<string, boolean>>({});
  const justPressedRef = useRef<{
    interact: boolean;
    honk: boolean;
    mission: boolean;
    jump: boolean;
  }>({ interact: false, honk: false, mission: false, jump: false });

  const gamepadIndexRef = useRef<number | null>(null);
  const gamepadEdgeTrackerRef = useRef(createGamepadEdgeTracker());
  const gamepadMenuRepeaterRef = useRef(createGamepadMenuRepeater());
  const gamepadStatusRef = useRef<{
    connected: boolean;
    profile: GamepadProfile;
    label: string;
  }>({ connected: false, profile: 'generic', label: '' });
  const prevDriveSurfaceRef = useRef<DrivingSurface | null>(null);
  const driveDistTraveledRef = useRef<number>(0);
  const lastSurfaceRumbleMsRef = useRef<number>(0);
  const crashRumbleUntilMsRef = useRef<number>(0);
  const activeInputDeviceRef = useRef<'kbm' | 'gamepad'>('kbm');
  const lastRumbleDeviceRef = useRef<'kbm' | 'gamepad'>('kbm');
  const forceHudSyncRef = useRef<boolean>(false);

  const showToast = useCallback((text: string, duration = 2.6) => {
    toastRef.current = { text, timer: duration };
    forceHudSyncRef.current = true;
  }, []);

  const syncBodyState = useCallback((nextPhase: GamePhase) => {
    document.body.dataset.state = nextPhase;
  }, []);

  const resetWorld = useCallback(
    (targetPhase: GamePhase) => {
      playerRef.current = createInitialPlayer();
      vehiclesRef.current = createInitialVehicles();
      pedestriansRef.current = createInitialPedestrians();
      trafficSignalPolesRef.current = createInitialTrafficSignalPoles();
      worldPropsRef.current?.syncTrafficSignalPoles(trafficSignalPolesRef.current);
      missionsRef.current = buildMissionsFromAnchors(placesRef.current);
      setMissionsUi([...missionsRef.current]);
      customWaypointRef.current = null;
      minimapLiveRef.current.player = playerRef.current;
      minimapLiveRef.current.vehicles = vehiclesRef.current;
      minimapLiveRef.current.missions = missionsRef.current;
      minimapLiveRef.current.customWaypoint = null;
      setCustomWaypointUi(null);
      weatherRef.current = createInitialWeather();
      puddleWetnessRef.current = 0;
      lastRainAmountRef.current = 0;
      footSplashCooldownRef.current = 0;
      wheelSplashCooldownsRef.current.fill(0);
      npcSplashCooldownsRef.current.clear();
      particles3dRef.current?.reset();
      bulletDecals3dRef.current?.reset();
      dynamicLightPool3dRef.current?.reset();
      fireFx3dRef.current?.reset();
      molotovProjectilesRef.current = [];
      molotovZonesRef.current = [];
      molotovAimPreviewActiveRef.current = false;
      wheelLastPointerRef.current.active = false;
      topThrowableRef.current = 'molotov';
      weaponWheelRef.current = {
        open: false,
        selected: 'unarmed',
        topSlotWeapon: 'molotov',
        dx: 0,
        dy: 0,
        lastSyncMs: 0,
      };
      setWeaponWheelUi({
        open: false,
        selected: 'unarmed',
        topSlotWeapon: 'molotov',
        dx: 0,
        dy: 0,
        ammo: PISTOL_MAG_SIZE,
        magSize: PISTOL_MAG_SIZE,
        molotovAmmo: MOLOTOV_INITIAL_AMMO,
        molotovMaxAmmo: MOLOTOV_MAX_AMMO,
        grenadeAmmo: GRENADE_INITIAL_AMMO,
        grenadeMaxAmmo: GRENADE_MAX_AMMO,
      });
      radioWheelRef.current = {
        open: false,
        selectedStationId: radioPlayerRef.current.getCurrentStationId(),
        activeStationId: radioPlayerRef.current.getCurrentStationId(),
        dx: 0,
        dy: -44,
        openedAtMs: 0,
        stickMoved: false,
        lastSyncMs: 0,
      };
      setRadioWheelUi((prev) => ({ ...prev, open: false }));
      mouseButtonsHeldRef.current = {};
      mouseButtonJustPressedRef.current = {};
      reloadRequestedRef.current = false;
      quickWeaponBadgeRef.current = null;
      weaponVisualStateRef.current = {
        isAiming: false,
        activelyAiming: false,
        aimPitch: 0,
        recoil01: 0,
        muzzleFlashActive: false,
        molotovThrow01: 0,
      };
      chaseCamStateRef.current = createChaseCameraState(playerRef.current.heading);
      userOrbitOffsetRef.current = 0;
      cameraPitchRef.current = 0.2;
      cameraZoomOffsetRef.current = 0;
      orbitIdleTimeRef.current = 2.0;
      lookBehindRef.current = false;
      steerInputRef.current = 0;
      traumaRef.current = 0;
      explosionCamRef.current = createExplosionCameraFeedback();
      hijackSeqRef.current = null;
      vehicleApproachRef.current = null;
      exitSeqRef.current = null;
      policeArrestSeqRef.current = null;
      elapsedSecRef.current = 0;
      stolenCountRef.current = 0;
      completedCountRef.current = 0;
      endReasonRef.current = null;
      toastRef.current = null;
      vehicleBannerRef.current = null;
      zoneBannerRef.current = null;
      lastSectorRef.current = getSectorName(playerRef.current.lat, playerRef.current.lng);
      keysHeldRef.current = {};
      justPressedRef.current = { interact: false, honk: false, mission: false, jump: false };
      phaseRef.current = targetPhase;
      audioRef.current.silenceLoops();
      if (targetPhase === 'playing') {
        radioPlayerRef.current.startNewSession();
      }
      radioPlayerRef.current.setPlaybackActive(false);
      if (targetPhase !== 'playing') {
        document.exitPointerLock?.();
      }
      syncBodyState(targetPhase);
      setHud((prev) => ({
        ...prev,
        phase: targetPhase,
        hp: PLAYER_MAX_HP,
        maxHp: PLAYER_MAX_HP,
        cash: 250,
        wantedLevel: 0,
        wantedState: 'none',
        wantedDispatching: false,
        wantedEscaping: false,
        wantedEvadeProgress: 0,
        wantedCooldownLeft: 0,
        bustedProgress: 0,
        inVehicle: false,
        speedKmh: 0,
        vehicleOnFire: false,
        vehicleFireTimeLeft: 0,
        activeMission: null,
        customWaypoint: null,
        vehicleBanner: null,
        zoneBanner: null,
        endReason: null,
        equippedWeapon: 'unarmed',
        pistolAmmo: PISTOL_MAG_SIZE,
        pistolMagSize: PISTOL_MAG_SIZE,
        molotovAmmo: MOLOTOV_INITIAL_AMMO,
        molotovMaxAmmo: MOLOTOV_MAX_AMMO,
        grenadeAmmo: GRENADE_INITIAL_AMMO,
        grenadeMaxAmmo: GRENADE_MAX_AMMO,
        isReloading: false,
        isAiming: false,
        crosshairSpread: 0,
        hitMarkerActive: false,
        hitMarkerKill: false,
        quickWeaponBadge: null,
        radio: radioPlayerRef.current.getHudState(),
      }));
      setMissionBoardOpen(false);
      setMapModalOpen(false);
      setDevMenuOpen(false);
      noclipRef.current = false;
      godModeRef.current = false;
    },
    [syncBodyState]
  );

  const startGame = useCallback(
    (fromGesture = true) => {
      if (fromGesture) {
        audioRef.current.unlock();
      }
      if (phaseRef.current === 'gameover') {
        resetWorld('playing');
      } else {
        chaseCamStateRef.current = createChaseCameraState(playerRef.current.heading);
        userOrbitOffsetRef.current = 0;
        keysHeldRef.current = {};
        phaseRef.current = 'playing';
        syncBodyState('playing');
        radioPlayerRef.current.startNewSession();
        void radioPlayerRef.current.loadCatalog().then(() => {
          setHud((prev) => ({ ...prev, radio: radioPlayerRef.current.getHudState() }));
        });
        const inVehNow = Boolean(playerRef.current.vehicleId);
        radioPlayerRef.current.setPlaybackActive(inVehNow);
        if (fromGesture && inVehNow) {
          radioPlayerRef.current.unlockFromGesture();
        }
        setHud((prev) => ({
          ...prev,
          phase: 'playing',
          radio: radioPlayerRef.current.getHudState(),
        }));
        showToast('Bienvenido a Caldas 3D · Usa [G] para abrir el mapa GPS', 3.4);
      }
    },
    [resetWorld, showToast, syncBodyState]
  );

  const togglePause = useCallback(() => {
    if (phaseRef.current === 'playing') {
      phaseRef.current = 'paused';
      document.exitPointerLock?.();
      syncBodyState('paused');
      setHud((prev) => ({ ...prev, phase: 'paused' }));
      audioRef.current.silenceLoops();
      keysHeldRef.current = {};
      lookBehindRef.current = false;
      steerInputRef.current = 0;
      setMissionBoardOpen(false);
      setMapModalOpen(false);
      if (radioWheelRef.current.open) {
        radioWheelRef.current.open = false;
        setRadioWheelUi((prev) => ({ ...prev, open: false }));
      }
    } else if (phaseRef.current === 'paused') {
      phaseRef.current = 'playing';
      syncBodyState('playing');
      setHud((prev) => ({ ...prev, phase: 'playing' }));
      keysHeldRef.current = {};
      lookBehindRef.current = false;
      steerInputRef.current = 0;
    }
  }, [syncBodyState]);

  const handleCycleWeather = useCallback(() => {
    weatherRef.current = cycleWeather(weatherRef.current);
    showToast(`Clima: ${WEATHER_LABELS[weatherRef.current.next]}`, 2.2);
  }, [showToast]);

  const handleCycleCamera = useCallback(() => {
    const idx = CAMERA_SEQUENCE.indexOf(cameraPresetRef.current);
    const next = CAMERA_SEQUENCE[(idx + 1) % CAMERA_SEQUENCE.length];
    cameraPresetRef.current = next;
    showToast(`Cámara: ${CAMERA_LABELS[next]}`, 1.8);
  }, [showToast]);

  useEffect(() => {
    const player = radioPlayerRef.current;
    audioRef.current.applySettings(audioSettingsRef.current);
    player.applyAudioSettings(audioSettingsRef.current);
    player.setStaticAudioHandler({
      start: (durationSec) => audioRef.current.playRadioStatic(durationSec),
      stop: () => audioRef.current.stopRadioStatic(),
    });
    const activeNow =
      phaseRef.current === 'playing' &&
      Boolean(playerRef.current.vehicleId) &&
      !mapModalOpenRef.current &&
      !settingsModalOpenRef.current &&
      !devMenuOpenRef.current;
    player.setPlaybackActive(activeNow);
    return () => {
      player.dispose();
    };
  }, []);

  useEffect(() => {
    const active =
      hud.phase === 'playing' &&
      hud.inVehicle &&
      !mapModalOpen &&
      !settingsModalOpen &&
      !devMenuOpen;
    radioPlayerRef.current.setPlaybackActive(active);
  }, [hud.phase, hud.inVehicle, mapModalOpen, settingsModalOpen, devMenuOpen]);

  const handleToggleMute = useCallback(() => {
    const muted = audioRef.current.toggleMute();
    setAudioSettings((prev) => {
      const next = { ...prev, muted };
      saveAudioSettings(next);
      radioPlayerRef.current.applyAudioSettings(next);
      return next;
    });
  }, []);

  const refreshDevMenuState = useCallback(() => {
    const p = playerRef.current;
    const activeVeh = p.vehicleId
      ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
      : null;
    const px = lngToX(activeVeh ? activeVeh.lng : p.lng);
    const pz = latToZ(activeVeh ? activeVeh.lat : p.lat);
    const py = activeVeh
      ? activeVeh.bodyY ?? surfaceHeightAtXZ(px, pz)
      : surfaceHeightAtXZ(px, pz) + (p.verticalY ?? 0);
    setDevMenuState({
      weather: weatherRef.current.next,
      solarHours: weatherRigRef.current?.getSolarTimeHours() ?? 9.5,
      headlightsOn: headlightsManualRef.current,
      noclip: noclipRef.current,
      noclipSpeed: noclipSpeedRef.current,
      godMode: godModeRef.current,
      wantedLevel: p.wantedLevel,
      inVehicle: Boolean(activeVeh),
      vehicleName: activeVeh ? activeVeh.name : null,
      posX: px,
      posZ: pz,
      posY: py,
    });
  }, []);

  const handleToggleDevMenu = useCallback(() => {
    if (devMenuOpenRef.current) {
      setDevMenuOpen(false);
      return;
    }
    if (phaseRef.current !== 'playing') return;
    document.exitPointerLock?.();
    audioRef.current.silenceLoops();
    keysHeldRef.current = {};
    mouseButtonsHeldRef.current = {};
    mouseButtonJustPressedRef.current = {};
    lookBehindRef.current = false;
    draggingLookRef.current.active = false;
    setMissionBoardOpen(false);
    setMapModalOpen(false);
    setSettingsModalOpen(false);
    refreshDevMenuState();
    setDevMenuOpen(true);
  }, [refreshDevMenuState]);

  const handleDevSpawnVehicle = useCallback(
    (kind: Vehicle['kind'], autoBoard: boolean) => {
      const p = playerRef.current;
      const veh = spawnDevVehicleInFront(
        p,
        vehiclesRef.current,
        kind,
        devSpawnIdRef.current++,
        { autoBoard }
      );
      if (autoBoard) {
        vehicleApproachRef.current = null;
        hijackSeqRef.current = null;
        exitSeqRef.current = null;
        chaseCamStateRef.current.yaw = veh.heading;
        vehicleBannerRef.current = {
          info: {
            name: veh.name,
            kind: veh.kind,
            color: veh.color,
            accentColor: veh.accentColor,
            maxSpeedKmh: Math.round(veh.maxSpeed * 3.6),
          },
          timer: 3.0,
        };
      }
      refreshDevMenuState();
      showToast(`Dev: ${veh.name} spawneado`, 2.0);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevRepairVehicle = useCallback(() => {
    const p = playerRef.current;
    const v = p.vehicleId ? vehiclesRef.current.find((item) => item.id === p.vehicleId) : null;
    if (!v) return;
    v.hp = v.maxHp;
    resetVehiclePanelDamage(v);
    v.brokenWindows = undefined;
    v.onFire = false;
    v.fireTimer = 0;
    v.waterDamaged = false;
    v.waterSubmergeTime = 0;
    v.smokeTimer = 0;
    v.fallen = false;
    v.fallAngle = 0;
    v.fallAngularVel = 0;
    refreshDevMenuState();
    showToast(`Dev: ${v.name} reparado al 100%`, 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevClearExtraVehicles = useCallback(() => {
    const p = playerRef.current;
    const list = vehiclesRef.current;
    if (p.vehicleId && p.vehicleId.startsWith('dev-veh-')) {
      p.vehicleId = null;
      vehicleBannerRef.current = null;
    }
    let removed = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].id.startsWith('dev-veh-')) {
        list.splice(i, 1);
        removed++;
      }
    }
    refreshDevMenuState();
    showToast(`Dev: ${removed} vehículos eliminados`, 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevSetWeather = useCallback(
    (w: WeatherType) => {
      weatherRef.current.current = w;
      weatherRef.current.next = w;
      weatherRef.current.blend = 1;
      weatherRef.current.cycleTimer = 180;
      puddleWetnessRef.current = getInitialWetnessForWeather(w);
      lastRainAmountRef.current = w === 'storm' ? 1 : w === 'rain' ? 0.85 : 0;
      if (w === 'night') {
        weatherRigRef.current?.setSolarTimeHours(22.5);
      } else if (weatherRigRef.current) {
        const curH = weatherRigRef.current.getSolarTimeHours();
        if (curH < 5.5 || curH >= 19.5) {
          weatherRigRef.current.setSolarTimeHours(11.0);
        }
      }
      refreshDevMenuState();
      showToast(`Dev Clima: ${WEATHER_LABELS[w]}`, 1.8);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevSetSolarHours = useCallback(
    (hours: number) => {
      if (
        (weatherRef.current.current === 'night' || weatherRef.current.next === 'night') &&
        hours >= 5.5 &&
        hours < 19.0
      ) {
        weatherRef.current.current = 'clear';
        weatherRef.current.next = 'clear';
        weatherRef.current.blend = 1;
      }
      weatherRigRef.current?.setSolarTimeHours(hours);
      refreshDevMenuState();
    },
    [refreshDevMenuState]
  );

  const handleDevToggleHeadlights = useCallback(() => {
    headlightsManualRef.current = !headlightsManualRef.current;
    refreshDevMenuState();
    showToast(headlightsManualRef.current ? 'Farolas: Encendidas' : 'Farolas: Apagadas', 1.6);
  }, [refreshDevMenuState, showToast]);

  const handleDevSpawnNpcs = useCallback(
    (role: DevPedRoleOption, count: number) => {
      spawnDevPedestriansInFront(
        playerRef.current,
        pedestriansRef.current,
        role,
        count,
        devSpawnIdRef.current
      );
      devSpawnIdRef.current += count;
      refreshDevMenuState();
      showToast(`Dev: +${count} NPC${count > 1 ? 's' : ''} spawneados`, 1.8);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevClearExtraNpcs = useCallback(() => {
    const list = pedestriansRef.current;
    let removed = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].id.startsWith('dev-ped-')) {
        list.splice(i, 1);
        removed++;
      }
    }
    refreshDevMenuState();
    showToast(`Dev: ${removed} NPCs eliminados`, 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevToggleNoclip = useCallback(() => {
    const next = !noclipRef.current;
    noclipRef.current = next;
    steerInputRef.current = 0;
    throttleInputRef.current = 0;
    if (!next) {
      const p = playerRef.current;
      const activeVeh = p.vehicleId
        ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
        : null;
      exitNoclipSafely(p, activeVeh);
    }
    refreshDevMenuState();
    showToast(next ? 'Modo Noclip: ACTIVADO' : 'Modo Noclip: Desactivado', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevSetNoclipSpeed = useCallback(
    (mult: number) => {
      noclipSpeedRef.current = mult;
      refreshDevMenuState();
    },
    [refreshDevMenuState]
  );

  const handleDevToggleGodMode = useCallback(() => {
    const next = !godModeRef.current;
    godModeRef.current = next;
    if (next) {
      const p = playerRef.current;
      p.hp = p.maxHp;
      p.stamina = 100;
      p.bustedProgress = 0;
      p.bustedDone = false;
      const activeVeh = p.vehicleId
        ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
        : null;
      if (activeVeh) {
        activeVeh.hp = activeVeh.maxHp;
        activeVeh.onFire = false;
        activeVeh.waterDamaged = false;
      }
    }
    refreshDevMenuState();
    showToast(next ? 'Modo Dios: ACTIVADO' : 'Modo Dios: Desactivado', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevHealFull = useCallback(() => {
    const p = playerRef.current;
    p.hp = p.maxHp;
    p.stamina = 100;
    p.bustedProgress = 0;
    p.bustedDone = false;
    p.ragdoll = undefined;
    p.euphoria = undefined;
    p.knockTimer = 0;
    const activeVeh = p.vehicleId
      ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
      : null;
    if (activeVeh) {
      activeVeh.hp = activeVeh.maxHp;
      resetVehiclePanelDamage(activeVeh);
      activeVeh.onFire = false;
      activeVeh.waterDamaged = false;
    }
    refreshDevMenuState();
    showToast('Salud y Stamina al 100%', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevAddCash = useCallback(
    (amount: number) => {
      playerRef.current.cash += amount;
      refreshDevMenuState();
      showToast(`+$${amount.toLocaleString('en-US')} COP`, 1.6);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevGiveAmmo = useCallback(() => {
    const p = playerRef.current;
    if ((p.equippedWeapon ?? 'unarmed') === 'unarmed') {
      p.equippedWeapon = 'pistol';
    }
    p.pistolAmmo = p.pistolMagSize ?? PISTOL_MAG_SIZE;
    p.molotovAmmo = p.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO;
    p.grenadeAmmo = p.grenadeMaxAmmo ?? GRENADE_MAX_AMMO;
    refreshDevMenuState();
    showToast('Munición, Molotovs y Granadas al máximo', 1.8);
  }, [refreshDevMenuState, showToast]);

  const handleDevSetWantedLevel = useCallback(
    (level: number) => {
      const p = playerRef.current;
      const clamped = Math.max(0, Math.min(5, Math.round(level)));
      p.wantedLevel = clamped;
      p.wantedState = clamped > 0 ? 'active' : 'none';
      p.wantedTimer = 0;
      p.wantedDispatchLeft = 0;
      p.wantedEscaping = false;
      p.wantedEvadeProgress = 0;
      if (clamped === 0) {
        p.crimeLat = null;
        p.crimeLng = null;
        p.crimeRadiusM = 0;
        p.bustedProgress = 0;
        p.bustedDone = false;
        policeArrestSeqRef.current = null;
      }
      refreshDevMenuState();
      showToast(clamped === 0 ? 'Búsqueda policial limpiada' : `Nivel de búsqueda: ${clamped}★`, 1.8);
    },
    [refreshDevMenuState, showToast]
  );

  const handleDevTeleport = useCallback(
    (spot: DevTeleportSpot) => {
      const p = playerRef.current;
      const ll = metersXZToLatLng(spot.x, spot.z);
      const groundY = surfaceHeightAtXZ(spot.x, spot.z);
      p.lat = ll.lat;
      p.lng = ll.lng;
      p.heading = spot.heading;
      p.verticalY = 0;
      p.verticalVel = 0;
      p.speed = 0;
      const activeVeh = p.vehicleId
        ? vehiclesRef.current.find((v) => v.id === p.vehicleId) ?? null
        : null;
      if (activeVeh) {
        activeVeh.lat = ll.lat;
        activeVeh.lng = ll.lng;
        activeVeh.heading = spot.heading;
        activeVeh.bodyY = groundY;
        activeVeh.verticalY = 0;
        activeVeh.verticalVel = 0;
        activeVeh.speed = 0;
        activeVeh.lateralSpeed = 0;
      }
      chaseCamStateRef.current.yaw = spot.heading;
      userOrbitOffsetRef.current = 0;
      refreshDevMenuState();
      showToast(`Teletransportado: ${spot.label}`, 2.0);
    },
    [refreshDevMenuState, showToast]
  );

  const handleOpenMap = useCallback(() => {
    document.exitPointerLock?.();
    audioRef.current.silenceLoops();
    keysHeldRef.current = {};
    lookBehindRef.current = false;
    draggingLookRef.current.active = false;
    setMissionBoardOpen(false);
    setSettingsModalOpen(false);
    setDevMenuOpen(false);
    setMapModalOpen(true);
  }, []);

  const handleOpenSettings = useCallback(() => {
    document.exitPointerLock?.();
    audioRef.current.silenceLoops();
    keysHeldRef.current = {};
    lookBehindRef.current = false;
    draggingLookRef.current.active = false;
    setMissionBoardOpen(false);
    setMapModalOpen(false);
    setDevMenuOpen(false);
    setPerfTelemetry({ ...perfTelemetryRef.current });
    setSettingsModalOpen(true);
  }, []);

  const handleChangeGraphicsSettings = useCallback((next: GraphicsSettings) => {
    setGraphicsSettings(next);
    saveGraphicsSettings(next);
  }, []);

  const handleChangeDisplaySettings = useCallback((next: DisplaySettings) => {
    setDisplaySettings(next);
    saveDisplaySettings(next);
  }, []);

  const handleChangeAudioSettings = useCallback((next: AudioSettings) => {
    setAudioSettings(next);
    saveAudioSettings(next);
    audioRef.current.applySettings(next);
    radioPlayerRef.current.applyAudioSettings(next);
  }, []);

  const handleChangePcControls = useCallback((next: PcControlsSettings) => {
    setPcControls(next);
    savePcControls(next);
  }, []);

  const handleChangeGamepadControls = useCallback((next: GamepadControlsSettings) => {
    setGamepadControls(next);
    saveGamepadControls(next);
  }, []);

  const handleResetOptionsTab = useCallback(
    (tab: OptionsTabId) => {
      if (tab === 'display') {
        const defDisp = getDefaultDisplaySettings();
        setDisplaySettings(defDisp);
        saveDisplaySettings(defDisp);
        const defG = getDefaultGraphicsSettings(isSoftwareGlRef.current);
        setGraphicsSettings((prev) => {
          const next: GraphicsSettings = {
            ...prev,
            resolutionScale: defG.resolutionScale,
            fpsCap: defG.fpsCap,
            showFpsCounter: defG.showFpsCounter,
          };
          saveGraphicsSettings(next);
          return next;
        });
        showToast('Opciones de pantalla restablecidas', 1.8);
      } else if (tab === 'graphics') {
        const def = getDefaultGraphicsSettings(isSoftwareGlRef.current);
        setGraphicsSettings((prev) => {
          const next: GraphicsSettings = {
            ...def,
            resolutionScale: prev.resolutionScale,
            fpsCap: prev.fpsCap,
            showFpsCounter: prev.showFpsCounter,
          };
          saveGraphicsSettings(next);
          return next;
        });
        showToast('Opciones gráficas restablecidas', 1.8);
      } else if (tab === 'audio') {
        const def = getDefaultAudioSettings();
        setAudioSettings(def);
        saveAudioSettings(def);
        audioRef.current.applySettings(def);
        radioPlayerRef.current.applyAudioSettings(def);
        showToast('Opciones de sonido restablecidas', 1.8);
      } else if (tab === 'pc') {
        const def = getDefaultPcControls();
        setPcControls(def);
        savePcControls(def);
        showToast('Controles de PC restablecidos', 1.8);
      } else if (tab === 'gamepad') {
        const def = getDefaultGamepadControls();
        setGamepadControls(def);
        saveGamepadControls(def);
        showToast('Controles de mando restablecidos', 1.8);
      }
    },
    [showToast]
  );

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => undefined);
    } else {
      const targetEl = document.documentElement;
      if (targetEl?.requestFullscreen) {
        targetEl.requestFullscreen().catch(() => {
          showToast('Pantalla completa bloqueada por el navegador', 2.0);
        });
      }
    }
  }, [showToast]);

  const handleClearWaypoint = useCallback(() => {
    customWaypointRef.current = null;
    minimapLiveRef.current.customWaypoint = null;
    setCustomWaypointUi(null);
    showToast('Destino GPS cancelado', 1.8);
  }, [showToast]);

  const handleSelectCustomDestination = useCallback(
    (dest: LatLng, label: string) => {
      const origin = { lat: playerRef.current.lat, lng: playerRef.current.lng };
      const offlineRoute = findShortestRoadPath(origin, dest);
      const wp: CustomWaypoint = {
        lat: dest.lat,
        lng: dest.lng,
        label,
        routePath: offlineRoute,
      };
      customWaypointRef.current = wp;
      minimapLiveRef.current.customWaypoint = wp;
      setCustomWaypointUi({ ...wp });
      audioRef.current.playMissionChime(false);
      showToast(`Ruta GPS trazada: ${label}`, 2.6);
    },
    [showToast]
  );

  const startMissionWithRoute = useCallback(
    (missionId: string) => {
      const targetMission = missionsRef.current.find((m) => m.id === missionId);
      if (!targetMission || targetMission.status === 'completed') return;

      const offlineRoute = findShortestRoadPath(
        { lat: playerRef.current.lat, lng: playerRef.current.lng },
        { lat: targetMission.targetLat, lng: targetMission.targetLng }
      );
      activateMission(targetMission, missionsRef.current, offlineRoute);
      setMissionsUi([...missionsRef.current]);
      setMissionBoardOpen(false);
      audioRef.current.playMissionChime(false);
      showToast(`Misión activa: ${targetMission.title}`, 2.8);
    },
    [showToast]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      startGame(false);
      const wParam = params.get('weather');
      if (wParam === 'clear' || wParam === 'rain' || wParam === 'storm' || wParam === 'fog' || wParam === 'night') {
        weatherRef.current.current = wParam;
        weatherRef.current.next = wParam;
        weatherRef.current.blend = 1;
        weatherRef.current.cycleTimer = 999;
        puddleWetnessRef.current = getInitialWetnessForWeather(wParam);
        lastRainAmountRef.current = wParam === 'storm' ? 1 : wParam === 'rain' ? 0.85 : 0;
      }
      if (params.get('lights') === '1') {
        headlightsManualRef.current = true;
      }
      const driveParam = params.get('drive');
      if (driveParam === '1' || driveParam === 'moto') {
        const wantMoto = driveParam === 'moto';
        const p = playerRef.current;
        const vs = vehiclesRef.current;
        let bestVeh: Vehicle | null = null;
        let bestDist = Infinity;
        for (let i = 0; i < vs.length; i++) {
          const v = vs[i];
          if (v.hp <= 0) continue;
          if (wantMoto ? v.kind !== 'moto' : v.kind === 'moto') continue;
          const d = haversineMeters(p, v);
          if (d < bestDist) {
            bestDist = d;
            bestVeh = v;
          }
        }
        if (bestVeh) {
          bestVeh.occupiedBy = 'player';
          if (bestVeh.kind === 'police') {
            bestVeh.maxSpeed = 36;
            bestVeh.accel = 10.4;
            bestVeh.turnRate = 2.6;
          }
          bestVeh.speed = 0;
          bestVeh.lateralSpeed = 0;
          bestVeh.fallen = false;
          bestVeh.fallAngle = 0;
          p.vehicleId = bestVeh.id;
          p.lat = bestVeh.lat;
          p.lng = bestVeh.lng;
          p.heading = bestVeh.heading;
          chaseCamStateRef.current.yaw = bestVeh.heading;
        }
      }
      const riverParam = params.get('river');
      if (riverParam === '1' || riverParam === 'swim') {
        const p = playerRef.current;
        if (p.vehicleId) {
          const riverVeh = vehiclesRef.current.find((v) => v.id === p.vehicleId);
          if (riverVeh) {
            const carX = riverParam === 'swim' ? 158 : 174;
            const carSpot = metersXZToLatLng(carX, 52);
            riverVeh.lat = carSpot.lat;
            riverVeh.lng = carSpot.lng;
            riverVeh.heading = Math.PI;
            riverVeh.bodyY = surfaceHeightAtXZ(carX, 52);
            p.lat = carSpot.lat;
            p.lng = carSpot.lng;
            p.heading = Math.PI;
            chaseCamStateRef.current.yaw = Math.PI;
          }
        } else {
          const footX = riverParam === 'swim' ? 158 : 168;
          const bankSpot = metersXZToLatLng(footX, 52);
          p.vehicleId = null;
          p.lat = bankSpot.lat;
          p.lng = bankSpot.lng;
          p.heading = Math.PI;
          chaseCamStateRef.current.yaw = Math.PI;
        }
      }
      if (params.get('testRagdoll') === '1') {
        const p = playerRef.current;
        const peds = pedestriansRef.current;
        const px = lngToX(p.lng);
        const pz = latToZ(p.lat);
        const fx = Math.cos(p.heading);
        const fz = Math.sin(p.heading);
        for (let i = 0; i < peds.length; i++) {
          const ped = peds[i];
          const dx = lngToX(ped.lng) - px;
          const dz = latToZ(ped.lat) - pz;
          if (dx * dx + dz * dz < 900) {
            if (!ped.ragdoll || ped.ragdoll.phase === 'none') {
              ped.state = 'ko';
              ped.koTimer = 60;
              ped.hp = 0;
              ped.ragdoll = triggerRagdoll(ped, {
                vx: fx * 8.5,
                vy: 3.0,
                vz: fz * 8.5,
                spinRate: 3.2,
                impactZone: 'bumper_legs',
                impactDirX: fx,
                impactDirY: 0.25,
                impactDirZ: fz,
                impactStrength: 9.0,
                holdDurationSec: 60,
                alive: false,
              });
            }
          }
        }
      }
    } else {
      syncBodyState('title');
    }
  }, [startGame, syncBodyState]);

  const triggerQuickWeaponCycle = useCallback(() => {
    const curW = playerRef.current.equippedWeapon ?? 'unarmed';
    const nextW = cycleNextWeapon(curW);
    playerRef.current.equippedWeapon = nextW;
    if (isThrowableWeapon(nextW)) {
      topThrowableRef.current = nextW;
    }
    audioRef.current.playWeaponSwitch();
    quickWeaponBadgeRef.current = { weapon: nextW, timer: QUICK_WEAPON_BADGE_SEC };
    if (weaponWheelRef.current.open) {
      weaponWheelRef.current.open = false;
      setWeaponWheelUi((prev) => ({
        ...prev,
        open: false,
        selected: nextW,
        topSlotWeapon: topThrowableRef.current,
      }));
    }
  }, []);

  const switchTopThrowable = useCallback(() => {
    const nextTop = toggleThrowableWeapon(topThrowableRef.current);
    topThrowableRef.current = nextTop;
    audioRef.current.playWeaponSwitch();

    if (weaponWheelRef.current.open) {
      const wState = weaponWheelRef.current;
      wState.topSlotWeapon = nextTop;
      if (isThrowableWeapon(wState.selected)) {
        wState.selected = nextTop;
      }
      wState.lastSyncMs = performance.now();
      setWeaponWheelUi({
        open: true,
        selected: wState.selected,
        topSlotWeapon: nextTop,
        dx: wState.dx,
        dy: wState.dy,
        ammo: playerRef.current.pistolAmmo ?? PISTOL_MAG_SIZE,
        magSize: playerRef.current.pistolMagSize ?? PISTOL_MAG_SIZE,
        molotovAmmo: playerRef.current.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
        molotovMaxAmmo: playerRef.current.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
        grenadeAmmo: playerRef.current.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
        grenadeMaxAmmo: playerRef.current.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
      });
    } else if (isThrowableWeapon(playerRef.current.equippedWeapon ?? 'unarmed')) {
      playerRef.current.equippedWeapon = nextTop;
      quickWeaponBadgeRef.current = { weapon: nextTop, timer: QUICK_WEAPON_BADGE_SEC };
      forceHudSyncRef.current = true;
    }
  }, []);

  useEffect(() => {

    const matchesKeyBind = (binding: string, code: string): boolean => {
      if (!binding || binding === 'none') return false;
      if (binding === code) return true;
      if (binding === 'ShiftLeft' && code === 'ShiftRight') return true;
      if (binding === 'ShiftRight' && code === 'ShiftLeft') return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (settingsModalOpenRef.current && settingsCapturingRef.current) {
        return;
      }

      activeInputDeviceRef.current = 'kbm';
      audioRef.current.unlock();
      radioPlayerRef.current.unlockFromGesture();
      const code = e.code;
      const pcB = pcControlsRef.current.bindings;

      if (e.code === 'F11') {
        e.preventDefault();
        handleToggleFullscreen();
        return;
      }

      if (settingsModalOpenRef.current) {
        if (code === 'Escape' || code === 'KeyO') {
          e.preventDefault();
          setSettingsModalOpen(false);
        }
        return;
      }

      if (mapModalOpenRef.current) {
        if (code === 'Escape' || matchesKeyBind(pcB.map, code)) {
          e.preventDefault();
          setMapModalOpen(false);
        }
        return;
      }

      if (isDevMenuToggleKey(e.key) && !e.repeat) {
        if (phaseRef.current === 'playing' || devMenuOpenRef.current) {
          e.preventDefault();
          handleToggleDevMenu();
          return;
        }
      }

      if (devMenuOpenRef.current) {
        if (code === 'Escape') {
          e.preventDefault();
          setDevMenuOpen(false);
        }
        return;
      }

      if (phaseRef.current === 'title') {
        if (code === 'Enter' || code === 'Space') {
          e.preventDefault();
          startGame();
        } else if (matchesKeyBind(pcB.map, code) && !e.repeat) {
          e.preventDefault();
          handleOpenMap();
        } else if (code === 'KeyO' && !e.repeat) {
          e.preventDefault();
          handleOpenSettings();
        }
        return;
      }

      if (code === 'Escape' || matchesKeyBind(pcB.pause, code)) {
        e.preventDefault();
        togglePause();
        return;
      }

      if (code === 'KeyO' && !e.repeat) {
        e.preventDefault();
        handleOpenSettings();
        return;
      }

      if (phaseRef.current !== 'playing') {
        if (phaseRef.current === 'gameover' && (code === 'Enter' || code === 'Space')) {
          e.preventDefault();
          resetWorld('playing');
        }
        return;
      }

      if (
        weaponWheelRef.current.open &&
        !e.repeat &&
        (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'KeyQ' || code === 'KeyE')
      ) {
        e.preventDefault();
        switchTopThrowable();
        return;
      }

      if (matchesKeyBind(pcB.map, code) && !e.repeat) {
        e.preventDefault();
        handleOpenMap();
        return;
      } else if (matchesKeyBind(pcB.interact, code) && !e.repeat) {
        justPressedRef.current.interact = true;
      } else if (matchesKeyBind(pcB.horn, code) && !e.repeat) {
        justPressedRef.current.honk = true;
      } else if (matchesKeyBind(pcB.mission, code) && !e.repeat) {
        justPressedRef.current.mission = true;
      } else if (matchesKeyBind(pcB.jumpOrHandbrake, code) && !e.repeat) {
        justPressedRef.current.jump = true;
      } else if (matchesKeyBind(pcB.lookBehind, code)) {
        lookBehindRef.current = true;
      } else if (
        pcB.headlights &&
        pcB.headlights !== 'none' &&
        matchesKeyBind(pcB.headlights, code) &&
        !e.repeat
      ) {
        headlightsManualRef.current = !headlightsManualRef.current;
        showToast(headlightsManualRef.current ? 'Luces: Encendidas' : 'Luces: Apagadas', 1.5);
      } else if (matchesKeyBind(pcB.weather, code) && !e.repeat) {
        handleCycleWeather();
      } else if (matchesKeyBind(pcB.camera, code) && !e.repeat) {
        handleCycleCamera();
      } else if (matchesKeyBind(pcB.mute, code) && !e.repeat) {
        handleToggleMute();
      } else if (matchesKeyBind(pcB.reload, code) && !e.repeat) {
        reloadRequestedRef.current = true;
      } else if (matchesKeyBind(pcB.missionBoard, code) && !e.repeat) {
        setMissionBoardOpen((prev) => !prev);
      } else if (matchesKeyBind(pcB.quickWeaponSwitch, code) && !e.repeat) {
        e.preventDefault();
        triggerQuickWeaponCycle();
      } else if (matchesKeyBind(pcB.weaponWheel, code)) {
        e.preventDefault();
        if (playerRef.current.vehicleId) {
          // Inside a vehicle, Weapon Wheel is disabled: single tap cycles weapons cleanly with 2s circular badge
          if (!e.repeat) {
            triggerQuickWeaponCycle();
          }
        } else if (!e.repeat && !weaponWheelRef.current.open) {
          if (radioWheelRef.current.open) {
            radioWheelRef.current.open = false;
            setRadioWheelUi((prev) => ({ ...prev, open: false }));
          }
          const curW = playerRef.current.equippedWeapon ?? 'unarmed';
          if (isThrowableWeapon(curW)) {
            topThrowableRef.current = curW;
          }
          const topActive = topThrowableRef.current;
          const isTop = isThrowableWeapon(curW);
          const initDx = isTop ? 0 : curW === 'pistol' ? 46 : -46;
          const initDy = isTop ? -52 : 24;
          wheelLastPointerRef.current.active = false;
          weaponWheelRef.current = {
            open: true,
            selected: curW,
            topSlotWeapon: topActive,
            dx: initDx,
            dy: initDy,
            lastSyncMs: performance.now(),
          };
          draggingLookRef.current.active = false;
          setMissionBoardOpen(false);
          setWeaponWheelUi({
            open: true,
            selected: curW,
            topSlotWeapon: topActive,
            dx: initDx,
            dy: initDy,
            ammo: playerRef.current.pistolAmmo ?? PISTOL_MAG_SIZE,
            magSize: playerRef.current.pistolMagSize ?? PISTOL_MAG_SIZE,
            molotovAmmo: playerRef.current.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
            molotovMaxAmmo: playerRef.current.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
            grenadeAmmo: playerRef.current.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
            grenadeMaxAmmo: playerRef.current.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
          });
        }
      }

      keysHeldRef.current[code] = true;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const pcB = pcControlsRef.current.bindings;
      keysHeldRef.current[e.code] = false;
      if (matchesKeyBind(pcB.lookBehind, e.code)) {
        lookBehindRef.current = false;
      } else if (matchesKeyBind(pcB.weaponWheel, e.code)) {
        e.preventDefault();
        if (weaponWheelRef.current.open) {
          const chosen = weaponWheelRef.current.selected;
          if (isThrowableWeapon(chosen)) {
            topThrowableRef.current = chosen;
          }
          weaponWheelRef.current.open = false;
          wheelLastPointerRef.current.active = false;
          if ((playerRef.current.equippedWeapon ?? 'unarmed') !== chosen) {
            playerRef.current.equippedWeapon = chosen;
            audioRef.current.playWeaponSwitch();
          }
          setWeaponWheelUi((prev) => ({ ...prev, open: false, selected: chosen }));
        }
      }
    };

    const clearInputs = () => {
      audioRef.current.silenceLoops();
      keysHeldRef.current = {};
      lookBehindRef.current = false;
      steerInputRef.current = 0;
      draggingLookRef.current.active = false;
      wheelLastPointerRef.current.active = false;
      mouseButtonsHeldRef.current = {};
      mouseButtonJustPressedRef.current = {};
      reloadRequestedRef.current = false;
      if (weaponWheelRef.current.open) {
        weaponWheelRef.current.open = false;
        setWeaponWheelUi((prev) => ({ ...prev, open: false }));
      }
      if (radioWheelRef.current.open) {
        radioWheelRef.current.open = false;
        setRadioWheelUi((prev) => ({ ...prev, open: false }));
      }
    };

    const onGamepadConnected = (ev: GamepadEvent) => {
      const pad = ev.gamepad ?? selectActiveGamepad(navigator.getGamepads?.() ?? [], null);
      if (!pad) return;
      const profile = detectGamepadProfile(pad.id);
      const label = getGamepadDisplayName(profile);
      gamepadIndexRef.current = pad.index;
      gamepadStatusRef.current = { connected: true, profile, label };
      setHud((prev) => ({
        ...prev,
        gamepadConnected: true,
        gamepadProfile: profile,
        gamepadLabel: label,
      }));
      showToast(`Mando ${label} conectado`, 2.5);
    };

    const onGamepadDisconnected = (ev: GamepadEvent) => {
      if (ev.gamepad && gamepadIndexRef.current === ev.gamepad.index) {
        gamepadIndexRef.current = null;
      }
      const remaining = selectActiveGamepad(navigator.getGamepads?.() ?? [], null);
      if (remaining) {
        const profile = detectGamepadProfile(remaining.id);
        const label = getGamepadDisplayName(profile);
        gamepadIndexRef.current = remaining.index;
        gamepadStatusRef.current = { connected: true, profile, label };
        setHud((prev) => ({
          ...prev,
          gamepadConnected: true,
          gamepadProfile: profile,
          gamepadLabel: label,
        }));
      } else {
        gamepadStatusRef.current = { connected: false, profile: 'generic', label: '' };
        setHud((prev) => ({
          ...prev,
          gamepadConnected: false,
          gamepadProfile: 'generic',
          gamepadLabel: '',
        }));
        showToast('Control desconectado', 2.0);
      }
    };

    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    const onPointerMouseClearGp = () => {
      clearGamepadMenuFocus();
    };

    const onWindowGestureUnlock = () => {
      audioRef.current.unlock();
      radioPlayerRef.current.unlockFromGesture();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerdown', onWindowGestureUnlock, { passive: true });
    window.addEventListener('pointermove', onPointerMouseClearGp, { passive: true });
    window.addEventListener('blur', clearInputs);
    window.addEventListener('gamepadconnected', onGamepadConnected);
    window.addEventListener('gamepaddisconnected', onGamepadDisconnected);
    document.addEventListener('visibilitychange', clearInputs);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onWindowGestureUnlock);
      window.removeEventListener('pointermove', onPointerMouseClearGp);
      window.removeEventListener('blur', clearInputs);
      window.removeEventListener('gamepadconnected', onGamepadConnected);
      window.removeEventListener('gamepaddisconnected', onGamepadDisconnected);
      document.removeEventListener('visibilitychange', clearInputs);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [handleCycleCamera, handleCycleWeather, handleOpenMap, handleOpenSettings, handleToggleDevMenu, handleToggleFullscreen, handleToggleMute, resetWorld, showToast, startGame, togglePause, triggerQuickWeaponCycle]);

  useEffect(() => {
    if (!hud.gamepadConnected) {
      clearGamepadMenuFocus();
      return;
    }
    const selector = settingsModalOpen
      ? '[data-gp-menu="graphics"]'
      : mapModalOpen
      ? null
      : hud.phase === 'title'
      ? '[data-gp-menu="title"]'
      : hud.phase === 'paused' || hud.phase === 'gameover'
      ? '[data-gp-menu="status"]'
      : missionBoardOpen
      ? '[data-gp-menu="mission-board"]'
      : null;

    if (!selector) {
      clearGamepadMenuFocus();
      return;
    }
    const raf = requestAnimationFrame(() => {
      const container = document.querySelector<HTMLElement>(selector);
      if (container) ensureDefaultGamepadFocus(container);
    });
    return () => cancelAnimationFrame(raf);
  }, [hud.gamepadConnected, hud.phase, mapModalOpen, missionBoardOpen, settingsModalOpen]);

  const actionsRef = useRef({
    startGame,
    togglePause,
    handleCycleCamera,
    handleOpenMap,
    resetWorld,
  });
  actionsRef.current = {
    startGame,
    togglePause,
    handleCycleCamera,
    handleOpenMap,
    resetWorld,
  };

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();
    isSoftwareGlRef.current = isSoftwareGl;
    const initSettings = loadGraphicsSettings(isSoftwareGl);
    setGraphicsSettings(initSettings);
    graphicsSettingsRef.current = initSettings;
    budgetsRef.current = computeEffectiveBudgets(initSettings);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    const baseDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(baseDpr * initSettings.resolutionScale);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = !isSoftwareGl && budgetsRef.current.shadowMapSize > 0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('data-testid', 'game-canvas');
    mount.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    maxAnisotropyRef.current = renderer.capabilities.getMaxAnisotropy();

    const scene = new THREE.Scene();

    const envCubemaps = createOutdoorEnvironmentCubemaps(renderer);
    let activeEnvIsNight = weatherRef.current.current === 'night';
    scene.environment = activeEnvIsNight ? envCubemaps.nightTexture : envCubemaps.dayTexture;

    const camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.5,
      2400
    );
    camera.position.set(45, 22, 48);

    const compressionCaps = detectTextureCompressionCaps(renderer);
    const weatherRig = createWeather3DRig(scene, isSoftwareGl);
    weatherRigRef.current = weatherRig;
    weatherRig.applyGraphicsSettings(budgetsRef.current, isSoftwareGl);
    const startupHourRaw = new URLSearchParams(window.location.search).get('hour');
    const startupHourParam =
      startupHourRaw !== null && startupHourRaw.trim() !== ''
        ? Number(startupHourRaw)
        : Number.NaN;
    if (Number.isFinite(startupHourParam)) {
      weatherRig.setSolarTimeHours(startupHourParam);
    } else if (weatherRef.current.current === 'night') {
      weatherRig.setSolarTimeHours(22.5);
    }
    const worldProps = createCaldasWorldProps3D(
      scene,
      Math.min(maxAnisotropyRef.current, initSettings.anisotropy),
      compressionCaps
    );
    worldPropsRef.current = worldProps;
    if (placesRef.current.length > 0) {
      worldProps.setLivePlaces(placesRef.current);
    }

    // Dual Farola Headlights (two SpotLights originating strictly from the 2 farolas)
    const headlightMainBeam = new THREE.SpotLight(0xfff4d6, 0, 24, 0.40, 0.68, 1.0);
    const headlightWideFill = new THREE.SpotLight(0xfff4d6, 0, 24, 0.40, 0.68, 1.0);
    const headlightMainTarget = new THREE.Object3D();
    const headlightFillTarget = new THREE.Object3D();
    headlightMainBeam.target = headlightMainTarget;
    headlightWideFill.target = headlightFillTarget;
    scene.add(headlightMainBeam, headlightWideFill, headlightMainTarget, headlightFillTarget);

    // Dual Left & Right Rear Taillight SpotLights (strictly pure RED, strictly rearward-aimed so ZERO light enters car interior)
    const taillightLeft = new THREE.SpotLight(0xff0000, 0, 9.5, 0.92, 0.78, 1.8);
    const taillightRight = new THREE.SpotLight(0xff0000, 0, 9.5, 0.92, 0.78, 1.8);
    const taillightLeftTarget = new THREE.Object3D();
    const taillightRightTarget = new THREE.Object3D();
    taillightLeft.target = taillightLeftTarget;
    taillightRight.target = taillightRightTarget;
    const sirenLightRed = new THREE.PointLight(0xef4444, 0, 26, 1.6);
    const sirenLightBlue = new THREE.PointLight(0x3b82f6, 0, 26, 1.6);
    scene.add(
      taillightLeft,
      taillightRight,
      taillightLeftTarget,
      taillightRightTarget,
      sirenLightRed,
      sirenLightBlue
    );

    const particles3d = new ParticlePool3D(scene, 420);
    particles3dRef.current = particles3d;
    const puddleField3d = new PuddleField3D(scene, isSoftwareGl);
    puddleField3dRef.current = puddleField3d;
    const bulletDecals3d = createBulletDecalPool3D(scene);
    bulletDecals3dRef.current = bulletDecals3d;
    const dynamicLightPool3d = new DynamicLightPool3D(scene);
    dynamicLightPool3dRef.current = dynamicLightPool3d;
    const fireFx3d = new FireFx3D(scene);
    fireFx3dRef.current = fireFx3d;

    const playerRig = createCharacterGroup({
      shirtColor: '#10b981',
      hairColor: '#111827',
      isPlayer: true,
      isSoftwareGl,
    });
    scene.add(playerRig.root);

    const ejectedNpcRig = createCharacterGroup({
      shirtColor: '#334155',
      hairColor: '#111827',
      isSoftwareGl,
    });
    ejectedNpcRig.root.visible = false;
    scene.add(ejectedNpcRig.root);

    const ejectedPoliceRig = createCharacterGroup({
      shirtColor: '#15803d',
      hairColor: '#111827',
      isPolice: true,
      isSoftwareGl,
    });
    ejectedPoliceRig.root.visible = false;
    scene.add(ejectedPoliceRig.root);

    const vehicleRigPool = new VehicleRigPool(isSoftwareGl);
    const pedRigPool = new CharacterRigPool(isSoftwareGl);
    const vehicleRigs = new Map<string, VehicleRig>();
    const pedRigs = new Map<string, CharacterRig>();

    const activeVehIds = new Set<string>();
    const activePedIds = new Set<string>();
    const _entityFrustum = new THREE.Frustum();
    const _entityProjMat = new THREE.Matrix4();
    const _entitySphere = new THREE.Sphere();
    const _vehPoseScratch = createIndependentVehiclePoseScratch();
    const _vehCgVec = new THREE.Vector3();
    const _vehCgEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    const _hlDualScratch = createDualHeadlightEmitterSetScratch();
    const _hlSrcWorld = new THREE.Vector3();
    const _hlMainWorld = new THREE.Vector3();
    const _tlPoseScratch = createTaillightEmitterSetScratch();
    const _tlSrcWorld = new THREE.Vector3();
    const _tlTgtWorld = new THREE.Vector3();
    const _molotovFlameWorldPos = new THREE.Vector3();
    let heldMolotovFlamePos: THREE.Vector3 | null = null;
    const _slopeScratch = { pitch: 0, roll: 0 };
    const _glowSlopeScratch = { pitch: 0, roll: 0 };
    let tailSpotSmooth = 0;

    const syncEntitiesToScene = (
      dt: number,
      timeSec: number,
      nightAmount: number,
      headlightsOn: boolean,
      prewarmAll = false,
      dynamicLodScale = 1.0,
      cachedSeatedVeh: Vehicle | null = null
    ) => {
      const vehicles = vehiclesRef.current;
      const peds = pedestriansRef.current;
      const player = playerRef.current;
      const camX = camera.position.x;
      const camZ = camera.position.z;
      const gSettings = graphicsSettingsRef.current;
      const budgets = budgetsRef.current;
      const shadowsEnabled = !isSoftwareGl && budgets.shadowMapSize > 0;

      if (!prewarmAll) {
        _entityProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        _entityFrustum.setFromProjectionMatrix(_entityProjMat);
      }

      const lodScale = Math.max(0.65, Math.min(1.05, dynamicLodScale));
      const VEH_CULL_DIST_SQ = budgets.vehicleCullDistM * budgets.vehicleCullDistM;
      const vehLod1Dist = budgets.vehicleLod1DistM * lodScale;
      const vehLod2Dist = budgets.vehicleLod2DistM * lodScale;
      const VEH_LOD1_DIST_SQ = vehLod1Dist * vehLod1Dist;
      const VEH_LOD2_DIST_SQ = vehLod2Dist * vehLod2Dist;
      const VEH_SHADOW_DIST_SQ = 72 * 72;
      const VEH_DETAIL_DIST_SQ = 95 * 95;
      const PED_CULL_DIST_SQ = budgets.pedCullDistM * budgets.pedCullDistM;
      const pedLod1Dist = budgets.pedLod1DistM * lodScale;
      const PED_LOD1_DIST_SQ = pedLod1Dist * pedLod1Dist;
      const PED_SHADOW_DIST_SQ = 42 * 42;
      const PED_ANIM_DIST_SQ = Math.min(78 * 78, PED_LOD1_DIST_SQ + 25 * 25);

      activeVehIds.clear();
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        activeVehIds.add(v.id);
        let rig = vehicleRigs.get(v.id);
        if (rig && rig.kind !== v.kind) {
          if (playerRig.root.parent === rig.driverSeatAnchor) {
            scene.add(playerRig.root);
          }
          vehicleRigs.delete(v.id);
          vehicleRigPool.release(rig);
          rig = undefined;
        }
        if (!rig) {
          rig = vehicleRigPool.acquire(v);
          vehicleRigs.set(v.id, rig);
          scene.add(rig.root);
        }

        const vx = lngToX(v.lng);
        const vz = latToZ(v.lat);
        const isPlayerVeh = v.occupiedBy === 'player';
        const dxCam = vx - camX;
        const dzCam = vz - camZ;
        const camDistSq = dxCam * dxCam + dzCam * dzCam;

        // Distance-cull far NPC vehicles hidden behind Caldas buildings & fog (bypassed during startup pre-warm)
        if (!prewarmAll && !isPlayerVeh && camDistSq > VEH_CULL_DIST_SQ) {
          if (rig.root.visible) rig.root.visible = false;
          continue;
        }

        const gy = groundHeightAtXZ(vx, vz);

        if (!prewarmAll && !isPlayerVeh) {
          _entitySphere.center.set(vx, gy + 1.1, vz);
          _entitySphere.radius = Math.max(2.6, v.lengthM * 0.78);
          if (!_entityFrustum.intersectsSphere(_entitySphere)) {
            if (rig.root.visible) rig.root.visible = false;
            continue;
          }
        }
        if (!rig.root.visible) rig.root.visible = true;

        const vehLod: 0 | 1 | 2 =
          !prewarmAll && !isPlayerVeh
            ? camDistSq > VEH_LOD2_DIST_SQ
              ? 2
              : camDistSq > VEH_LOD1_DIST_SQ
              ? 1
              : 0
            : 0;
        const useLod1 = vehLod > 0;
        setVehicleLodAndShadow(
          rig,
          vehLod,
          shadowsEnabled && vehLod === 0 && (isPlayerVeh || camDistSq < VEH_SHADOW_DIST_SQ)
        );

        let vehBaseY = gy + 0.14;
        let vehChassisY = 0;
        let vehChassisPitch = 0;
        let vehChassisRoll = 0;

        const vertY = v.verticalY ?? 0;
        const hull = getVehicleHullBounds(v.kind);
        const fallAng = v.kind === 'moto' ? (v.fallAngle ?? 0) : 0;
        const isMotoFallen = v.kind === 'moto' && (Boolean(v.fallen) || Math.abs(fallAng) > 0.01);
        const rawBodyPitch =
          v.bodyPitch !== undefined && Number.isFinite(v.bodyPitch) ? v.bodyPitch : 0;
        const rawBodyRoll =
          v.bodyRoll !== undefined && Number.isFinite(v.bodyRoll) ? v.bodyRoll : 0;
        const isCarTumblingOrFlipped =
          v.kind !== 'moto' &&
          (Boolean(v.fallen) ||
            Math.abs(rawBodyRoll) > 0.28 ||
            Math.abs(rawBodyPitch) > 0.30 ||
            Math.abs(v.rollVel ?? 0) > 1.2 ||
            Math.abs(v.pitchVel ?? 0) > 1.2);
        const isMotoAirFlip =
          v.kind === 'moto' &&
          (Math.abs(rawBodyPitch) > 0.45 || Math.abs(v.pitchVel ?? 0) > 1.35);

        if (vehLod === 2) {
          vehBaseY = surfaceHeightAtXZ(vx, vz);
          const rootWorldY =
            v.bodyY !== undefined && Number.isFinite(v.bodyY) ? v.bodyY : vehBaseY + vertY;
          rig.root.position.set(vx, rootWorldY, vz);
          rig.root.rotation.y = -v.heading;
          if (isCarTumblingOrFlipped) {
            _vehCgEuler.set(rawBodyRoll, 0, rawBodyPitch, 'XYZ');
            _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
            rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
            rig.chassisPivot.rotation.set(rawBodyRoll, 0, rawBodyPitch);
            rig.wheelsGroup.position.copy(rig.chassisPivot.position);
            rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
          } else {
            rig.chassisPivot.position.set(0, 0, 0);
            rig.chassisPivot.rotation.set(isMotoFallen ? fallAng : 0, 0, isMotoAirFlip ? rawBodyPitch : 0);
            rig.wheelsGroup.position.set(0, 0, 0);
            rig.wheelsGroup.rotation.set(0, 0, 0);
          }
          continue;
        }

        if (vehLod === 0 && (isPlayerVeh || camDistSq < VEH_DETAIL_DIST_SQ)) {
          // 2-Part Independent Wheel-Driven Vehicle Architecture:
          // Wheel ground samples drive continuous bodyY/bodyPitch/bodyRoll so crossing curbs & ramps
          // moves each axle organically, while overturned/airborne vehicles tumble around their 3D CG!
          const spec = getVehicleChassisSpec(v.kind);
          const pose = computeIndependentWheelAndChassisPoseInPlace(
            v.kind,
            vx,
            vz,
            v.heading,
            v.steerAngle,
            v.pitchImpulse,
            v.rollAngle ?? 0,
            v.suspOffset ?? 0,
            surfaceHeightAtXZ,
            _vehPoseScratch
          );
          vehBaseY = pose.baseY;
          const rootWorldY =
            v.bodyY !== undefined && Number.isFinite(v.bodyY) ? v.bodyY : vehBaseY + vertY;
          const heightAboveGround = Math.max(0, rootWorldY - vehBaseY);
          rig.root.position.set(vx, rootWorldY, vz);
          rig.root.rotation.y = -v.heading;

          // Keep contact shadow pinned strictly to ground surface even when launched high
          rig.shadowMesh.position.y = Math.max(vehBaseY - rootWorldY + 0.025, -14.0);
          const shScale = Math.max(0.45, 1 - heightAboveGround * 0.09);
          rig.shadowMesh.scale.set(v.lengthM * 1.18 * shScale, 1, v.widthM * 1.35 * shScale);

          // Kinetic chassis shudder on collision (pure physical game feel — zero white damage flash!)
          const shudder = v.impactShudder ?? 0;
          const shudderWave = shudder > 0.01 ? Math.sin(timeSec * 56) * shudder : 0;
          const shudderY = shudderWave * 0.022;
          const shudderPitch = shudderWave * 0.024;
          const shudderRoll = Math.cos(timeSec * 48) * shudder * 0.036;

          const maxPitch = v.kind === 'moto' ? 0.68 : 0.44;
          const maxRoll = v.kind === 'moto' ? 0.78 : 0.40;
          const physPitch = isCarTumblingOrFlipped || isMotoAirFlip
            ? rawBodyPitch + v.pitchImpulse * 0.3
            : v.bodyPitch !== undefined && Number.isFinite(v.bodyPitch)
            ? Math.max(-maxPitch, Math.min(maxPitch, v.bodyPitch + v.pitchImpulse + shudderPitch))
            : Math.max(-maxPitch, Math.min(maxPitch, pose.chassisPitch + shudderPitch));
          const physRoll = isCarTumblingOrFlipped
            ? rawBodyRoll + (v.rollAngle ?? 0) * 0.3
            : v.kind === 'moto'
            ? Math.max(-maxRoll, Math.min(maxRoll, (v.rollAngle ?? 0) + shudderRoll))
            : v.bodyRoll !== undefined && Number.isFinite(v.bodyRoll)
            ? Math.max(-maxRoll, Math.min(maxRoll, v.bodyRoll + (v.rollAngle ?? 0) + shudderRoll))
            : Math.max(-maxRoll, Math.min(maxRoll, pose.chassisRoll + shudderRoll));

          if (isCarTumblingOrFlipped) {
            // Dynamic 360° car rollover/tumble around CG: wheels remain bolted inside fenders
            _vehCgEuler.set(physRoll, 0, physPitch, 'XYZ');
            _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
            rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
            rig.chassisPivot.rotation.set(physRoll, 0, physPitch);
            rig.wheelsGroup.position.copy(rig.chassisPivot.position);
            rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
            for (let w = 0; w < rig.wheelHubs.length; w++) {
              const wm = spec.wheels[w];
              if (wm) rig.wheelHubs[w].position.set(wm.x, wm.radius, wm.z);
            }
          } else if (isMotoFallen) {
            if (isMotoAirFlip || heightAboveGround > 0.18) {
              _vehCgEuler.set(fallAng, 0, physPitch, 'XYZ');
              _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
              rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
              rig.chassisPivot.rotation.set(fallAng, 0, physPitch);
              rig.wheelsGroup.position.copy(rig.chassisPivot.position);
              rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
            } else {
              // Toppled motorcycle resting/sliding on asphalt side
              const fallLiftY = Math.abs(Math.sin(fallAng)) * 0.22;
              rig.chassisPivot.position.set(0, fallLiftY, 0);
              rig.chassisPivot.rotation.z = physPitch * 0.35;
              rig.chassisPivot.rotation.x = fallAng;
              rig.wheelsGroup.position.set(0, fallLiftY, 0);
              rig.wheelsGroup.rotation.x = fallAng;
              rig.wheelsGroup.rotation.z = physPitch * 0.25;
            }
            for (let w = 0; w < rig.wheelHubs.length; w++) {
              const wm = spec.wheels[w];
              if (wm) rig.wheelHubs[w].position.x = wm.x;
            }
          } else if (isMotoAirFlip) {
            _vehCgEuler.set(physRoll, 0, physPitch, 'XYZ');
            _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
            rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
            rig.chassisPivot.rotation.set(physRoll, 0, physPitch);
            rig.wheelsGroup.position.copy(rig.chassisPivot.position);
            rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
          } else {
            const targetChassisY = pose.chassisY + shudderY;
            if (dt > 0) {
              rig.chassisPivot.position.x = THREE.MathUtils.damp(
                rig.chassisPivot.position.x,
                0,
                18,
                dt
              );
              rig.chassisPivot.position.y = THREE.MathUtils.damp(
                rig.chassisPivot.position.y,
                targetChassisY,
                18,
                dt
              );
              rig.chassisPivot.position.z = THREE.MathUtils.damp(
                rig.chassisPivot.position.z,
                0,
                18,
                dt
              );
              rig.chassisPivot.rotation.z = THREE.MathUtils.damp(
                rig.chassisPivot.rotation.z,
                physPitch,
                16,
                dt
              );
              rig.chassisPivot.rotation.x = THREE.MathUtils.damp(
                rig.chassisPivot.rotation.x,
                physRoll,
                18,
                dt
              );
            } else {
              rig.chassisPivot.position.set(0, targetChassisY, 0);
              rig.chassisPivot.rotation.z = physPitch;
              rig.chassisPivot.rotation.x = physRoll;
            }
            if (v.kind === 'moto') {
              rig.wheelsGroup.position.set(0, 0, 0);
              rig.wheelsGroup.rotation.set(rig.chassisPivot.rotation.x, 0, 0);
            } else {
              rig.wheelsGroup.position.set(0, 0, 0);
              rig.wheelsGroup.rotation.set(0, 0, 0);
            }
          }

          const spinDelta = isMotoFallen || isCarTumblingOrFlipped ? 0 : (v.speed * dt) / rig.wheelRadius;
          const droops = v.wheelDroop;
          const isCrashingOrAirborne =
            (v.impactShudder ?? 0) >= 0.14 ||
            (v.impactStunTimer ?? 0) > 0.05 ||
            heightAboveGround >= 0.08 ||
            Math.abs(v.verticalVel ?? 0) >= 1.2 ||
            (v.groundedWheelCount !== undefined && v.groundedWheelCount === 0);

          for (let w = 0; w < rig.wheelHubs.length; w++) {
            const wp = pose.wheels[w];
            const wm = spec.wheels[w];
            const hub = rig.wheelHubs[w];
            const droopW = droops ? droops[w] : 0;

            if (isMotoFallen || isCarTumblingOrFlipped || isMotoAirFlip) {
              hub.position.set(wm.x, wm.radius, wm.z);
              hub.rotation.x = 0;
            } else {
              const exactLocalY = wp.worldY - rootWorldY;
              hub.position.x = wm.x;
              hub.position.y = computeWheelVisualHubY({
                wheelRadius: wm.radius,
                wheelX: wm.x,
                wheelZ: wm.z,
                exactLocalY,
                droop: droopW,
                chassisY: rig.chassisPivot.position.y,
                chassisPitch: rig.chassisPivot.rotation.z,
                chassisRoll: rig.chassisPivot.rotation.x,
                isMoto: v.kind === 'moto',
                isCrashingOrAirborne,
              });
              hub.rotation.x =
                v.kind !== 'moto' && (isCrashingOrAirborne || droopW > 0.002)
                  ? rig.chassisPivot.rotation.x * 0.25
                  : 0;
            }

            if (wp.steerYaw !== 0 || hub.rotation.y !== 0) {
              hub.rotation.y =
                dt > 0 ? THREE.MathUtils.damp(hub.rotation.y, wp.steerYaw, 14, dt) : wp.steerYaw;
            }
            if (spinDelta !== 0) {
              rig.wheels[w].rotation.z -= spinDelta;
            }
          }

          // Wheelie / Stoppie true-axle pivoting for motorcycles:
          // keeps the grounded tire flush on asphalt while the lifted tire tracks the fork/swingarm in lockstep!
          if (!isMotoFallen && !isMotoAirFlip && v.kind === 'moto' && rig.wheelHubs.length >= 2 && heightAboveGround < 0.08) {
            const motoPitch = v.motoPitchAngle ?? 0;
            const curTheta = rig.chassisPivot.rotation.z;
            const cosT = Math.cos(curTheta);
            const sinT = Math.sin(curTheta);
            const frontWm = spec.wheels[0];
            const rearWm = spec.wheels[1];
            const r = spec.wheelRadius;
            const frontHub = rig.wheelHubs[0];
            const rearHub = rig.wheelHubs[1];

            if (motoPitch > 0.035 && curTheta > 0.02) {
              const stuntT = Math.min(1, (motoPitch - 0.035) / 0.09);
              const rearGroundHubY = Math.max(0.06, pose.wheels[1].worldY - rootWorldY);
              const pivotShiftX = rearWm.x * (1 - cosT) + r * sinT;
              const pivotShiftY = rearGroundHubY - rearWm.x * sinT - r * cosT;
              const baseY = rig.chassisPivot.position.y;
              rig.chassisPivot.position.x = pivotShiftX * stuntT;
              rig.chassisPivot.position.y = baseY + (pivotShiftY - baseY) * stuntT;

              const frontForkX = rig.chassisPivot.position.x + frontWm.x * cosT - r * sinT;
              const frontForkY = rig.chassisPivot.position.y + frontWm.x * sinT + r * cosT;
              const baseFrontY = frontHub.position.y;
              frontHub.position.x = frontWm.x + (frontForkX - frontWm.x) * stuntT;
              frontHub.position.y = baseFrontY + (frontForkY - baseFrontY) * stuntT;
              rearHub.position.y = rearHub.position.y + (rearGroundHubY - rearHub.position.y) * stuntT;
            } else if (motoPitch < -0.035 && curTheta < -0.02) {
              const stuntT = Math.min(1, (-motoPitch - 0.035) / 0.09);
              const frontGroundHubY = Math.max(0.06, pose.wheels[0].worldY - rootWorldY);
              const pivotShiftX = frontWm.x * (1 - cosT) + r * sinT;
              const pivotShiftY = frontGroundHubY - frontWm.x * sinT - r * cosT;
              const baseY = rig.chassisPivot.position.y;
              rig.chassisPivot.position.x = pivotShiftX * stuntT;
              rig.chassisPivot.position.y = baseY + (pivotShiftY - baseY) * stuntT;

              const rearSwingX = rig.chassisPivot.position.x + rearWm.x * cosT - r * sinT;
              const rearSwingY = rig.chassisPivot.position.y + rearWm.x * sinT + r * cosT;
              const baseRearY = rearHub.position.y;
              rearHub.position.x = rearWm.x + (rearSwingX - rearWm.x) * stuntT;
              rearHub.position.y = baseRearY + (rearSwingY - baseRearY) * stuntT;
              frontHub.position.y = frontHub.position.y + (frontGroundHubY - frontHub.position.y) * stuntT;
            }
          }
          if (rig.motoForkPivot) {
            rig.motoForkPivot.rotation.y =
              dt > 0
                ? THREE.MathUtils.damp(rig.motoForkPivot.rotation.y, -v.steerAngle, 14, dt)
                : -v.steerAngle;
          }
          if (rig.steeringWheel) {
            rig.steeringWheel.rotation.x =
              dt > 0
                ? THREE.MathUtils.damp(rig.steeringWheel.rotation.x, v.steerAngle * 2.2, 14, dt)
                : v.steerAngle * 2.2;
          }

          vehChassisY = rig.chassisPivot.position.y;
          vehChassisPitch = rig.chassisPivot.rotation.z;
          vehChassisRoll = rig.chassisPivot.rotation.x;
        } else {
          vehBaseY = surfaceHeightAtXZ(vx, vz);
          const rootWorldY =
            v.bodyY !== undefined && Number.isFinite(v.bodyY) ? v.bodyY : vehBaseY + vertY;
          rig.root.position.set(vx, rootWorldY, vz);
          rig.root.rotation.y = -v.heading;
          rig.shadowMesh.position.y = Math.max(vehBaseY - rootWorldY + 0.025, -14.0);
          if (isCarTumblingOrFlipped) {
            _vehCgEuler.set(rawBodyRoll, 0, rawBodyPitch, 'XYZ');
            _vehCgVec.set(0, hull.cgY, 0).applyEuler(_vehCgEuler);
            rig.chassisPivot.position.set(-_vehCgVec.x, hull.cgY - _vehCgVec.y, -_vehCgVec.z);
            rig.chassisPivot.rotation.set(rawBodyRoll, 0, rawBodyPitch);
            rig.wheelsGroup.position.copy(rig.chassisPivot.position);
            rig.wheelsGroup.rotation.copy(rig.chassisPivot.rotation);
          } else if (isMotoFallen) {
            const fallLiftY = Math.abs(Math.sin(fallAng)) * 0.22;
            rig.chassisPivot.position.set(0, fallLiftY, 0);
            rig.chassisPivot.rotation.set(fallAng, 0, isMotoAirFlip ? rawBodyPitch : 0);
            rig.wheelsGroup.position.set(0, fallLiftY, 0);
            rig.wheelsGroup.rotation.set(fallAng, 0, isMotoAirFlip ? rawBodyPitch : 0);
          } else {
            rig.chassisPivot.position.set(0, 0, 0);
            rig.chassisPivot.rotation.set(0, 0, isMotoAirFlip ? rawBodyPitch : 0);
            rig.wheelsGroup.position.set(0, 0, 0);
            rig.wheelsGroup.rotation.set(0, 0, isMotoAirFlip ? rawBodyPitch : 0);
          }
        }

        const showNpcDriver = !useLod1 && (v.occupiedBy === 'npc' || Boolean(v.driverDead));
        if (rig.npcDriverSilhouette.visible !== showNpcDriver) {
          rig.npcDriverSilhouette.visible = showNpcDriver;
        }
        if (showNpcDriver) {
          if (v.driverDead) {
            rig.npcDriverSilhouette.rotation.set(0.18, 0.14, -0.52);
            rig.npcDriverSilhouette.position.set(0.08, -0.10, -0.02);
          } else if (
            rig.npcDriverSilhouette.rotation.z !== 0 ||
            rig.npcDriverSilhouette.position.y !== 0
          ) {
            rig.npcDriverSilhouette.rotation.set(0, 0, 0);
            rig.npcDriverSilhouette.position.set(0, 0, 0);
          }
        }
        if (rig.driverDoorPivot) {
          rig.driverDoorPivot.rotation.y = useLod1 ? 0 : -(v.doorOpenAngle ?? 0);
        }

        updateVehicleDamageVisuals(rig, v);
        updateVehicleWindowVisuals(rig, v);
        if (
          gSettings.particles &&
          (v.onFire || v.exploded || (v.hp > 0 && (v.hp < v.maxHp * 0.55 || v.waterDamaged))) &&
          phaseRef.current === 'playing'
        ) {
          v.smokeTimer -= dt;
          if (v.smokeTimer <= 0) {
            v.smokeTimer = v.onFire
              ? 0.045
              : v.waterDamaged
              ? 0.08
              : v.exploded
              ? 0.14
              : v.hp < v.maxHp * 0.25
              ? 0.07
              : 0.16;
            const hoodOff = v.kind === 'moto' ? 0.12 : v.lengthM * 0.34;
            const hoodX = vx + Math.cos(v.heading) * hoodOff;
            const hoodZ = vz + Math.sin(v.heading) * hoodOff;
            const wH = getWaterStateAtXZ(hoodX, hoodZ);
            const hoodBaseY = Math.max(
              surfaceHeightAtXZ(hoodX, hoodZ),
              wH.inWater ? wH.waterSurfaceY : -999
            );
            if (v.onFire) {
              particles3d.spawnAtXYZ(
                hoodX + (Math.random() - 0.5) * 0.6,
                hoodBaseY + 1.05,
                hoodZ + (Math.random() - 0.5) * 0.6,
                (Math.random() - 0.5) * 1.3,
                2.8 + Math.random() * 1.8,
                (Math.random() - 0.5) * 1.3,
                1.18,
                2.35,
                '#18181b',
                'smoke'
              );
            } else {
              particles3d.spawnAtXYZ(
                hoodX + (Math.random() - 0.5) * 0.35,
                hoodBaseY + 0.65,
                hoodZ + (Math.random() - 0.5) * 0.35,
                (Math.random() - 0.5) * 1.1,
                v.waterDamaged ? 2.2 + Math.random() * 1.2 : 1.6 + Math.random() * 1.0,
                (Math.random() - 0.5) * 1.1,
                v.waterDamaged ? 0.85 : 0.9,
                v.waterDamaged ? 1.55 : 1.45,
                v.waterDamaged
                  ? '#e2e8f0'
                  : v.exploded || v.hp < v.maxHp * 0.25
                  ? '#27272a'
                  : '#71717a',
                'smoke'
              );
            }
          }
        }
        if (
          gSettings.particles &&
          v.inWater &&
          Math.abs(v.speed) > 1.6 &&
          phaseRef.current === 'playing' &&
          Math.random() < dt * 16
        ) {
          const wV = getWaterStateAtXZ(vx, vz);
          if (wV.inWater) {
            const sideSign = Math.random() < 0.5 ? -1 : 1;
            const rx = -Math.sin(v.heading) * sideSign;
            const rz = Math.cos(v.heading) * sideSign;
            particles3d.spawnAtXYZ(
              vx + rx * (v.widthM * 0.45),
              wV.waterSurfaceY + 0.12,
              vz + rz * (v.widthM * 0.45),
              rx * (1.2 + Math.random() * 2.2),
              1.6 + Math.min(3.5, Math.abs(v.speed) * 0.22),
              rz * (1.2 + Math.random() * 2.2),
              0.45,
              0.85,
              Math.random() < 0.5 ? '#bae6fd' : '#f0f9ff',
              'spark'
            );
          }
        }

        const lightsActive =
          !v.waterDamaged &&
          (headlightsOn || (isPlayerVeh && headlightsManualRef.current) || v.sirenOn);
        if (rig.lastLightsActive !== lightsActive) {
          rig.lastLightsActive = lightsActive;
          rig.headlightLenses.emissiveIntensity = lightsActive ? 2.8 : 0.35;
        }

        // Rear taillights: ALWAYS strictly deep crimson RED, hysteresis + smooth damping -> ZERO flickering!
        if (v.occupiedBy === 'npc' && v.hp > 0 && Math.abs(v.speed) < 0.35) {
          rig.stoppedNpcHold = 0.25;
        } else if (rig.stoppedNpcHold > 0) {
          rig.stoppedNpcHold = Math.max(0, rig.stoppedNpcHold - dt);
        }
        const isStoppedNpc = rig.stoppedNpcHold > 0;
        const targetTlLevel = v.braking || v.reversing || isStoppedNpc ? 2 : lightsActive ? 1 : 0;
        rig.tailSmoothIntensity =
          dt > 0
            ? THREE.MathUtils.damp(rig.tailSmoothIntensity, targetTlLevel, 16, dt)
            : targetTlLevel;
        const tlSmooth = rig.tailSmoothIntensity;

        // Quantize material update gently (0..40) so smooth fade has zero flicker & zero wasted GPU state churn
        const tlQuant = Math.round(tlSmooth * 20);
        if (rig.lastTaillightState !== tlQuant) {
          rig.lastTaillightState = tlQuant;
          const norm = tlSmooth * 0.5; // 0..1
          const rCol = Math.round(0x88 + norm * (0xc8 - 0x88));
          const rEm = Math.round(0x5c + norm * (0xe6 - 0x5c));
          rig.taillightMat.color.setRGB(rCol / 255, 0.02 * (1 - norm), 0.02 * (1 - norm));
          rig.taillightMat.emissive.setRGB(rEm / 255, 0, 0);
          rig.taillightMat.emissiveIntensity = 0.22 + norm * 1.43;
        }

        // Dual left/right strictly-rearward pure RED taillight asphalt reflection pools,
        // pitched/rolled to match exact road slope so they NEVER clip or flicker on Andean hills!
        const showGroundGlow =
          vehLod === 0 && tlSmooth > 0.08 && !isMotoFallen && (isPlayerVeh || camDistSq < VEH_DETAIL_DIST_SQ);
        if (showGroundGlow) {
          const tlSet = computeTaillightEmitterPosesInPlace(
            v.kind,
            vx,
            vz,
            vehBaseY,
            vehChassisY,
            v.heading,
            vehChassisPitch,
            vehChassisRoll,
            surfaceHeightAtXZ,
            _tlPoseScratch
          );
          const airGap = Math.max(0, rig.root.position.y - vehBaseY);
          const airFade = Math.max(0.22, 1 - airGap * 0.42);
          const brakeBlend = Math.max(0, Math.min(1, tlSmooth - 1));
          const runBlend = Math.max(0, Math.min(1, tlSmooth));
          const baseOp =
            runBlend * (0.1 + 0.34 * nightAmount) + brakeBlend * (0.18 + 0.08 * nightAmount);
          const wantGroundHex = brakeBlend > 0.35 ? 0xe80000 : 0xc80000;
          if (rig.lastTailGroundHex !== wantGroundHex) {
            rig.lastTailGroundHex = wantGroundHex;
            rig.taillightGroundMat.color.setHex(wantGroundHex);
          }
          const wantGroundOp = baseOp * airFade;
          if (Math.abs(rig.lastTailGroundOpacity - wantGroundOp) > 0.004) {
            rig.lastTailGroundOpacity = wantGroundOp;
            rig.taillightGroundMat.opacity = wantGroundOp;
          }
          const midEm = tlSet.emitters[0];
          getTerrainSlopeXZInPlace(midEm.groundX, midEm.groundZ, v.heading, _glowSlopeScratch);
          for (let g = 0; g < rig.taillightGroundGlows.length; g++) {
            const glow = rig.taillightGroundGlows[g];
            const em = tlSet.emitters[g < tlSet.count ? g : 0];
            if (!glow.visible) glow.visible = true;
            glow.position.y = Math.max(-2.5, Math.min(0.45, em.groundY - rig.root.position.y));
            glow.rotation.set(_glowSlopeScratch.roll, 0, _glowSlopeScratch.pitch);
          }
        } else if (rig.taillightGroundGlows.length > 0 && rig.taillightGroundGlows[0].visible) {
          for (let g = 0; g < rig.taillightGroundGlows.length; g++) {
            rig.taillightGroundGlows[g].visible = false;
          }
        }

        if (rig.sirenRedMat && rig.sirenBlueMat) {
          const sirenState = v.sirenOn ? (Math.sin(timeSec * 14) > 0 ? 1 : 2) : 0;
          if (rig.lastSirenState !== sirenState) {
            rig.lastSirenState = sirenState;
            rig.sirenRedMat.emissiveIntensity = sirenState === 1 ? 4.4 : 0.2;
            rig.sirenBlueMat.emissiveIntensity = sirenState === 2 ? 4.4 : 0.2;
          }
        }

        // Scorch exploded chassis dark, warm ember pulse while burning
        const emState = v.exploded ? 2 : v.onFire ? 3 : v.hp <= 0 ? 1 : 0;
        if (rig.lastEmissiveState !== emState || emState === 3) {
          rig.lastEmissiveState = emState;
          if (emState === 3) {
            const flicker = 0.25 + 0.2 * Math.sin(timeSec * 19 + i);
            rig.bodyMat.emissive.setHex(0x7c2d12);
            rig.bodyMat.emissiveIntensity = flicker;
          } else {
            rig.bodyMat.emissive.setHex(emState === 2 ? 0x18181b : emState === 1 ? 0x27272a : 0x000000);
            rig.bodyMat.emissiveIntensity = 0;
          }
        }
      }

      for (const [id, rig] of vehicleRigs) {
        if (!activeVehIds.has(id)) {
          if (playerRig.root.parent === rig.driverSeatAnchor) {
            scene.add(playerRig.root);
          }
          vehicleRigs.delete(id);
          vehicleRigPool.release(rig);
        }
      }

      const activeArrest = policeArrestSeqRef.current;

      activePedIds.clear();
      for (let i = 0; i < peds.length; i++) {
        const ped = peds[i];
        activePedIds.add(ped.id);
        let rig = pedRigs.get(ped.id);
        const wantPolice = ped.role === 'police';
        if (rig && rig.isPolice !== wantPolice) {
          pedRigs.delete(ped.id);
          pedRigPool.release(rig);
          rig = undefined;
        }
        if (!rig) {
          rig = pedRigPool.acquire({
            shirtColor: ped.shirtColor,
            hairColor: ped.hairColor,
            isPolice: wantPolice,
          });
          pedRigs.set(ped.id, rig);
          scene.add(rig.root);
        }

        const px = lngToX(ped.lng);
        const pz = latToZ(ped.lat);
        const dxCam = px - camX;
        const dzCam = pz - camZ;
        const camDistSq = dxCam * dxCam + dzCam * dzCam;

        if (!prewarmAll && camDistSq > PED_CULL_DIST_SQ) {
          if (rig.root.visible) rig.root.visible = false;
          continue;
        }

        const gy = groundHeightAtXZ(px, pz);

        if (!prewarmAll) {
          _entitySphere.center.set(px, gy + 1.0, pz);
          _entitySphere.radius = 1.6;
          if (!_entityFrustum.intersectsSphere(_entitySphere)) {
            if (rig.root.visible) rig.root.visible = false;
            continue;
          }
        }
        if (!rig.root.visible) rig.root.visible = true;

        const isArrestingCop = Boolean(activeArrest && activeArrest.officerId === ped.id);
        const isCombatCop = ped.role === 'police' && ped.state === 'combat';
        const pedLod1 =
          !prewarmAll &&
          camDistSq > PED_LOD1_DIST_SQ &&
          !isArrestingCop &&
          !(isCombatCop && camDistSq < 65 * 65);
        setCharacterLodAndShadow(
          rig,
          pedLod1 ? 1 : 0,
          shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ
        );

        if (ped.ragdoll && ped.ragdoll.phase !== 'none') {
          setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
          applyCharacterRagdollPose(rig, ped.ragdoll);
        } else {
          const pSurfY = surfaceHeightAtXZ(px, pz);
          const pedVertY = ped.verticalY ?? 0;
          rig.root.position.set(px, pSurfY + pedVertY, pz);
          rig.root.rotation.y = -ped.heading;
          rig.shadowMesh.position.set(0, 0.02 - pedVertY, 0);
          rig.shadowMesh.scale.set(0.95, 1, 0.95);
          rig.elbowL.rotation.set(0, 0, 0);
          rig.elbowR.rotation.set(0, 0, 0);
          rig.kneeL.rotation.set(0, 0, 0);
          rig.kneeR.rotation.set(0, 0, 0);

          if (isArrestingCop && activeArrest) {
            setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
            applyCharacterPoliceArrestPose(
              rig,
              'officer',
              activeArrest.mode,
              activeArrest.phase,
              activeArrest.posePhase01
            );
          } else if (ped.euphoria && ped.euphoria.phase !== 'none') {
            setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
            applyCharacterEuphoriaPose(rig, ped.euphoria);
          } else if (ped.state === 'ko') {
            setCharacterLodAndShadow(rig, 0, shadowsEnabled && camDistSq < PED_SHADOW_DIST_SQ);
            const pedKnockMoving =
              pedVertY > 0.04 || Math.hypot(ped.knockVx ?? 0, ped.knockVz ?? 0) > 0.4;
            if (pedKnockMoving) {
              applyCharacterKnockdownPose(
                rig,
                ped.knockPitch ?? 0.65,
                ped.knockRoll ?? 0,
                timeSec * 12,
                pedVertY > 0.06,
                pedVertY
              );
            } else {
              rig.shadowMesh.position.set(0, 0.02, 0);
              rig.shadowMesh.scale.set(0.95, 1, 0.95);
              rig.bodyPivot.rotation.set(0, 0, -Math.PI / 2);
              rig.bodyPivot.position.set(0, 0.24, 0);
              rig.headPivot.rotation.set(0.18, 0.25, 0.1);
              rig.legL.rotation.set(-0.18, 0, 0.16);
              rig.legR.rotation.set(0.14, 0, -0.18);
              rig.armL.rotation.set(-0.42, 0, 0.55);
              rig.armR.rotation.set(0.52, 0, 0.35);
            }
            if (rig.pistolGroup) rig.pistolGroup.visible = false;
            if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
          } else if (isCombatCop) {
            rig.bodyPivot.position.set(0, 0, 0);
            rig.bodyPivot.rotation.set(0, 0, 0);
            rig.headPivot.rotation.set(0, 0, 0);
            const movingRatio = Math.min(1, (ped.combatMoveSpeed ?? 0) / 4.2);
            applyCharacterAimPose(
              rig,
              0,
              movingRatio,
              ped.walkPhase,
              ped.equippedWeapon === 'pistol',
              Math.min(1, (ped.recoilTimer ?? 0) / 0.18),
              (ped.muzzleFlashTimer ?? 0) > 0,
              0
            );
          } else if (!pedLod1 && camDistSq < PED_ANIM_DIST_SQ) {
            if (rig.pistolGroup) rig.pistolGroup.visible = false;
            if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
            rig.bodyPivot.position.set(0, 0, 0);
            rig.bodyPivot.rotation.set(0, 0, 0);
            rig.headPivot.rotation.set(0, 0, 0);
            rig.armL.rotation.set(0, 0, 0);
            rig.armR.rotation.set(0, 0, 0);
            rig.legL.rotation.set(0, 0, 0);
            rig.legR.rotation.set(0, 0, 0);
            const amp = ped.state === 'flee' ? 0.72 : 0.45;
            const s = Math.sin(ped.walkPhase);
            rig.legL.rotation.z = s * amp;
            rig.legR.rotation.z = -s * amp;
            rig.armL.rotation.z = -s * amp * 0.85;
            rig.armR.rotation.z = s * amp * 0.85;
            rig.bodyPivot.position.y = Math.abs(s) * 0.05;
          } else {
            if (rig.pistolGroup) rig.pistolGroup.visible = false;
            if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
            rig.bodyPivot.position.set(0, 0, 0);
            rig.bodyPivot.rotation.set(0, 0, 0);
            rig.headPivot.rotation.set(0, 0, 0);
          }
        }

        if (rig.lastEmissiveActive) {
          rig.lastEmissiveActive = false;
          rig.shirtMat.emissive.setHex(0x000000);
          rig.shirtMat.emissiveIntensity = 0;
        }
      }

      for (const [id, rig] of pedRigs) {
        if (!activePedIds.has(id)) {
          pedRigs.delete(id);
          pedRigPool.release(rig);
        }
      }

      const activeSeatedVeh = cachedSeatedVeh ?? findVehicleById(vehicles, player.vehicleId);
      const activeSeatedRig = activeSeatedVeh ? vehicleRigs.get(activeSeatedVeh.id) ?? null : null;
      const activeHijack = hijackSeqRef.current;
      const activeExit = exitSeqRef.current;
      const wVis = weaponVisualStateRef.current;
      const playerHasPistol =
        (player.equippedWeapon ?? 'unarmed') === 'pistol' && !player.swimming;
      const playerThrowableKind: ThrowableKind | null =
        !activeSeatedVeh &&
        !activeArrest &&
        !activeHijack &&
        !activeExit &&
        !player.swimming
          ? player.equippedWeapon === 'molotov' && (player.molotovAmmo ?? 0) > 0
            ? 'molotov'
            : player.equippedWeapon === 'grenade' && (player.grenadeAmmo ?? 0) > 0
            ? 'grenade'
            : null
          : null;
      const playerAimActive = playerHasPistol && (wVis.isAiming || wVis.recoil01 > 0.02);
      heldMolotovFlamePos = null;

      if (playerHasPistol && wVis.activelyAiming) {
        const pxAim = lngToX(activeSeatedVeh ? activeSeatedVeh.lng : player.lng);
        const pzAim = latToZ(activeSeatedVeh ? activeSeatedVeh.lat : player.lat);
        const pyAim = surfaceHeightAtXZ(pxAim, pzAim) + (player.verticalY ?? 0) + (activeSeatedVeh ? 1.15 : 1.32);
        computeLiveCrosshairTarget(pxAim, pyAim, pzAim, Boolean(activeSeatedVeh));
      }

      if (activeArrest && activeArrest.mode === 'vehicle_pullout' && activeArrest.phase === 'open_door') {
        const arrestRig = activeArrest.vehicleId ? vehicleRigs.get(activeArrest.vehicleId) ?? null : null;
        if (arrestRig) {
          if (playerRig.root.parent !== arrestRig.driverSeatAnchor) {
            arrestRig.driverSeatAnchor.add(playerRig.root);
          }
          setCharacterLodAndShadow(playerRig, 0, false);
          resetCharacterStandingPose(playerRig);
          applyCharacterPoliceArrestPose(
            playerRig,
            'player',
            activeArrest.mode,
            activeArrest.phase,
            activeArrest.posePhase01
          );
          playerRig.root.visible = true;
        }
      } else if (activeSeatedVeh && activeSeatedRig) {
        if (playerRig.root.parent !== activeSeatedRig.driverSeatAnchor) {
          activeSeatedRig.driverSeatAnchor.add(playerRig.root);
        }
        setCharacterLodAndShadow(playerRig, 0, false);
        const seatedCamYaw = normalizeAngle(chaseCamStateRef.current.yaw + userOrbitOffsetRef.current);
        const fallbackYawLocal = normalizeAngle(seatedCamYaw - activeSeatedVeh.heading);
        const motoPoseArg =
          activeSeatedVeh.kind === 'moto'
            ? {
                leanRad: activeSeatedVeh.rollAngle ?? 0,
                tuck01: activeSeatedVeh.motoTuck ?? 0,
                wheelie01: activeSeatedVeh.motoWheelie ?? 0,
                stoppie01: activeSeatedVeh.motoStoppie ?? 0,
                speed: activeSeatedVeh.speed,
                reversing: Boolean(activeSeatedVeh.reversing),
                reversePaddlePhase: activeSeatedVeh.motoReversePaddlePhase ?? 0,
              }
            : undefined;
        if (playerAimActive) {
          applySolvedSeatedAimPose(
            playerRig,
            activeSeatedRig,
            activeSeatedVeh.kind,
            activeSeatedVeh.steerAngle,
            fallbackYawLocal,
            wVis.aimPitch,
            wVis.recoil01,
            wVis.muzzleFlashActive,
            motoPoseArg
          );
        } else {
          applyCharacterSeatedPose(
            playerRig,
            activeSeatedRig.kind,
            activeSeatedVeh.steerAngle,
            {
              hasPistol: playerHasPistol,
              isAiming: false,
              aimYawLocal: fallbackYawLocal,
              aimPitch: wVis.aimPitch,
              recoil01: wVis.recoil01,
              muzzleFlashActive: wVis.muzzleFlashActive,
            },
            motoPoseArg
          );
        }
        playerRig.root.visible = cameraPresetRef.current !== 'hood';
      } else if (activeHijack && activeHijack.playerAttachedToSeat) {
        const hijackRig = vehicleRigs.get(activeHijack.vehicleId) ?? null;
        if (hijackRig) {
          if (playerRig.root.parent !== hijackRig.driverSeatAnchor) {
            hijackRig.driverSeatAnchor.add(playerRig.root);
          }
          setCharacterLodAndShadow(playerRig, 0, false);
          applyCharacterSeatedPose(playerRig, hijackRig.kind, 0);
          playerRig.root.visible = true;
        }
      } else if (activeExit && activeExit.playerAttachedToSeat) {
        const exitRig = vehicleRigs.get(activeExit.vehicleId) ?? null;
        if (exitRig) {
          if (playerRig.root.parent !== exitRig.driverSeatAnchor) {
            exitRig.driverSeatAnchor.add(playerRig.root);
          }
          setCharacterLodAndShadow(playerRig, 0, false);
          resetCharacterStandingPose(playerRig);
          applyCharacterExitPose(
            playerRig,
            activeExit.pose,
            activeExit.posePhase01,
            exitRig.kind,
            activeExit.seatHeightOffsetM
          );
          playerRig.root.visible = true;
        }
      } else {
        if (playerRig.root.parent !== scene) {
          scene.add(playerRig.root);
        }
        setCharacterLodAndShadow(playerRig, 0, shadowsEnabled);
        resetCharacterStandingPose(playerRig);
        playerRig.root.visible = true;

        const px = lngToX(player.lng);
        const pz = latToZ(player.lat);
        // Ground feet & contact shadow strictly flush on exact surfaceHeightAtXZ (road +0.08 or sidewalk +0.14)
        const pSurfY = surfaceHeightAtXZ(px, pz);
        const jumpY = activeArrest || activeHijack || activeExit ? 0 : (player.verticalY ?? 0);
        playerRig.root.position.set(px, pSurfY + jumpY, pz);
        playerRig.root.rotation.y = -player.heading;
        playerRig.shadowMesh.position.y = 0.02 - jumpY;
        const shadowScale = Math.max(0.45, 1 - Math.max(0, jumpY) * 0.35);
        playerRig.shadowMesh.visible = !(noclipRef.current && jumpY < -0.15);
        playerRig.shadowMesh.scale.set(0.95 * shadowScale, 1, 0.95 * shadowScale);

        if (activeArrest) {
          applyCharacterPoliceArrestPose(
            playerRig,
            'player',
            activeArrest.mode,
            activeArrest.phase,
            activeArrest.posePhase01
          );
        } else if (activeHijack) {
          applyCharacterHijackPose(playerRig, activeHijack.pose, activeHijack.posePhase01);
        } else if (activeExit) {
          applyCharacterExitPose(
            playerRig,
            activeExit.pose,
            activeExit.posePhase01,
            activeExit.vehicleKind,
            activeExit.seatHeightOffsetM
          );
        } else if (player.ragdoll && player.ragdoll.phase !== 'none') {
          applyCharacterRagdollPose(playerRig, player.ragdoll);
        } else if (player.euphoria && player.euphoria.phase !== 'none') {
          applyCharacterEuphoriaPose(playerRig, player.euphoria);
        } else if ((player.knockTimer ?? 0) > 0) {
          applyCharacterKnockdownPose(
            playerRig,
            player.knockPitch ?? 0.55,
            player.knockRoll ?? 0,
            timeSec * 12,
            jumpY > 0.08,
            jumpY
          );
        } else if (player.swimming) {
          const movingRatio = Math.min(1, player.speed / 3.4);
          applyCharacterSwimPose(playerRig, player.swimPhase ?? 0, movingRatio, timeSec);
          const wSt = getWaterStateAtXZ(px, pz);
          const waterDrop = Math.max(0, wSt.waterSurfaceY - (pSurfY + jumpY));
          playerRig.shadowMesh.position.y = Math.max(0.02 - jumpY, waterDrop - jumpY + 0.01);
          playerRig.shadowMesh.scale.set(0.75, 1, 0.75);
        } else if (playerHasPistol) {
          const movingRatio = Math.min(1, player.speed / 6.5);
          if (playerAimActive) {
            applySolvedStandingAimPose(
              playerRig,
              movingRatio,
              player.walkPhase,
              wVis.isAiming,
              wVis.recoil01,
              wVis.muzzleFlashActive,
              jumpY
            );
          } else {
            applyCharacterAimPose(
              playerRig,
              wVis.aimPitch,
              movingRatio,
              player.walkPhase,
              false,
              wVis.recoil01,
              wVis.muzzleFlashActive,
              jumpY
            );
          }
        } else if (playerThrowableKind) {
          const movingRatio = Math.min(1, player.speed / 6.5);
          applyCharacterMolotovPose(
            playerRig,
            wVis.aimPitch,
            movingRatio,
            player.walkPhase,
            wVis.activelyAiming,
            wVis.molotovThrow01,
            jumpY,
            timeSec,
            true,
            playerThrowableKind
          );
        } else {
          const movingRatio = Math.min(1, player.speed / 6.5);
          const s = Math.sin(player.walkPhase);
          const punchRatio = wVis.recoil01;
          playerRig.legL.rotation.z = jumpY > 0.1 ? 0.32 : s * 0.65 * movingRatio;
          playerRig.legR.rotation.z = jumpY > 0.1 ? -0.28 : -s * 0.65 * movingRatio;
          playerRig.armL.rotation.z = jumpY > 0.1 ? -0.45 : -s * 0.58 * movingRatio;
          if (punchRatio > 0.05) {
            playerRig.bodyPivot.rotation.y = 0.34 * punchRatio;
            playerRig.armR.rotation.set(0, -0.15 * punchRatio, Math.PI * 0.54);
          } else {
            playerRig.armR.rotation.z = jumpY > 0.1 ? 0.45 : s * 0.58 * movingRatio;
          }
          playerRig.bodyPivot.position.y = jumpY > 0.1 ? 0 : Math.abs(s) * 0.07 * movingRatio;
        }
        // Flush player world matrices before shadow pass so real-time shadow never lags 1 frame behind
        playerRig.root.updateMatrixWorld();
        if (
          playerThrowableKind === 'molotov' &&
          playerRig.molotovGroup?.visible &&
          playerRig.molotovFlameMesh
        ) {
          playerRig.molotovFlameMesh.getWorldPosition(_molotovFlameWorldPos);
          heldMolotovFlamePos = _molotovFlameWorldPos;
        }
      }

      const ejected = activeHijack?.ejectedDriver;
      if (ejected && ejected.active) {
        const showPolice = ejected.role === 'police';
        const showRig = showPolice ? ejectedPoliceRig : ejectedNpcRig;
        const hideRig = showPolice ? ejectedNpcRig : ejectedPoliceRig;
        if (hideRig.root.visible) hideRig.root.visible = false;
        showRig.root.visible = true;
        setCharacterLodAndShadow(showRig, 0, shadowsEnabled);
        if (!showPolice) {
          showRig.shirtMat.color.set(ejected.shirtColor);
        }
        const eSurfY = surfaceHeightAtXZ(ejected.x, ejected.z);
        showRig.root.position.set(ejected.x, eSurfY, ejected.z);
        showRig.root.rotation.y = -ejected.heading;
        applyEjectedDriverPose(showRig, ejected.pitchRad, ejected.flailPhase);
      } else {
        if (ejectedNpcRig.root.visible) ejectedNpcRig.root.visible = false;
        if (ejectedPoliceRig.root.visible) ejectedPoliceRig.root.visible = false;
      }

      const pHitOn = player.hitFlash > 0;
      if (playerRig.lastEmissiveActive !== pHitOn) {
        playerRig.lastEmissiveActive = pHitOn;
        playerRig.shirtMat.emissive.setHex(pHitOn ? 0xef4444 : 0x000000);
        playerRig.shirtMat.emissiveIntensity = pHitOn ? 0.8 : 0;
      }

      // -----------------------------------------------------------------------
      // UNIFIED COAXIAL HEADLIGHTS + DUAL LEFT & RIGHT REAR TAILLIGHT EMITTERS
      // -----------------------------------------------------------------------
      if (gSettings.dynamicLights && activeSeatedVeh && activeSeatedRig) {
        const ax = lngToX(activeSeatedVeh.lng);
        const az = latToZ(activeSeatedVeh.lat);
        const baseY = activeSeatedRig.root.position.y;
        const chassisY = activeSeatedRig.chassisPivot.position.y;
        const chassisPitch = activeSeatedRig.chassisPivot.rotation.z;
        const chassisRoll = activeSeatedRig.chassisPivot.rotation.x;

        const beamOn = headlightsManualRef.current && !activeSeatedVeh.waterDamaged;
        if (beamOn) {
          const isMoto = activeSeatedVeh.kind === 'moto';
          if (isMoto && activeSeatedRig.motoForkPivot) {
            headlightMainBeam.distance = 22;
            headlightMainBeam.angle = 0.34;
            headlightMainBeam.penumbra = 0.68;

            const lampRamp = headlightsOn
              ? 1
              : Math.min(1, Math.max(0, (nightAmount - 0.08) / 0.34));
            const motoPower = 6 + lampRamp * (46 + nightAmount * 76);

            activeSeatedRig.root.updateMatrixWorld(true);
            // Anchor directly to the moto fork headlight lens so the beam pivots 1:1 with the handlebars
            _hlSrcWorld.set(0.20, 0.54, 0);
            activeSeatedRig.motoForkPivot.localToWorld(_hlSrcWorld);

            _hlMainWorld.set(10.0, -0.32, 0);
            activeSeatedRig.motoForkPivot.localToWorld(_hlMainWorld);
            const aheadGroundMain = surfaceHeightAtXZ(_hlMainWorld.x, _hlMainWorld.z);
            _hlMainWorld.y = Math.max(
              aheadGroundMain - 0.06,
              _hlMainWorld.y + (aheadGroundMain - baseY)
            );

            headlightMainBeam.position.copy(_hlSrcWorld);
            headlightMainTarget.position.copy(_hlMainWorld);
            headlightMainBeam.updateMatrixWorld();
            headlightMainTarget.updateMatrixWorld();
            headlightMainBeam.intensity = motoPower;

            // Single central headlight on motorcycle: disable second farola emitter
            headlightWideFill.intensity = 0;
          } else {
            // Dual 2-point farola SpotLights: wide lateral oval closer to car
            headlightMainBeam.distance = 24;
            headlightMainBeam.angle = 0.40;
            headlightMainBeam.penumbra = 0.68;
            headlightWideFill.distance = 24;
            headlightWideFill.angle = 0.40;
            headlightWideFill.penumbra = 0.68;

            const lampRamp = headlightsOn
              ? 1
              : Math.min(1, Math.max(0, (nightAmount - 0.08) / 0.34));
            const farolaPower = 6.0 + lampRamp * (62 + nightAmount * 98);

            const dualHl = computeDualHeadlightPosesInPlace(
              activeSeatedVeh.kind,
              ax,
              az,
              baseY,
              chassisY,
              activeSeatedVeh.heading,
              chassisPitch,
              chassisRoll,
              surfaceHeightAtXZ,
              _hlDualScratch,
              0,
              activeSeatedVeh.speed
            );
            const leftHl = dualHl.emitters[0];
            const rightHl = dualHl.emitters[1];

            headlightMainBeam.position.set(leftHl.sourceX, leftHl.sourceY, leftHl.sourceZ);
            headlightMainTarget.position.set(leftHl.targetX, leftHl.targetY, leftHl.targetZ);
            headlightMainBeam.updateMatrixWorld();
            headlightMainTarget.updateMatrixWorld();
            headlightMainBeam.intensity = farolaPower;

            headlightWideFill.position.set(rightHl.sourceX, rightHl.sourceY, rightHl.sourceZ);
            headlightFillTarget.position.set(rightHl.targetX, rightHl.targetY, rightHl.targetZ);
            headlightWideFill.updateMatrixWorld();
            headlightFillTarget.updateMatrixWorld();
            headlightWideFill.intensity = farolaPower;
          }
        } else {
          headlightMainBeam.intensity = 0;
          headlightWideFill.intensity = 0;
        }

        // Rear taillights: ALWAYS strictly RED, mounted cleanly outside rear exterior lenses
        // with smooth intensity damping -> ZERO 1-frame lag, ZERO cabin bleed, ZERO flicker!
        const reversing = Boolean(activeSeatedVeh.reversing);
        const braking = Boolean(activeSeatedVeh.braking);
        const tailRunning = nightAmount > 0.12 || headlightsOn || headlightsManualRef.current;
        const targetTailPower =
          braking || reversing
            ? 8.5 + 8.5 * nightAmount
            : tailRunning
            ? 4.0 + 5.2 * nightAmount
            : 0;
        tailSpotSmooth =
          dt > 0 ? THREE.MathUtils.damp(tailSpotSmooth, targetTailPower, 18, dt) : targetTailPower;

        if (tailSpotSmooth > 0.05) {
          activeSeatedRig.root.updateMatrixWorld();
          const tlSpec = getVehicleChassisSpec(activeSeatedVeh.kind);
          const tlColorHex = braking || reversing ? 0xf20000 : 0xdc0000;
          const rearLensOuterX =
            activeSeatedVeh.kind === 'chiva'
              ? -3.555
              : activeSeatedVeh.kind === 'suv'
              ? -2.335
              : activeSeatedVeh.kind === 'moto'
              ? -1.06
              : -2.205;
          const lampLocalX = Math.min(tlSpec.taillightX - 0.06, rearLensOuterX - 0.06);
          const targetLocalX = lampLocalX - 3.6;
          const targetLocalY = Math.max(0.05, tlSpec.taillightY - 0.58);

          if (tlSpec.taillightCount === 1) {
            _tlSrcWorld.set(lampLocalX, tlSpec.taillightY, 0);
            activeSeatedRig.chassisPivot.localToWorld(_tlSrcWorld);
            _tlTgtWorld.set(targetLocalX, targetLocalY, 0);
            activeSeatedRig.chassisPivot.localToWorld(_tlTgtWorld);

            taillightLeft.color.setHex(tlColorHex);
            taillightLeft.position.copy(_tlSrcWorld);
            taillightLeftTarget.position.copy(_tlTgtWorld);
            taillightLeft.updateMatrixWorld();
            taillightLeftTarget.updateMatrixWorld();
            taillightLeft.intensity = tailSpotSmooth * 1.1;
            taillightRight.intensity = 0;
          } else {
            // Left rear taillight (-taillightZ)
            _tlSrcWorld.set(lampLocalX, tlSpec.taillightY, -tlSpec.taillightZ);
            activeSeatedRig.chassisPivot.localToWorld(_tlSrcWorld);
            _tlTgtWorld.set(targetLocalX, targetLocalY, -tlSpec.taillightZ * 1.12);
            activeSeatedRig.chassisPivot.localToWorld(_tlTgtWorld);
            taillightLeft.color.setHex(tlColorHex);
            taillightLeft.position.copy(_tlSrcWorld);
            taillightLeftTarget.position.copy(_tlTgtWorld);
            taillightLeft.updateMatrixWorld();
            taillightLeftTarget.updateMatrixWorld();
            taillightLeft.intensity = tailSpotSmooth;

            // Right rear taillight (+taillightZ)
            _tlSrcWorld.set(lampLocalX, tlSpec.taillightY, tlSpec.taillightZ);
            activeSeatedRig.chassisPivot.localToWorld(_tlSrcWorld);
            _tlTgtWorld.set(targetLocalX, targetLocalY, tlSpec.taillightZ * 1.12);
            activeSeatedRig.chassisPivot.localToWorld(_tlTgtWorld);
            taillightRight.color.setHex(tlColorHex);
            taillightRight.position.copy(_tlSrcWorld);
            taillightRightTarget.position.copy(_tlTgtWorld);
            taillightRight.updateMatrixWorld();
            taillightRightTarget.updateMatrixWorld();
            taillightRight.intensity = tailSpotSmooth;
          }
        } else {
          taillightLeft.intensity = 0;
          taillightRight.intensity = 0;
        }
      } else {
        tailSpotSmooth = 0;
        headlightMainBeam.intensity = 0;
        headlightWideFill.intensity = 0;
        taillightLeft.intensity = 0;
        taillightRight.intensity = 0;
      }

      // Snap dynamic red/blue police strobe lights to the closest active siren patrol car
      let bestSirenVeh: Vehicle | null = null;
      let bestSirenDistSq = 90 * 90;
      const pX = lngToX(player.lng);
      const pZ = latToZ(player.lat);
      if (gSettings.dynamicLights) {
        for (let i = 0; i < vehicles.length; i++) {
          const v = vehicles[i];
          if (!v.sirenOn || v.hp <= 0) continue;
          const dx = lngToX(v.lng) - pX;
          const dz = latToZ(v.lat) - pZ;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestSirenDistSq) {
            bestSirenDistSq = dSq;
            bestSirenVeh = v;
          }
        }
      }
      if (gSettings.dynamicLights && bestSirenVeh) {
        const sx = lngToX(bestSirenVeh.lng);
        const sz = latToZ(bestSirenVeh.lat);
        const sgy = groundHeightAtXZ(sx, sz);
        const flip = Math.sin(timeSec * 14) > 0;
        const strobePower = 10 + nightAmount * 18;
        sirenLightRed.position.set(sx - 0.35, sgy + 2.15, sz);
        sirenLightBlue.position.set(sx + 0.35, sgy + 2.15, sz);
        sirenLightRed.intensity = flip ? strobePower : 0;
        sirenLightBlue.intensity = flip ? 0 : strobePower;
      } else if (sirenLightRed.intensity !== 0 || sirenLightBlue.intensity !== 0) {
        sirenLightRed.intensity = 0;
        sirenLightBlue.intensity = 0;
      }
    };

    // Pre-create all vehicle/ped rigs and compile EVERY shader program once at startup
    // with invariant light counts so boarding/exiting/braking/rain/GPS NEVER trigger a shader compile stall!
    syncEntitiesToScene(0, 0, 0, false, true);
    if (!isSoftwareGl) {
      worldProps.setPrewarmVisibility(true);
      weatherRig.setPrewarmVisibility(true);
      particles3d.setPrewarmVisibility(true);
      puddleField3d.setPrewarmVisibility(true);
      fireFx3d.setPrewarmVisibility(true);
      renderer.compile(scene, camera);
      worldProps.setPrewarmVisibility(false);
      weatherRig.setPrewarmVisibility(false);
      particles3d.setPrewarmVisibility(false);
      puddleField3d.setPrewarmVisibility(false);
      fireFx3d.setPrewarmVisibility(false);
    }

    const canvasEl = renderer.domElement;
    const onMouseDown = (e: MouseEvent) => {
      activeInputDeviceRef.current = 'kbm';
      if (phaseRef.current !== 'playing' || mapModalOpenRef.current || settingsModalOpenRef.current || devMenuOpenRef.current) return;
      audioRef.current.unlock();
      radioPlayerRef.current.unlockFromGesture();
      if (weaponWheelRef.current.open || radioWheelRef.current.open) return;
      mouseButtonsHeldRef.current[e.button] = true;
      mouseButtonJustPressedRef.current[e.button] = true;
    };
    const onMouseUp = (e: MouseEvent) => {
      mouseButtonsHeldRef.current[e.button] = false;
    };
    const onPointerDown = (e: PointerEvent) => {
      activeInputDeviceRef.current = 'kbm';
      if (phaseRef.current !== 'playing' || mapModalOpenRef.current || settingsModalOpenRef.current || devMenuOpenRef.current) return;
      audioRef.current.unlock();
      radioPlayerRef.current.unlockFromGesture();
      if (e.button === 1) {
        e.preventDefault();
        lookBehindRef.current = true;
        return;
      }
      if (weaponWheelRef.current.open || radioWheelRef.current.open) return;
      draggingLookRef.current = { active: true, lastX: e.clientX, lastY: e.clientY, movedDist: 0 };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (Math.abs(e.movementX || 0) > 0 || Math.abs(e.movementY || 0) > 0) {
        activeInputDeviceRef.current = 'kbm';
      }
      if (phaseRef.current !== 'playing' || mapModalOpenRef.current || settingsModalOpenRef.current || devMenuOpenRef.current) return;
      if (radioWheelRef.current.open) {
        const rState = radioWheelRef.current;
        let mx = 0;
        let my = 0;
        if (document.pointerLockElement === canvasEl) {
          mx = e.movementX || 0;
          my = e.movementY || 0;
        } else {
          const lp = wheelLastPointerRef.current;
          if (!lp.active) {
            lp.active = true;
            lp.x = e.clientX;
            lp.y = e.clientY;
            const rawMx = e.movementX || 0;
            const rawMy = e.movementY || 0;
            if (Math.abs(rawMx) <= 120 && Math.abs(rawMy) <= 120) {
              mx = rawMx;
              my = rawMy;
            }
          } else {
            mx = e.clientX - lp.x;
            my = e.clientY - lp.y;
            lp.x = e.clientX;
            lp.y = e.clientY;
          }
        }
        const nextVec = stepWheelPointerDelta(rState.dx, rState.dy, mx, my, 80, 0.88);
        rState.dx = nextVec.dx;
        rState.dy = nextVec.dy;
        rState.stickMoved = true;
        const prevSelected = rState.selectedStationId;
        const slots = radioPlayerRef.current.getWheelSlots();
        rState.selectedStationId = selectStationFromWheelVector(
          rState.dx / 80,
          rState.dy / 80,
          slots,
          rState.selectedStationId,
          0.2
        );
        const nowMs = performance.now();
        if (rState.selectedStationId !== prevSelected || nowMs - rState.lastSyncMs >= 24) {
          rState.lastSyncMs = nowMs;
          radioWheelSyncedRef.current = {
            selectedStationId: rState.selectedStationId,
            dxQ: Math.round(rState.dx * 2),
            dyQ: Math.round(rState.dy * 2),
            sig: slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|'),
          };
          setRadioWheelUi({
            open: true,
            selectedStationId: rState.selectedStationId,
            activeStationId: rState.activeStationId,
            dx: rState.dx,
            dy: rState.dy,
            stations: slots,
          });
        }
        return;
      }
      if (weaponWheelRef.current.open) {
        const wState = weaponWheelRef.current;
        let mx = 0;
        let my = 0;
        if (document.pointerLockElement === canvasEl) {
          mx = e.movementX || 0;
          my = e.movementY || 0;
        } else {
          const lp = wheelLastPointerRef.current;
          if (!lp.active) {
            lp.active = true;
            lp.x = e.clientX;
            lp.y = e.clientY;
            const rawMx = e.movementX || 0;
            const rawMy = e.movementY || 0;
            if (Math.abs(rawMx) <= 120 && Math.abs(rawMy) <= 120) {
              mx = rawMx;
              my = rawMy;
            }
          } else {
            mx = e.clientX - lp.x;
            my = e.clientY - lp.y;
            lp.x = e.clientX;
            lp.y = e.clientY;
          }
        }
        const nextVec = stepWheelPointerDelta(wState.dx, wState.dy, mx, my, 95, 0.88);
        wState.dx = nextVec.dx;
        wState.dy = nextVec.dy;
        wState.selected = selectWeaponFromWheelVector(
          wState.dx / 95,
          wState.dy / 95,
          wState.selected,
          0.22,
          topThrowableRef.current
        );
        const nowMs = performance.now();
        if (nowMs - wState.lastSyncMs >= 24) {
          wState.lastSyncMs = nowMs;
          setWeaponWheelUi({
            open: true,
            selected: wState.selected,
            topSlotWeapon: topThrowableRef.current,
            dx: wState.dx,
            dy: wState.dy,
            ammo: playerRef.current.pistolAmmo ?? PISTOL_MAG_SIZE,
            magSize: playerRef.current.pistolMagSize ?? PISTOL_MAG_SIZE,
            molotovAmmo: playerRef.current.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
            molotovMaxAmmo: playerRef.current.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
            grenadeAmmo: playerRef.current.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
            grenadeMaxAmmo: playerRef.current.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
          });
        }
        return;
      }
      const pcCtrl = pcControlsRef.current;
      const sens = pcCtrl.mouseSensitivity;
      const ySign = pcCtrl.invertY ? -1 : 1;
      if (document.pointerLockElement === canvasEl) {
        const nowLockMs = performance.now();
        if (nowLockMs - pointerLockChangedAtMs < 90) return;
        const mx = e.movementX || 0;
        const my = e.movementY || 0;
        if (Math.abs(mx) > 180 || Math.abs(my) > 180) return;
        if (mx !== 0 || my !== 0) {
          userOrbitOffsetRef.current = normalizeAngle(userOrbitOffsetRef.current + mx * 0.0038 * sens);
          cameraPitchRef.current = THREE.MathUtils.clamp(
            cameraPitchRef.current + my * 0.0028 * sens * ySign,
            -0.65,
            0.85
          );
          orbitIdleTimeRef.current = 0;
        }
        return;
      }
      if (!draggingLookRef.current.active) return;
      const dx = e.clientX - draggingLookRef.current.lastX;
      const dy = e.clientY - draggingLookRef.current.lastY;
      draggingLookRef.current.lastX = e.clientX;
      draggingLookRef.current.lastY = e.clientY;
      draggingLookRef.current.movedDist += Math.hypot(dx, dy);
      if (dx !== 0 || dy !== 0) {
        userOrbitOffsetRef.current = normalizeAngle(userOrbitOffsetRef.current + dx * 0.0055 * sens);
        cameraPitchRef.current = THREE.MathUtils.clamp(
          cameraPitchRef.current + dy * 0.0034 * sens * ySign,
          -0.65,
          0.85
        );
        orbitIdleTimeRef.current = 0;
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 1) {
        lookBehindRef.current = false;
      }
      mouseButtonsHeldRef.current[e.button] = false;
      const wasClick = draggingLookRef.current.active && draggingLookRef.current.movedDist < 5;
      draggingLookRef.current.active = false;
      if (
        wasClick &&
        e.button === 0 &&
        phaseRef.current === 'playing' &&
        !weaponWheelRef.current.open &&
        !radioWheelRef.current.open &&
        !mapModalOpenRef.current &&
        !settingsModalOpenRef.current &&
        !devMenuOpenRef.current &&
        document.pointerLockElement !== canvasEl
      ) {
        try {
          const maybePromise = canvasEl.requestPointerLock?.() as unknown as Promise<void> | undefined;
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => undefined);
          }
        } catch {
          // Ignore if PointerLock is blocked by container sandbox
        }
      }
    };
    const onWheel = (e: WheelEvent) => {
      activeInputDeviceRef.current = 'kbm';
      if (phaseRef.current !== 'playing' || mapModalOpenRef.current || settingsModalOpenRef.current || devMenuOpenRef.current) return;
      e.preventDefault();
      if (weaponWheelRef.current.open) {
        if (e.deltaY !== 0 || e.deltaX !== 0) {
          switchTopThrowable();
        }
        return;
      }
      if (radioWheelRef.current.open) {
        const rState = radioWheelRef.current;
        const slots = radioPlayerRef.current.getWheelSlots();
        const step = Math.sign(e.deltaY);
        if (step !== 0 && slots.length > 0) {
          const stepped = stepRadioWheelStationByOffset(slots, rState.selectedStationId, step, 48);
          rState.selectedStationId = stepped.selectedStationId;
          rState.dx = stepped.dx;
          rState.dy = stepped.dy;
          rState.stickMoved = true;
          rState.lastSyncMs = performance.now();
          radioWheelSyncedRef.current = {
            selectedStationId: rState.selectedStationId,
            dxQ: Math.round(rState.dx * 2),
            dyQ: Math.round(rState.dy * 2),
            sig: slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|'),
          };
          setRadioWheelUi({
            open: true,
            selectedStationId: rState.selectedStationId,
            activeStationId: rState.activeStationId,
            dx: rState.dx,
            dy: rState.dy,
            stations: slots,
          });
        }
        return;
      }
      cameraZoomOffsetRef.current = THREE.MathUtils.clamp(
        cameraZoomOffsetRef.current + e.deltaY * 0.0035,
        -1.8,
        4.2
      );
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    let pointerLockChangedAtMs = 0;
    const onPointerLockChange = () => {
      pointerLockChangedAtMs = performance.now();
    };
    canvasEl.addEventListener('mousedown', onMouseDown);
    canvasEl.addEventListener('pointerdown', onPointerDown);
    canvasEl.addEventListener('wheel', onWheel, { passive: false });
    canvasEl.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    let vpW = window.innerWidth;
    let vpH = Math.max(1, window.innerHeight);

    const onResize = () => {
      vpW = window.innerWidth;
      vpH = Math.max(1, window.innerHeight);
      camera.aspect = vpW / vpH;
      camera.updateProjectionMatrix();
      renderer.setSize(vpW, vpH);
      renderer.render(scene, camera);
    };
    window.addEventListener('resize', onResize);

    const _camDesired = new THREE.Vector3();
    const _lookTarget = new THREE.Vector3();
    const _targetWorld = new THREE.Vector3();
    const _projVec = new THREE.Vector3();
    const _camFwd = new THREE.Vector3();
    const _pedDir = new THREE.Vector3();
    const _muzzleWorld = new THREE.Vector3();
    const _aimWorldTarget = new THREE.Vector3();
    const _aimRayDir = new THREE.Vector3();
    const _invAimMat = new THREE.Matrix4();
    const _localAimVec = new THREE.Vector3();
    const _aimAnglesTorso = { torsoYaw: 0, armYaw: 0, aimPitch: 0, headYaw: 0, headPitch: 0 };
    const _aimAnglesArm = { torsoYaw: 0, armYaw: 0, aimPitch: 0, headYaw: 0, headPitch: 0 };
    const _pxzScratch = { x: 0, z: 0 };
    const _nearbyRingScratch = { x: 0, z: 0 };
    const _beaconTargetScratch: LatLng = { lat: 0, lng: 0 };
    const _talkingPool = createSpeechBubblePool(24);
    const _talkingOutSlots: SpeechBubbleCandidate[] = createSpeechBubblePool(4);
    let _bubbleVpW = 1280;
    let _bubbleVpH = 720;
    const projectBubbleToScreen = (
      wx: number,
      wy: number,
      wz: number,
      out: { x: number; y: number }
    ): boolean => {
      _projVec.set(wx, wy, wz);
      _projVec.project(camera);
      if (_projVec.z > 1) return false;
      out.x = (_projVec.x * 0.5 + 0.5) * _bubbleVpW;
      out.y = (-_projVec.y * 0.5 + 0.5) * _bubbleVpH;
      return true;
    };
    const _aimRayOrigin = new THREE.Vector3();
    const _hipCamBasis: ScreenCameraBasis = {
      camX: 0,
      camY: 0,
      camZ: 0,
      fwdX: 0,
      fwdY: 0,
      fwdZ: -1,
      rightX: 1,
      rightY: 0,
      rightZ: 0,
      upX: 0,
      upY: 1,
      upZ: 0,
      tanHalfFovY: Math.tan((60 * Math.PI) / 360),
      aspect: 16 / 9,
    };
    let lastGeoNameX = Number.NaN;
    let lastGeoNameZ = Number.NaN;
    let cachedSectorName = 'Parque Principal';
    let cachedRoadName = 'Calle 129 Sur';

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let simTimeSec = 0;
    let hudSyncAcc = 0;
    let telemetrySyncAcc = 0;
    let fpsEma = 60;
    let dynamicLodScale = 1.0;
    let lastAppliedSettingsKey = '';
    let lastCommittedHud: HudSnapshot = INITIAL_HUD;

    // Weapon combat state tracked across frames with zero heap allocations
    let weaponCooldown = 0;
    let molotovCooldown = 0;
    let molotovThrowAnimTimer = 0;
    let reloadTimer = 0;
    let recoilTimer = 0;
    let muzzleFlashTimer = 0;
    let aimHoldTimer = 0;
    let crosshairSpread = 0;
    let hitMarkerTimer = 0;
    let hitMarkerKill = false;
    let isAimingNow = false;
    let aimedPedIdNow: string | null = null;
    let prevGpTriggerFire = false;
    let prevGpWheelHeld = false;
    const gpRadioHold = createRadioHoldState();
    let gpRadioDoubleTapOriginId: string | null = null;
    let settingsChangedThisFrame = false;

    const computeLiveCrosshairTarget = (
      pxWorld: number,
      pyShoulder: number,
      pzWorld: number,
      inVeh: boolean
    ) => {
      camera.updateMatrixWorld();
      camera.getWorldDirection(_aimRayDir);
      const toPlayerProj =
        (pxWorld - camera.position.x) * _aimRayDir.x +
        (pyShoulder - camera.position.y) * _aimRayDir.y +
        (pzWorld - camera.position.z) * _aimRayDir.z;
      const startDist = Math.max(0.25, toPlayerProj + (inVeh ? 0.35 : -0.12));
      const rayOx = camera.position.x + _aimRayDir.x * startDist;
      const rayOy = camera.position.y + _aimRayDir.y * startDist;
      const rayOz = camera.position.z + _aimRayDir.z * startDist;
      _aimRayOrigin.set(rayOx, rayOy, rayOz);

      const hit = castWeaponRay(
        rayOx,
        rayOy,
        rayOz,
        _aimRayDir.x,
        _aimRayDir.y,
        _aimRayDir.z,
        PISTOL_MAX_RANGE_M,
        vehiclesRef.current,
        pedestriansRef.current,
        playerRef.current.vehicleId
      );
      const targetDist = hit.kind === 'none' ? PISTOL_MAX_RANGE_M : Math.max(1.85, hit.distance);
      _aimWorldTarget.set(
        rayOx + _aimRayDir.x * targetDist,
        rayOy + _aimRayDir.y * targetDist,
        rayOz + _aimRayDir.z * targetDist
      );
      return hit;
    };

    const applySolvedSeatedAimPose = (
      rig: CharacterRig,
      vehRig: VehicleRig,
      vehKind: Vehicle['kind'],
      steerAngle: number,
      fallbackYawLocal: number,
      fallbackPitch: number,
      recoil01: number,
      muzzleFlashActive: boolean,
      motoPose?: {
        leanRad: number;
        tuck01: number;
        wheelie01: number;
        stoppie01: number;
        speed: number;
        reversing: boolean;
        reversePaddlePhase: number;
      }
    ) => {
      vehRig.root.updateMatrixWorld();
      rig.root.position.set(0, 0, 0);
      rig.root.rotation.set(0, 0, 0);
      const bodyOffsetY =
        vehKind === 'moto'
          ? -0.56 - (motoPose?.tuck01 ?? 0) * 0.065 + (motoPose?.wheelie01 ?? 0) * 0.03
          : -0.62;
      const bodyLeanZ =
        vehKind === 'moto'
          ? -0.26 - (motoPose?.tuck01 ?? 0) * 0.34 + (motoPose?.wheelie01 ?? 0) * 0.28 - (motoPose?.stoppie01 ?? 0) * 0.14
          : 0.06;

      _invAimMat.copy(vehRig.driverSeatAnchor.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - (bodyOffsetY + 1.18),
        _localAimVec.z - 0.29,
        vehKind === 'moto' ? 0.78 : 0.62,
        0.32,
        0.82,
        _aimAnglesTorso
      );

      // Update bodyPivot world matrix with solved torso twist & lean, then solve exact arm yaw/pitch
      rig.bodyPivot.position.set(0, bodyOffsetY, 0);
      rig.bodyPivot.rotation.set(
        vehKind === 'moto' ? Math.max(-0.18, Math.min(0.18, (motoPose?.leanRad ?? 0) * 0.24)) : 0,
        _aimAnglesTorso.torsoYaw,
        bodyLeanZ
      );
      rig.bodyPivot.updateMatrixWorld();
      _invAimMat.copy(rig.bodyPivot.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - 1.18,
        _localAimVec.z - 0.29,
        0,
        0,
        0.84,
        _aimAnglesArm
      );

      const hYaw = Math.max(-0.78, Math.min(0.78, _aimAnglesArm.armYaw * 0.88));
      const hPitch = Math.max(-0.58, Math.min(0.58, -_aimAnglesArm.aimPitch * 0.72));

      applyCharacterSeatedPose(
        rig,
        vehKind,
        steerAngle,
        {
          hasPistol: true,
          isAiming: true,
          aimYawLocal: fallbackYawLocal,
          aimPitch: Number.isFinite(_aimAnglesArm.aimPitch) ? _aimAnglesArm.aimPitch : fallbackPitch,
          torsoYaw: _aimAnglesTorso.torsoYaw,
          armYaw: _aimAnglesArm.armYaw,
          headYaw: hYaw,
          headPitch: hPitch,
          recoil01,
          muzzleFlashActive,
        },
        motoPose
      );
    };

    const applySolvedStandingAimPose = (
      rig: CharacterRig,
      movingRatio: number,
      walkPhase: number,
      isAiming: boolean,
      recoil01: number,
      muzzleFlashActive: boolean,
      jumpY: number
    ) => {
      rig.root.updateMatrixWorld();
      const bobY = jumpY > 0.1 ? 0 : Math.abs(Math.sin(walkPhase)) * 0.05 * movingRatio;

      _invAimMat.copy(rig.root.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - (1.18 + bobY),
        _localAimVec.z - 0.29,
        0.46,
        0.35,
        0.85,
        _aimAnglesTorso
      );

      rig.bodyPivot.position.set(0, bobY, 0);
      rig.bodyPivot.rotation.set(0, _aimAnglesTorso.torsoYaw, 0);
      rig.bodyPivot.updateMatrixWorld();
      _invAimMat.copy(rig.bodyPivot.matrixWorld).invert();
      _localAimVec.copy(_aimWorldTarget).applyMatrix4(_invAimMat);
      computeCharacterAimAnglesFromLocalTargetInPlace(
        _localAimVec.x,
        _localAimVec.y - 1.18,
        _localAimVec.z - 0.29,
        0,
        0,
        0.85,
        _aimAnglesArm
      );

      const hYaw = Math.max(-0.75, Math.min(0.75, _aimAnglesArm.armYaw * 0.88));
      const hPitch = Math.max(-0.56, Math.min(0.56, -_aimAnglesArm.aimPitch * 0.72));

      applyCharacterAimPose(
        rig,
        _aimAnglesArm.aimPitch,
        movingRatio,
        walkPhase,
        isAiming,
        recoil01,
        muzzleFlashActive,
        jumpY,
        _aimAnglesArm.armYaw,
        _aimAnglesTorso.torsoYaw,
        hYaw,
        hPitch
      );
    };

    const _substepInput: InputSnapshot = {
      up: false,
      down: false,
      left: false,
      right: false,
      analogMoveX: 0,
      analogMoveY: 0,
      sprintOrBrake: false,
      sprint: false,
      handbrake: false,
      jumpJustPressed: false,
      interactJustPressed: false,
      honkJustPressed: false,
      missionJustPressed: false,
    };

    const isPcActionHeld = (action: PcActionId): boolean => {
      const b = pcControlsRef.current.bindings[action];
      if (!b || b === 'none') return false;
      if (b.startsWith('Mouse')) {
        return Boolean(mouseButtonsHeldRef.current[Number(b.slice(5))]);
      }
      const keys = keysHeldRef.current;
      if (keys[b]) return true;
      if (b === 'KeyW' && keys['ArrowUp']) return true;
      if (b === 'KeyS' && keys['ArrowDown']) return true;
      if (b === 'KeyA' && keys['ArrowLeft']) return true;
      if (b === 'KeyD' && keys['ArrowRight']) return true;
      if (b === 'ShiftLeft' && keys['ShiftRight']) return true;
      return false;
    };

    const isPcActionEdge = (action: PcActionId): boolean => {
      const b = pcControlsRef.current.bindings[action];
      if (b.startsWith('Mouse')) {
        return Boolean(mouseButtonJustPressedRef.current[Number(b.slice(5))]);
      }
      return false;
    };

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 20);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const gSettings = graphicsSettingsRef.current;
      const budgets = budgetsRef.current;
      if (!isSoftwareGl && gSettings.fpsCap > 0) {
        const minIntervalMs = 1000 / gSettings.fpsCap;
        if (now - lastTime < minIntervalMs - 1.5) {
          frameId = requestAnimationFrame(tick);
          return;
        }
      }

      const rawDtMs = now - lastTime;
      const rawDt = rawDtMs / 1000;
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      const timeSec = now / 1000;
      if (rawDtMs > 0) {
        fpsEma = fpsEma * 0.9 + Math.min(240, 1000 / rawDtMs) * 0.1;
      }
      if (!isSoftwareGl) {
        if (fpsEma < 44) {
          dynamicLodScale = Math.max(0.68, dynamicLodScale - dt * 0.14);
        } else if (fpsEma > 54) {
          dynamicLodScale = Math.min(1.0, dynamicLodScale + dt * 0.12);
        }
      }

      // Apply changed graphics options live with zero WebGL context recreation
      const settingsKey = `${gSettings.resolutionScale}|${gSettings.viewDistanceM}|${gSettings.lodBias}|${gSettings.shadows}|${gSettings.anisotropy}|${gSettings.particles}|${gSettings.dynamicLights}`;
      settingsChangedThisFrame = settingsKey !== lastAppliedSettingsKey;
      if (settingsChangedThisFrame) {
        lastAppliedSettingsKey = settingsKey;
        telemetrySyncAcc = 0.4;
        renderer.setPixelRatio(baseDpr * gSettings.resolutionScale);
        renderer.setSize(vpW, vpH);
        const shadowsActive = !isSoftwareGl && budgets.shadowMapSize > 0;
        if (renderer.shadowMap.enabled !== shadowsActive) {
          renderer.shadowMap.enabled = shadowsActive;
        }
        weatherRig.applyGraphicsSettings(budgets, isSoftwareGl);
        worldProps.setTextureAnisotropy(gSettings.anisotropy);
      }

      const phase = phaseRef.current;
      const player = playerRef.current;
      const vehicles = vehiclesRef.current;
      const peds = pedestriansRef.current;
      const missions = missionsRef.current;
      const weather = weatherRef.current;

      const interactEdge = justPressedRef.current.interact;
      const honkEdge = justPressedRef.current.honk;
      const missionEdge = justPressedRef.current.mission;
      const jumpEdge = justPressedRef.current.jump;
      justPressedRef.current.interact = false;
      justPressedRef.current.honk = false;
      justPressedRef.current.mission = false;
      justPressedRef.current.jump = false;

      // Poll Xbox / PlayStation / Nintendo Switch Pro controllers via standard Gamepad API
      const gpCtrl = gamepadControlsRef.current;
      const gpB = gpCtrl.bindings;
      const rawPads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      const activePad = selectActiveGamepad(rawPads, gamepadIndexRef.current);
      if (activePad) {
        gamepadIndexRef.current = activePad.index;
      }
      const gp = decodeGamepad(activePad, gpCtrl.deadzone);
      const gpEdges = stepGamepadEdges(gamepadEdgeTrackerRef.current, gp);
      if (isGamepadLiveInput(gp)) {
        activeInputDeviceRef.current = 'gamepad';
      }
      if (
        lastRumbleDeviceRef.current === 'gamepad' &&
        activeInputDeviceRef.current === 'kbm' &&
        gp.connected
      ) {
        triggerGamepadRumble(gp.index, 30, 0, 0);
      }
      lastRumbleDeviceRef.current = activeInputDeviceRef.current;
      const rumbleAllowed = shouldAllowGamepadRumble(
        activeInputDeviceRef.current,
        gp.connected,
        gpCtrl.vibration
      );
      gamepadStatusRef.current = {
        connected: gp.connected,
        profile: gp.profile,
        label: gp.connected ? gp.displayName : '',
      };
      if (
        gp.connected !== lastCommittedHud.gamepadConnected ||
        gp.profile !== lastCommittedHud.gamepadProfile
      ) {
        hudSyncAcc = 0.2;
      }

      const inMenuContext =
        settingsModalOpenRef.current ||
        mapModalOpenRef.current ||
        devMenuOpenRef.current ||
        phase === 'title' ||
        phase === 'paused' ||
        phase === 'gameover' ||
        (phase === 'playing' && missionBoardOpenRef.current);

      const gpUsingLook =
        !inMenuContext &&
        !weaponWheelRef.current.open &&
        !radioWheelRef.current.open &&
        gp.connected &&
        (Math.abs(gp.lookX) > 0.02 || Math.abs(gp.lookY) > 0.02);
      if (gpUsingLook) {
        const gpYSign = gpCtrl.invertY ? -1 : 1;
        userOrbitOffsetRef.current = normalizeAngle(
          userOrbitOffsetRef.current + gp.lookX * 2.65 * gpCtrl.lookSensitivity * dt
        );
        cameraPitchRef.current = THREE.MathUtils.clamp(
          cameraPitchRef.current + gp.lookY * 1.55 * gpCtrl.lookSensitivity * gpYSign * dt,
          -0.65,
          0.85
        );
        orbitIdleTimeRef.current = 0;
      } else if (!draggingLookRef.current.active) {
        orbitIdleTimeRef.current = Math.min(10, orbitIdleTimeRef.current + dt);
      }

      const inVehicleNow = Boolean(player.vehicleId);

      // Inside vehicle: Weapon Wheel is strictly disabled (no LB conflict with drive-by aiming).
      // On foot: holding weaponWheel (default LB/L1) opens the Weapon Wheel; RB/R1 switches Molotov <-> Grenade.
      if (phase === 'playing' && !inMenuContext && !inVehicleNow && gp.connected) {
        const wheelHeld = isGamepadInputHeld(gp, gpB.weaponWheel);
        if (wheelHeld && !prevGpWheelHeld && !weaponWheelRef.current.open) {
          const curW = player.equippedWeapon ?? 'unarmed';
          if (isThrowableWeapon(curW)) {
            topThrowableRef.current = curW;
          }
          const topActive = topThrowableRef.current;
          const isTop = isThrowableWeapon(curW);
          const initDx = isTop ? 0 : curW === 'pistol' ? 46 : -46;
          const initDy = isTop ? -52 : 24;
          weaponWheelRef.current = {
            open: true,
            selected: curW,
            topSlotWeapon: topActive,
            dx: initDx,
            dy: initDy,
            lastSyncMs: now,
          };
          setMissionBoardOpen(false);
          setWeaponWheelUi({
            open: true,
            selected: curW,
            topSlotWeapon: topActive,
            dx: initDx,
            dy: initDy,
            ammo: player.pistolAmmo ?? PISTOL_MAG_SIZE,
            magSize: player.pistolMagSize ?? PISTOL_MAG_SIZE,
            molotovAmmo: player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
            molotovMaxAmmo: player.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
            grenadeAmmo: player.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
            grenadeMaxAmmo: player.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
          });
        } else if (weaponWheelRef.current.open && wheelHeld) {
          const wState = weaponWheelRef.current;
          if (Math.abs(gp.lookX) > 0.14 || Math.abs(gp.lookY) > 0.14) {
            wState.dx = gp.lookX * 90;
            wState.dy = gp.lookY * 90;
            wState.selected = selectWeaponFromWheelVector(
              gp.lookX,
              gp.lookY,
              wState.selected,
              0.22,
              topThrowableRef.current
            );
          }
          if (gpEdges.rb) {
            switchTopThrowable();
          } else if (now - wState.lastSyncMs >= 30) {
            wState.lastSyncMs = now;
            setWeaponWheelUi({
              open: true,
              selected: wState.selected,
              topSlotWeapon: topThrowableRef.current,
              dx: wState.dx,
              dy: wState.dy,
              ammo: player.pistolAmmo ?? PISTOL_MAG_SIZE,
              magSize: player.pistolMagSize ?? PISTOL_MAG_SIZE,
              molotovAmmo: player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
              molotovMaxAmmo: player.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
              grenadeAmmo: player.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
              grenadeMaxAmmo: player.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
            });
          }
        } else if (
          weaponWheelRef.current.open &&
          !wheelHeld &&
          !isPcActionHeld('weaponWheel')
        ) {
          const chosen = weaponWheelRef.current.selected;
          if (isThrowableWeapon(chosen)) {
            topThrowableRef.current = chosen;
          }
          weaponWheelRef.current.open = false;
          if ((player.equippedWeapon ?? 'unarmed') !== chosen) {
            player.equippedWeapon = chosen;
            audioRef.current.playWeaponSwitch();
          }
          setWeaponWheelUi((prev) => ({ ...prev, open: false, selected: chosen }));
        } else if (
          !weaponWheelRef.current.open &&
          gpEdges.rb &&
          isThrowableWeapon(player.equippedWeapon ?? 'unarmed')
        ) {
          switchTopThrowable();
        }
        prevGpWheelHeld = wheelHeld;
      } else {
        if (inVehicleNow && weaponWheelRef.current.open) {
          weaponWheelRef.current.open = false;
          setWeaponWheelUi((prev) => ({ ...prev, open: false }));
        }
        prevGpWheelHeld = false;
      }

      if (gp.connected) {
        const navEv = inMenuContext
          ? stepGamepadMenuNav(gamepadMenuRepeaterRef.current, gp, gpEdges, now, {
              allowStickNav: !mapModalOpenRef.current && phase !== 'playing',
            })
          : null;

        if (settingsModalOpenRef.current && navEv && !settingsCapturingRef.current) {
          if (navEv.back || navEv.start) {
            setSettingsModalOpen(false);
          } else if (navEv.lb) {
            window.dispatchEvent(new CustomEvent('caldas:options-tab-step', { detail: { delta: -1 } }));
          } else if (navEv.rb) {
            window.dispatchEvent(new CustomEvent('caldas:options-tab-step', { detail: { delta: 1 } }));
          } else if (navEv.altX) {
            document.querySelector<HTMLElement>('[data-gp-menu="graphics"] [data-gp-action="reset"]')?.click();
          } else if (navEv.altY) {
            document.querySelector<HTMLElement>('[data-gp-menu="graphics"] [data-fullscreen-toggle="true"]')?.click();
          } else if (navEv.dir || navEv.confirm) {
            const container = document.querySelector<HTMLElement>('[data-gp-menu="graphics"]');
            if (container) applyGamepadMenuEventToDom(container, navEv);
          }
        } else if (mapModalOpenRef.current && navEv) {
          if (navEv.back || navEv.start) {
            setMapModalOpen(false);
          } else {
            const zoomDelta = gp.throttle - gp.brake - gp.lookY * 0.9;
            const hasActivity =
              Boolean(navEv.dir || navEv.confirm || navEv.altX || navEv.altY || navEv.lb || navEv.rb) ||
              Math.abs(gp.moveX) > 0.02 ||
              Math.abs(gp.moveY) > 0.02 ||
              Math.abs(zoomDelta) > 0.02;
            if (hasActivity) {
              window.dispatchEvent(
                new CustomEvent('caldas:gp-map-control', {
                  detail: {
                    ev: navEv,
                    panX: gp.moveX,
                    panY: gp.moveY,
                    zoomDelta,
                    dt,
                  },
                })
              );
            }
          }
        } else if (phase === 'title' && navEv) {
          const container = document.querySelector<HTMLElement>('[data-gp-menu="title"]');
          if (navEv.dir || navEv.confirm) {
            if (container) applyGamepadMenuEventToDom(container, navEv);
          } else if (navEv.start) {
            const focused = container?.querySelector<HTMLElement>('[data-gp-focused="true"]');
            if (focused) focused.click();
            else actionsRef.current.startGame(true);
          }
        } else if (phase === 'paused' && navEv) {
          if (navEv.start || navEv.back) {
            actionsRef.current.togglePause();
          } else if (navEv.dir || navEv.confirm) {
            const container = document.querySelector<HTMLElement>('[data-gp-menu="status"]');
            if (container) applyGamepadMenuEventToDom(container, navEv);
          }
        } else if (phase === 'gameover' && navEv) {
          const container = document.querySelector<HTMLElement>('[data-gp-menu="status"]');
          if (navEv.dir || navEv.confirm) {
            if (container) applyGamepadMenuEventToDom(container, navEv);
          } else if (navEv.start) {
            const focused = container?.querySelector<HTMLElement>('[data-gp-focused="true"]');
            if (focused) focused.click();
            else actionsRef.current.resetWorld('playing');
          }
        } else if (phase === 'playing') {
          if (missionBoardOpenRef.current && navEv) {
            if (navEv.back) {
              setMissionBoardOpen(false);
            } else if (navEv.dir || navEv.confirm) {
              const container = document.querySelector<HTMLElement>('[data-gp-menu="mission-board"]');
              if (container) applyGamepadMenuEventToDom(container, navEv);
            }
          }

          if (isGamepadInputEdge(gpEdges, gpB.pause)) {
            actionsRef.current.togglePause();
          } else if (isGamepadInputEdge(gpEdges, gpB.camera)) {
            actionsRef.current.handleCycleCamera();
          } else if (
            inVehicleNow &&
            isGamepadInputEdge(gpEdges, gpB.vehicleWeaponSwitch) &&
            !missionBoardOpenRef.current
          ) {
            triggerQuickWeaponCycle();
            hudSyncAcc = 0.2;
          } else if (!inVehicleNow && isGamepadInputEdge(gpEdges, gpB.map) && !missionBoardOpenRef.current) {
            actionsRef.current.handleOpenMap();
          } else if (
            gpB.headlights !== 'none' &&
            gpB.headlights !== 'dpadLeft' &&
            isGamepadInputEdge(gpEdges, gpB.headlights) &&
            !missionBoardOpenRef.current
          ) {
            headlightsManualRef.current = !headlightsManualRef.current;
            showToast(headlightsManualRef.current ? 'Luces: Encendidas' : 'Luces: Apagadas', 1.5);
          }
          if (!missionBoardOpenRef.current) {
            if (gp.buttons.dpadUp) {
              cameraZoomOffsetRef.current = THREE.MathUtils.clamp(cameraZoomOffsetRef.current - 2.2 * dt, -1.8, 4.2);
            }
            if (gp.buttons.dpadDown) {
              cameraZoomOffsetRef.current = THREE.MathUtils.clamp(cameraZoomOffsetRef.current + 2.2 * dt, -1.8, 4.2);
            }
          }
        }
      }

      // D-Pad Left / PC Radio key (default Q) inside a vehicle:
      // - Quick single tap (< 0.25s): cycle sequentially to the next station (or Radio apagada)
      // - Double quick tap: turn radio off, or if already off, turn on to last active station (fallback emisora1)
      // - Hold 0.25s: open slow-motion Radio Wheel (select station or Apagar radio with Right Stick / Mouse)
      if (phase === 'playing' && !inMenuContext && inVehicleNow) {
        const gpRadioHeld = Boolean(gp.connected && gp.buttons.dpadLeft);
        const pcRadioHeld = isPcActionHeld('radio');
        const radioHeld = gpRadioHeld || pcRadioHeld;
        const holdRes = stepRadioHold(gpRadioHold, radioHeld, dt, RADIO_HOLD_THRESHOLD_SEC);
        radioPlayerRef.current.setHoldProgress(holdRes.progress01);

        if (holdRes.triggerSwitch && !radioWheelRef.current.open) {
          gpRadioDoubleTapOriginId = null;
          wheelLastPointerRef.current.active = false;
          if (weaponWheelRef.current.open) {
            weaponWheelRef.current.open = false;
            setWeaponWheelUi((prev) => ({ ...prev, open: false }));
          }
          const activeId = radioPlayerRef.current.getCurrentStationId();
          const slots = radioPlayerRef.current.getWheelSlots();
          const curIdx = Math.max(
            0,
            slots.findIndex((s) => s.id === activeId)
          );
          const initAngle = getStationWheelAngleRad(curIdx, Math.max(1, slots.length));
          const initDx = Math.cos(initAngle) * 44;
          const initDy = Math.sin(initAngle) * 44;
          radioWheelRef.current = {
            open: true,
            selectedStationId: activeId,
            activeStationId: activeId,
            dx: initDx,
            dy: initDy,
            openedAtMs: now,
            stickMoved: false,
            lastSyncMs: now,
          };
          draggingLookRef.current.active = false;
          setMissionBoardOpen(false);
          radioWheelSyncedRef.current = {
            selectedStationId: activeId,
            dxQ: Math.round(initDx * 2),
            dyQ: Math.round(initDy * 2),
            sig: slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|'),
          };
          setRadioWheelUi({
            open: true,
            selectedStationId: activeId,
            activeStationId: activeId,
            dx: initDx,
            dy: initDy,
            stations: slots,
          });
        } else if (radioWheelRef.current.open && radioHeld) {
          const rState = radioWheelRef.current;
          const prevSelected = rState.selectedStationId;
          const slots = radioPlayerRef.current.getWheelSlots();
          if (gp.connected && Math.hypot(gp.lookX, gp.lookY) > 0.16) {
            const clampedGp = clampWheelVectorRadial(gp.lookX * 80, gp.lookY * 80, 80);
            rState.dx = clampedGp.dx;
            rState.dy = clampedGp.dy;
            rState.stickMoved = true;
            rState.selectedStationId = selectStationFromWheelVector(
              gp.lookX,
              gp.lookY,
              slots,
              rState.selectedStationId,
              0.2
            );
          }
          const dxQ = Math.round(rState.dx * 2);
          const dyQ = Math.round(rState.dy * 2);
          const sig = slots.map((s) => `${s.id}:${s.trackTitle ?? ''}`).join('|');
          const synced = radioWheelSyncedRef.current;
          const changed =
            rState.selectedStationId !== prevSelected ||
            synced.selectedStationId !== rState.selectedStationId ||
            synced.dxQ !== dxQ ||
            synced.dyQ !== dyQ ||
            synced.sig !== sig;
          if (changed && (rState.selectedStationId !== prevSelected || now - rState.lastSyncMs >= 24)) {
            rState.lastSyncMs = now;
            radioWheelSyncedRef.current = {
              selectedStationId: rState.selectedStationId,
              dxQ,
              dyQ,
              sig,
            };
            setRadioWheelUi({
              open: true,
              selectedStationId: rState.selectedStationId,
              activeStationId: rState.activeStationId,
              dx: rState.dx,
              dy: rState.dy,
              stations: slots,
            });
          }
        } else if (radioWheelRef.current.open && !radioHeld) {
          const rState = radioWheelRef.current;
          const chosenId = rState.selectedStationId;
          const prevActiveId = rState.activeStationId;
          rState.open = false;
          wheelLastPointerRef.current.active = false;
          if (chosenId !== prevActiveId) {
            audioRef.current.unlock();
            radioPlayerRef.current.switchToStation(chosenId);
            radioPlayerRef.current.unlockFromGesture();
            audioRef.current.playUiClick();
            if (rumbleAllowed) {
              triggerGamepadRumble(gp.index, 65, 0.25, 0.12);
            }
            hudSyncAcc = 0.2;
          }
          setRadioWheelUi((prev) => ({
            ...prev,
            open: false,
            selectedStationId: chosenId,
          }));
        } else if (holdRes.doubleTap && !radioWheelRef.current.open && !missionBoardOpenRef.current) {
          audioRef.current.unlock();
          const resultStation = radioPlayerRef.current.handleRadioDoubleTap(gpRadioDoubleTapOriginId);
          gpRadioDoubleTapOriginId = null;
          radioPlayerRef.current.unlockFromGesture();
          audioRef.current.playUiClick();
          if (rumbleAllowed) {
            triggerGamepadRumble(gp.index, 65, 0.25, 0.14);
          }
          showToast(
            !resultStation || resultStation.id === RADIO_OFF_STATION_ID
              ? 'Radio apagada'
              : `Radio: ${resultStation.name}`,
            1.4
          );
          hudSyncAcc = 0.2;
        } else if (holdRes.shortTap && !radioWheelRef.current.open && !missionBoardOpenRef.current) {
          audioRef.current.unlock();
          gpRadioDoubleTapOriginId = radioPlayerRef.current.getCurrentStationId();
          const nextStation = radioPlayerRef.current.switchToNextStation();
          radioPlayerRef.current.unlockFromGesture();
          audioRef.current.playUiClick();
          if (rumbleAllowed) {
            triggerGamepadRumble(gp.index, 50, 0.2, 0.09);
          }
          showToast(
            nextStation?.id === RADIO_OFF_STATION_ID
              ? 'Radio apagada'
              : `Radio: ${nextStation?.name ?? 'emisora1'}`,
            1.4
          );
          hudSyncAcc = 0.2;
        }
        if (!radioHeld && gpRadioHold.tapCooldownSec <= 0) {
          gpRadioDoubleTapOriginId = null;
        }
      } else {
        gpRadioHold.holding = false;
        gpRadioHold.holdSec = 0;
        gpRadioHold.triggeredThisHold = false;
        gpRadioHold.tapCooldownSec = 0;
        gpRadioHold.doubleTapArmed = false;
        gpRadioDoubleTapOriginId = null;
        radioPlayerRef.current.setHoldProgress(0);
        if (radioWheelRef.current.open && (phase !== 'playing' || inMenuContext || !inVehicleNow)) {
          radioWheelRef.current.open = false;
          setRadioWheelUi((prev) => ({ ...prev, open: false }));
        }
      }

      if (toastRef.current) {
        toastRef.current.timer -= dt;
        if (toastRef.current.timer <= 0) toastRef.current = null;
      }
      if (vehicleBannerRef.current) {
        vehicleBannerRef.current.timer -= dt;
        if (vehicleBannerRef.current.timer <= 0) vehicleBannerRef.current = null;
      }
      if (zoneBannerRef.current) {
        zoneBannerRef.current.timer -= dt;
        if (zoneBannerRef.current.timer <= 0) zoneBannerRef.current = null;
      }
      if (quickWeaponBadgeRef.current) {
        quickWeaponBadgeRef.current.timer -= dt;
        if (quickWeaponBadgeRef.current.timer <= 0) quickWeaponBadgeRef.current = null;
      }
      if (traumaRef.current > 0) {
        traumaRef.current = Math.max(0, traumaRef.current - dt * 2.2);
      }
      stepExplosionCameraFeedback(explosionCamRef.current, dt);

      const wMods = getWeatherModifiers(weather);
      let frameSimDt = 0;

      if (phase === 'title') {
        frameSimDt = dt * 0.85;
        simTimeSec += frameSimDt;
        radioPlayerRef.current.setPlaybackActive(false);
        stepTrafficAI(vehicles, player, 1.0, frameSimDt, simTimeSec);
        stepPedestrians(peds, player, vehicles, frameSimDt, simTimeSec);
        const orbitAngle = timeSec * 0.14 + 0.55;
        const rad = 64;
        _targetWorld.set(-14, 6, 0);
        _camDesired.set(Math.cos(orbitAngle) * rad, 22, Math.sin(orbitAngle) * rad);
        camera.position.lerp(_camDesired, Math.min(1, dt * 3));
        camera.lookAt(_targetWorld);
        camera.updateMatrixWorld();
      } else if (phase === 'playing') {
        const modalPaused = mapModalOpenRef.current || settingsModalOpenRef.current || devMenuOpenRef.current;
        if (!modalPaused) {
          radioPlayerRef.current.stepGlobalBroadcast(Math.min(Math.max(rawDt, 0), 5.0));
          radioPlayerRef.current.setPlaybackActive(inVehicleNow);
        } else {
          radioPlayerRef.current.setPlaybackActive(false);
        }
        const slowMoScale = computeGameplayTimeScale({
          radioWheelOpen: radioWheelRef.current.open,
          weaponWheelOpen: weaponWheelRef.current.open,
        });
        if (!modalPaused) {
          elapsedSecRef.current += dt * slowMoScale;
        }

        const simDt = modalPaused ? 0 : dt * slowMoScale;
        frameSimDt = simDt;
        simTimeSec += frameSimDt;

        if (simDt > 0) {
          const menuSuppressesGameplay = missionBoardOpenRef.current;
          const sprintHeld = Boolean(
            isPcActionHeld('sprint') ||
              (!menuSuppressesGameplay &&
                (isGamepadInputHeld(gp, gpB.sprint) || gp.buttons.l3))
          );
          const handbrakeHeld = Boolean(
            isPcActionHeld('jumpOrHandbrake') ||
              (!menuSuppressesGameplay &&
                (inVehicleNow
                  ? isGamepadInputHeld(gp, gpB.vehicleHandbrake)
                  : isGamepadInputHeld(gp, gpB.jumpOrHandbrake)))
          );
          const input: InputSnapshot = {
            up: isPcActionHeld('moveForward'),
            down: isPcActionHeld('moveBackward'),
            left: isPcActionHeld('moveLeft'),
            right: isPcActionHeld('moveRight'),
            analogMoveX: menuSuppressesGameplay ? 0 : gp.moveX,
            analogMoveY: menuSuppressesGameplay ? 0 : gp.moveY,
            sprintOrBrake: sprintHeld || handbrakeHeld,
            sprint: sprintHeld,
            handbrake: handbrakeHeld,
            jumpJustPressed:
              jumpEdge ||
              (!menuSuppressesGameplay && !inVehicleNow && isGamepadInputEdge(gpEdges, gpB.jumpOrHandbrake)),
            interactJustPressed:
              interactEdge || (!menuSuppressesGameplay && isGamepadInputEdge(gpEdges, gpB.boardVehicle)),
            honkJustPressed:
              honkEdge || (!menuSuppressesGameplay && isGamepadInputEdge(gpEdges, gpB.horn)),
            missionJustPressed:
              missionEdge || (!menuSuppressesGameplay && isGamepadInputEdge(gpEdges, gpB.mission)),
          };

          const weatherRes = stepWeather(weather, simDt);
          if (weatherRes.thunderTriggered) {
            audioRef.current.playThunder();
          }

          if (
            input.interactJustPressed &&
            !hijackSeqRef.current &&
            !exitSeqRef.current &&
            !policeArrestSeqRef.current
          ) {
            if (player.vehicleId) {
              vehicleApproachRef.current = null;
              const curVeh = findVehicleById(vehicles, player.vehicleId);
              const exitRes = startVehicleExit(player, curVeh, {
                pushOutFn: pushPointOutOfWorld,
              });
              vehicleBannerRef.current = null;
              steerInputRef.current = 0;
              throttleInputRef.current = 0;
              if (exitRes.mode === 'animated' && exitRes.sequence) {
                exitSeqRef.current = exitRes.sequence;
              } else if (exitRes.mode === 'ragdoll_bail') {
                if (curVeh && curVeh.kind !== 'moto') {
                  audioRef.current.playDoorOpen(false);
                }
                traumaRef.current = Math.min(0.6, traumaRef.current + 0.18);
                if (rumbleAllowed) {
                  triggerGamepadRumble(gp.index, 140, 0.35, 0.6);
                }
              } else {
                audioRef.current.playDoorClose();
              }
            } else if (canPlayerBoardVehicle(player)) {
              const targetVeh = findNearestStealableVehicle(player.lat, player.lng, vehicles, 11.5);
              if (targetVeh) {
                if (vehicleApproachRef.current?.vehicleId !== targetVeh.id) {
                  const approach = startVehicleApproach(player, targetVeh, vehicles);
                  if (approach) {
                    vehicleApproachRef.current = approach;
                    steerInputRef.current = 0;
                  } else {
                    showToast('Vehículo inutilizado', 1.6);
                  }
                }
              }
            }
          }

          if (vehicleApproachRef.current) {
            if (hijackSeqRef.current || exitSeqRef.current || policeArrestSeqRef.current) {
              vehicleApproachRef.current = null;
            } else {
              const targetVeh = findVehicleById(vehicles, vehicleApproachRef.current.vehicleId);
              const approachRes = stepVehicleApproach(
                vehicleApproachRef.current,
                player,
                targetVeh,
                vehicles,
                input,
                simDt,
                CALDAS_URBAN_BOUNDS
              );
              if (approachRes.status === 'arrived' && targetVeh) {
                vehicleApproachRef.current = null;
                const seq = startHijackSequence(player, targetVeh, Math.random, {
                  skipApproach: true,
                });
                if (seq) {
                  hijackSeqRef.current = seq;
                  steerInputRef.current = 0;
                } else {
                  showToast('Vehículo inutilizado', 1.6);
                }
              } else if (approachRes.status === 'cancelled' || approachRes.status === 'aborted') {
                vehicleApproachRef.current = null;
              }
            }
          }

          if (hijackSeqRef.current) {
            const seq = hijackSeqRef.current;
            const targetVeh = findVehicleById(vehicles, seq.vehicleId);
            const seqRes = stepHijackSequence(seq, player, targetVeh, peds, simDt, {
              onDoorForce: () => {
                audioRef.current.playDoorForce();
                if (rumbleAllowed) triggerGamepadRumble(gp.index, 95, 0.35, 0.15);
              },
              onDoorOpen: (_v, forced) => {
                audioRef.current.playDoorOpen(forced);
              },
              onDoorClose: () => {
                audioRef.current.playDoorClose();
              },
              onOwnerEjected: () => {
                audioRef.current.playNpcHonk(4);
              },
              onComplete: (v, hadDriver) => {
                stolenCountRef.current += 1;
                steerInputRef.current = 0;
                audioRef.current.playHijack();
                vehicleBannerRef.current = {
                  info: {
                    name: v.name,
                    kind: v.kind,
                    color: v.color,
                    accentColor: v.accentColor,
                    maxSpeedKmh: Math.round(v.maxSpeed * 3.6),
                  },
                  timer: 3.2,
                };
                showToast(
                  hadDriver ? `¡Vehículo robado! ${v.name}` : `Conduciendo ${v.name}`,
                  2.0
                );
              },
            });
            if (seqRes.done) {
              hijackSeqRef.current = null;
            }
          }

          if (exitSeqRef.current) {
            const seq = exitSeqRef.current;
            const targetVeh = findVehicleById(vehicles, seq.vehicleId);
            const exitStepRes = stepVehicleExitSequence(
              seq,
              player,
              targetVeh,
              simDt,
              pushPointOutOfWorld,
              {
                onDoorOpen: () => {
                  audioRef.current.playDoorOpen(false);
                },
                onDoorClose: () => {
                  audioRef.current.playDoorClose();
                },
              }
            );
            if (exitStepRes.done) {
              exitSeqRef.current = null;
            }
          }

          const activeHijackId = hijackSeqRef.current?.vehicleId ?? null;
          const activeExitId = exitSeqRef.current?.vehicleId ?? null;
          const activeArrestVehId = policeArrestSeqRef.current?.vehicleId ?? null;
          for (let i = 0; i < vehicles.length; i++) {
            const v = vehicles[i];
            if (
              v.id !== activeHijackId &&
              v.id !== activeExitId &&
              v.id !== activeArrestVehId &&
              v.doorOpenAngle &&
              v.doorOpenAngle > 0
            ) {
              const closeRate =
                v.coastingDriverless && Math.hypot(v.speed, v.lateralSpeed) > 2.2 ? 0.35 : 2.8;
              v.doorOpenAngle = Math.max(0, v.doorOpenAngle - simDt * closeRate);
            }
          }

          if (input.missionJustPressed) {
            const nearM = findNearestAvailableMission(player, missions);
            if (nearM) {
              startMissionWithRoute(nearM.id);
            }
          }

          let playerVeh = findVehicleById(vehicles, player.vehicleId);

          if (playerVeh && input.honkJustPressed) {
            audioRef.current.playHorn();
          }

          // Fixed-cap physics substeps prevent tunneling and high-speed oscillation on dt spikes
          const subSteps = Math.max(1, Math.min(3, Math.ceil(simDt / (1 / 60))));
          const subDt = simDt / subSteps;
          const isMotoPlayer = playerVeh?.kind === 'moto';
          const heldKeys = keysHeldRef.current;
          const pcBinds = pcControlsRef.current.bindings;
          const hasWasdThrottle =
            pcBinds.moveForward === 'KeyW' &&
            pcBinds.moveBackward === 'KeyS' &&
            Boolean(heldKeys['KeyW'] || heldKeys['KeyS']);
          const keyThrottle =
            isMotoPlayer && hasWasdThrottle
              ? (heldKeys['KeyW'] ? 1 : 0) - (heldKeys['KeyS'] ? 1 : 0)
              : (input.up ? 1 : 0) - (input.down ? 1 : 0);
          const usingAnalogThrottle = keyThrottle === 0 && (gp.throttle > 0.01 || gp.brake > 0.01);
          const rawThrottle = keyThrottle !== 0 ? keyThrottle : gp.throttle - gp.brake;
          const keySteer = (input.right ? 1 : 0) - (input.left ? 1 : 0);
          const usingAnalogSteer = keySteer === 0 && Math.abs(gp.moveX) > 0.01;
          const rawSteer = keySteer !== 0 ? keySteer : gp.moveX;

          // GTA SA motorcycle pitch control: ArrowUp / Shift = aero tuck & stoppie, ArrowDown / Ctrl = wheelie
          const pitchFwdHeld =
            (pcBinds.moveForward !== 'ArrowUp' && Boolean(heldKeys['ArrowUp'])) ||
            Boolean(heldKeys['ShiftLeft'] || heldKeys['ShiftRight']);
          const pitchBackHeld =
            (pcBinds.moveBackward !== 'ArrowDown' && Boolean(heldKeys['ArrowDown'])) ||
            Boolean(heldKeys['ControlLeft'] || heldKeys['ControlRight']);
          const keyPitchInput = (pitchFwdHeld ? 1 : 0) - (pitchBackHeld ? 1 : 0);
          const gpPitchInput =
            !missionBoardOpenRef.current && gp.connected
              ? computeGamepadMotoPitchInput(gp.moveX, gp.moveY)
              : 0;
          const motoPitchInput = keyPitchInput !== 0 ? keyPitchInput : gpPitchInput;

          // Progressive steering & gradual accelerator pedal ramp for keyboard; crisp brake & direct analog response
          if (playerVeh) {
            const speedNorm = Math.min(1, Math.abs(playerVeh.speed) / Math.max(12, playerVeh.maxSpeed));
            const rampRate = usingAnalogSteer
              ? isMotoPlayer
                ? 22.0
                : 18.0
              : rawSteer === 0
              ? isMotoPlayer
                ? 13.0
                : 15.0
              : rawSteer * steerInputRef.current < 0
              ? isMotoPlayer
                ? 14.5
                : 15.0
              : isMotoPlayer
              ? 13.5 * (1 - 0.36 * speedNorm)
              : 13.0 * (1 - 0.39 * speedNorm);
            steerInputRef.current += (rawSteer - steerInputRef.current) * Math.min(1, simDt * rampRate);
            if (rawSteer === 0 && Math.abs(steerInputRef.current) < 0.015) {
              steerInputRef.current = 0;
            }

            const throttleRate = usingAnalogThrottle
              ? 18.0
              : rawThrottle === 0
              ? 11.5
              : rawThrottle < 0
              ? 13.5
              : isMotoPlayer
              ? 8.6
              : 7.8;
            throttleInputRef.current +=
              (rawThrottle - throttleInputRef.current) * Math.min(1, simDt * throttleRate);
            if (rawThrottle === 0 && Math.abs(throttleInputRef.current) < 0.015) {
              throttleInputRef.current = 0;
            }
          } else {
            steerInputRef.current = 0;
            throttleInputRef.current = 0;
          }

          const throttle = throttleInputRef.current;
          const steer = steerInputRef.current;
          const activeCamYaw = normalizeAngle(chaseCamStateRef.current.yaw + userOrbitOffsetRef.current);

          const handleWindshieldEject = (
            _veh: Vehicle,
            impactSpeed: number,
            glassX: number,
            glassY: number,
            glassZ: number,
            fwdX: number,
            fwdZ: number
          ) => {
            playerVeh = null;
            vehicleBannerRef.current = null;
            steerInputRef.current = 0;
            throttleInputRef.current = 0;
            particles3d.spawnGlassBurstXYZ(glassX, glassY, glassZ, fwdX, fwdZ, 22);
            audioRef.current.playGlassBreak(1.0);
            audioRef.current.playCrash(Math.min(1, Math.max(0.75, impactSpeed / 28)));
            traumaRef.current = Math.min(0.95, traumaRef.current + 0.65);
            if (rumbleAllowed) {
              crashRumbleUntilMsRef.current = now + 380;
              triggerGamepadRumble(gp.index, 320, 0.7, 1.0);
            }
            showToast('¡Saliste por el parabrisas!', 2.5);
          };

          const handleMotoEject = (moto: Vehicle, isPlayer: boolean, impactDv: number) => {
            const sev = Math.min(1, impactDv / 22);
            particles3d.spawnBurst(moto.lat, moto.lng, isPlayer ? 18 : 10, 7.2, '#fbbf24', 'spark', 3.0);
            if (isPlayer) {
              playerVeh = null;
              vehicleBannerRef.current = null;
              steerInputRef.current = 0;
              throttleInputRef.current = 0;
              traumaRef.current = Math.min(0.9, traumaRef.current + 0.45);
              audioRef.current.playCrash(Math.max(0.55, sev));
              if (rumbleAllowed) {
                crashRumbleUntilMsRef.current = now + 320;
                triggerGamepadRumble(gp.index, 260, 0.55, 0.95);
              }
              showToast('¡Caíste de la moto!', 2.2);
            } else {
              const d = haversineMeters(player, moto);
              if (d < 45) {
                audioRef.current.playCrash(Math.max(0.25, sev * (1 - d / 45)));
              }
            }
          };

          if (noclipRef.current) {
            const heldKeysNc = keysHeldRef.current;
            const ncForward = (input.up ? 1 : 0) - (input.down ? 1 : 0) - (menuSuppressesGameplay ? 0 : gp.moveY);
            const ncStrafe = (input.right ? 1 : 0) - (input.left ? 1 : 0) + (menuSuppressesGameplay ? 0 : gp.moveX);
            const ncAscend =
              (heldKeysNc['Space'] || input.jumpJustPressed ? 1 : 0) -
              (heldKeysNc['ControlLeft'] || heldKeysNc['ControlRight'] || heldKeysNc['KeyC'] ? 1 : 0);
            const ncFast = Boolean(heldKeysNc['ShiftLeft'] || heldKeysNc['ShiftRight'] || sprintHeld);
            stepNoclipMovement(
              player,
              playerVeh && player.vehicleId === playerVeh.id ? playerVeh : null,
              {
                forward: Math.max(-1, Math.min(1, ncForward)),
                strafe: Math.max(-1, Math.min(1, ncStrafe)),
                ascend: ncAscend,
                fast: ncFast,
                camYaw: activeCamYaw,
                camPitch: cameraPitchRef.current,
                speedMultiplier: noclipSpeedRef.current,
              },
              simDt
            );
          }

          for (let step = 0; step < subSteps; step++) {
            if (noclipRef.current) {
              // Player free-flies cleanly through walls, buildings, and water when Noclip is active
            } else if (playerVeh && player.vehicleId === playerVeh.id) {
              const prevInWater = Boolean(playerVeh.inWater);
              const prevWaterDamaged = Boolean(playerVeh.waterDamaged);
              stepVehiclePhysics(
                playerVeh,
                throttle,
                steer,
                Boolean(input.handbrake),
                wMods.gripMultiplier,
                subDt,
                CALDAS_URBAN_BOUNDS,
                (skLat: number, skLng: number) => {
                  particles3d.spawn(skLat, skLng, 0, 0, 1.6, 2.2, '#0f172a', 'skid');
                  if (
                    playerVeh &&
                    (playerVeh.handbraking ||
                      (playerVeh.driftSlideBlend ?? 0) > 0.35 ||
                      Math.abs(playerVeh.lateralSpeed) > 2.6) &&
                    Math.random() < 0.35
                  ) {
                    const sx = lngToX(skLng) - Math.cos(playerVeh.heading) * 0.42;
                    const sz = latToZ(skLat) - Math.sin(playerVeh.heading) * 0.42;
                    const sgy = groundHeightAtXZ(sx, sz);
                    particles3d.spawnAtXYZ(
                      sx,
                      sgy + 0.14,
                      sz,
                      (Math.random() - 0.5) * 0.7,
                      0.55 + Math.random() * 0.35,
                      (Math.random() - 0.5) * 0.7,
                      0.4,
                      0.82,
                      '#cbd5e1',
                      'smoke'
                    );
                  }
                },
                (cLat: number, cLng: number, sev: number) => {
                  if (sev > 0.25) {
                    traumaRef.current = Math.min(0.85, traumaRef.current + 0.22 + sev * 0.38);
                  }
                  if (rumbleAllowed && sev > 0.2) {
                    crashRumbleUntilMsRef.current = now + 260;
                    triggerGamepadRumble(gp.index, 160 + sev * 180, 0.35 * sev, 0.85 * sev);
                  }
                  particles3d.spawnBurst(cLat, cLng, 14, 7.5, '#fbbf24', 'spark', 3.2);
                  audioRef.current.playCrash(sev);
                },
                { player, peds, onMotoEject: handleMotoEject, onWindshieldEject: handleWindshieldEject },
                motoPitchInput,
                simTimeSec
              );
              if (playerVeh && !prevInWater && playerVeh.inWater) {
                const splashInt = Math.max(0.45, Math.min(1.4, Math.abs(playerVeh.speed) / 14));
                audioRef.current.playWaterSplash(splashInt);
                const wx = lngToX(playerVeh.lng);
                const wz = latToZ(playerVeh.lat);
                const wState = getWaterStateAtXZ(wx, wz);
                const wy = wState.inWater ? wState.waterSurfaceY + 0.15 : groundHeightAtXZ(wx, wz) + 0.3;
                for (let k = 0; k < 14; k++) {
                  const ang = (Math.PI * 2 * k) / 14 + Math.random() * 0.35;
                  const spd = 2.0 + Math.random() * 3.8 * splashInt;
                  particles3d.spawnAtXYZ(
                    wx + Math.cos(ang) * 0.7,
                    wy,
                    wz + Math.sin(ang) * 0.7,
                    Math.cos(ang) * spd,
                    2.6 + Math.random() * 3.4,
                    Math.sin(ang) * spd,
                    0.6,
                    1.25,
                    k % 2 === 0 ? '#bae6fd' : '#f0f9ff',
                    'spark'
                  );
                }
              }
              if (playerVeh && !prevWaterDamaged && playerVeh.waterDamaged) {
                showToast('¡Motor ahogado por el agua! Sal con [F]', 3.2);
                const hx = lngToX(playerVeh.lng) + Math.cos(playerVeh.heading) * (playerVeh.lengthM * 0.34);
                const hz = latToZ(playerVeh.lat) + Math.sin(playerVeh.heading) * (playerVeh.lengthM * 0.34);
                const wH = getWaterStateAtXZ(hx, hz);
                const hy = (wH.inWater ? wH.waterSurfaceY : surfaceHeightAtXZ(hx, hz)) + 0.65;
                for (let k = 0; k < 8; k++) {
                  particles3d.spawnAtXYZ(
                    hx + (Math.random() - 0.5) * 0.4,
                    hy,
                    hz + (Math.random() - 0.5) * 0.4,
                    (Math.random() - 0.5) * 1.4,
                    2.1 + Math.random() * 1.4,
                    (Math.random() - 0.5) * 1.4,
                    0.95,
                    1.8,
                    '#e2e8f0',
                    'smoke'
                  );
                }
              }
            } else if (!activeHijackId && !activeExitId && !policeArrestSeqRef.current && !vehicleApproachRef.current) {
              let stepIn = input;
              if (step > 0) {
                Object.assign(_substepInput, input);
                _substepInput.jumpJustPressed = false;
                stepIn = _substepInput;
              }
              stepPlayerOnFoot(
                player,
                stepIn,
                subDt,
                CALDAS_URBAN_BOUNDS,
                activeCamYaw,
                {
                  onJump: () => audioRef.current.playJump(),
                  onLand: () => {
                    audioRef.current.playLand();
                    if (rumbleAllowed) triggerGamepadRumble(gp.index, 65, 0.2, 0.12);
                  },
                  onFallDamage: (impactSpeedMps, damage) => {
                    const sev = Math.min(1, impactSpeedMps / 22);
                    traumaRef.current = Math.min(0.92, traumaRef.current + 0.14 + sev * 0.42);
                    audioRef.current.playLand();
                    audioRef.current.playImpactSound('ground');
                    if (gSettings.particles && damage >= 10) {
                      particles3d.spawnBurst(
                        player.lat,
                        player.lng,
                        Math.min(12, 4 + Math.round(damage * 0.16)),
                        3.6 + sev * 2.2,
                        '#ef4444',
                        'blood',
                        2.3
                      );
                    }
                    if (rumbleAllowed) {
                      crashRumbleUntilMsRef.current = now + 180;
                      triggerGamepadRumble(gp.index, 140, 0.35 * sev, 0.75 * sev);
                    }
                  },
                  onWaterSplash: (sLat, sLng, intensity) => {
                    audioRef.current.playWaterSplash(intensity);
                    if (!gSettings.particles) return;
                    const sx = lngToX(sLng);
                    const sz = latToZ(sLat);
                    const wS = getWaterStateAtXZ(sx, sz);
                    const sy = wS.inWater ? wS.waterSurfaceY + 0.08 : surfaceHeightAtXZ(sx, sz) + 0.15;
                    const count = Math.max(3, Math.round(4 + intensity * 7));
                    for (let k = 0; k < count; k++) {
                      const ang = Math.random() * Math.PI * 2;
                      const spd = 0.8 + Math.random() * (1.8 + intensity * 2.2);
                      particles3d.spawnAtXYZ(
                        sx + (Math.random() - 0.5) * 0.35,
                        sy,
                        sz + (Math.random() - 0.5) * 0.35,
                        Math.cos(ang) * spd,
                        1.4 + Math.random() * (1.8 + intensity * 2.1),
                        Math.sin(ang) * spd,
                        0.45,
                        0.72 + intensity * 0.3,
                        k % 2 === 0 ? '#bae6fd' : '#f8fafc',
                        'spark'
                      );
                    }
                  },
                  onRagdollImpact: (impactSpeedMps, damage) => {
                    const sev = Math.min(1, impactSpeedMps / 24);
                    traumaRef.current = Math.min(0.92, traumaRef.current + 0.16 + sev * 0.48);
                    audioRef.current.playCrash(Math.max(0.28, sev * 0.8));
                    audioRef.current.playImpactSound('ground');
                    if (gSettings.particles && damage >= 10) {
                      particles3d.spawnBurst(
                        player.lat,
                        player.lng,
                        Math.min(14, 5 + Math.round(damage * 0.18)),
                        4.2 + sev * 2.5,
                        '#ef4444',
                        'blood',
                        2.5
                      );
                    }
                    if (rumbleAllowed) {
                      crashRumbleUntilMsRef.current = now + 220;
                      triggerGamepadRumble(gp.index, 180, 0.4 * sev, 0.85 * sev);
                    }
                  },
                },
                vehicles
              );
            }

            stepTrafficAI(
              vehicles,
              player,
              wMods.gripMultiplier,
              subDt,
              simTimeSec,
              {
                onNpcHonk: (_v, distToPlayerM) => {
                  audioRef.current.playNpcHonk(distToPlayerM);
                },
              },
              activeHijackId
            );

            // Emit ground-touchdown sparks, dust puffs, audio, camera trauma & rumble for ramp/blast landings
            const plX = lngToX(player.lng);
            const plZ = latToZ(player.lat);
            for (let vi = 0; vi < vehicles.length; vi++) {
              const lv = vehicles[vi];
              const landSev = lv.pendingLandImpact ?? 0;
              if (landSev <= 0) continue;
              lv.pendingLandImpact = 0;

              const lx = lv.pendingLandX ?? lngToX(lv.lng);
              const lz = lv.pendingLandZ ?? latToZ(lv.lat);
              const ly = lv.pendingLandY ?? groundHeightAtXZ(lx, lz) + 0.08;
              const distToP = Math.hypot(lx - plX, lz - plZ);
              if (distToP > 75) continue;

              const earScale = Math.max(0.14, 1 - distToP / 75);
              const isChassisScrape =
                Boolean(lv.fallen) ||
                Math.abs(lv.bodyRoll ?? 0) > 0.42 ||
                Math.abs(lv.bodyPitch ?? 0) > 0.42 ||
                landSev >= 0.34;
              if (isChassisScrape) {
                audioRef.current.playCrash(Math.min(1, Math.max(0.22, landSev * 0.92) * earScale));
              } else {
                audioRef.current.playImpactSound('ground');
              }

              if (lv.id === player.vehicleId) {
                traumaRef.current = Math.min(0.92, traumaRef.current + 0.10 + landSev * 0.38);
                if (rumbleAllowed && landSev > 0.16) {
                  crashRumbleUntilMsRef.current = now + 220;
                  triggerGamepadRumble(gp.index, 140 + landSev * 150, 0.3 * landSev, 0.8 * landSev);
                }
              }

              if (gSettings.particles) {
                const dustCount = isChassisScrape ? 7 : 5;
                for (let k = 0; k < dustCount; k++) {
                  const ang = (Math.PI * 2 * k) / dustCount + Math.random() * 0.5;
                  const spd = 1.4 + Math.random() * (2.6 + landSev * 3.2);
                  particles3d.spawnAtXYZ(
                    lx + (Math.random() - 0.5) * 0.9,
                    ly + 0.08,
                    lz + (Math.random() - 0.5) * 0.9,
                    Math.cos(ang) * spd,
                    0.7 + Math.random() * 1.4,
                    Math.sin(ang) * spd,
                    0.48 + landSev * 0.25,
                    0.9 + landSev * 0.45,
                    '#cbd5e1',
                    'smoke'
                  );
                }
                if (isChassisScrape) {
                  const sparkCount = Math.min(14, 5 + Math.round(landSev * 9));
                  for (let k = 0; k < sparkCount; k++) {
                    const ang = Math.random() * Math.PI * 2;
                    const spd = 2.4 + Math.random() * (4.5 + landSev * 5.2);
                    particles3d.spawnAtXYZ(
                      lx + (Math.random() - 0.5) * 0.65,
                      ly + 0.06,
                      lz + (Math.random() - 0.5) * 0.65,
                      Math.cos(ang) * spd,
                      1.8 + Math.random() * (2.8 + landSev * 2.4),
                      Math.sin(ang) * spd,
                      0.32 + Math.random() * 0.24,
                      0.95,
                      k % 2 === 0 ? '#fbbf24' : '#fb923c',
                      'spark'
                    );
                  }
                }
              }
            }
            stepPedestrians(peds, player, vehicles, subDt, simTimeSec, {
              onPoliceShot: (shot) => {
                bulletDecals3d.spawnTracer(
                  shot.startX,
                  shot.startY,
                  shot.startZ,
                  shot.endX,
                  shot.endY,
                  shot.endZ
                );
                audioRef.current.playGunshot(
                  Math.max(0.14, 1 - shot.distToPlayer / 65)
                );
                if (shot.hitVehicleId) {
                  if (
                    shot.hitLocalX !== undefined &&
                    shot.hitLocalY !== undefined &&
                    shot.hitLocalZ !== undefined
                  ) {
                    bulletDecals3d.addVehicleDecal(
                      shot.hitVehicleId,
                      shot.hitLocalX,
                      shot.hitLocalY,
                      shot.hitLocalZ,
                      shot.hitLocalNx ?? 0,
                      shot.hitLocalNy ?? 1,
                      shot.hitLocalNz ?? 0,
                      0.16
                    );
                  }
                  const hitLL = metersXZToLatLng(shot.endX, shot.endZ);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 5.8, '#fbbf24', 'spark', 2.4);
                  audioRef.current.playImpactSound('vehicle');
                }
                if (shot.brokenGlassHits && shot.brokenGlassHits.length > 0) {
                  for (let gi = 0; gi < shot.brokenGlassHits.length; gi++) {
                    const gh = shot.brokenGlassHits[gi];
                    particles3d.spawnGlassBurstXYZ(gh.x, gh.y, gh.z, gh.nx, gh.nz, 12);
                  }
                  audioRef.current.playGlassBreak(
                    Math.max(0.18, 1 - shot.distToPlayer / 55)
                  );
                }
                if (shot.hitPlayer) {
                  traumaRef.current = Math.min(0.85, traumaRef.current + 0.16);
                  const hitLL = metersXZToLatLng(shot.endX, shot.endZ);
                  particles3d.spawnBurst(
                    hitLL.lat,
                    hitLL.lng,
                    8,
                    4.4,
                    '#ef4444',
                    'blood',
                    2.2
                  );
                  audioRef.current.playImpactSound('ped');
                }
              },
            });
            const disembarkedCops = stepPoliceDisembark(
              vehicles,
              peds,
              player,
              () => streamIdCounterRef.current.ped++
            );
            if (disembarkedCops.length > 0) {
              audioRef.current.playDoorOpen(false);
            }

            if (!policeArrestSeqRef.current && !activeHijackId && !activeExitId) {
              const arrestCop = findArrestingOfficerInReach(player, playerVeh, peds);
              if (arrestCop) {
                policeArrestSeqRef.current = startPoliceArrestSequence(player, playerVeh, arrestCop);
                steerInputRef.current = 0;
                throttleInputRef.current = 0;
              }
            }
            if (policeArrestSeqRef.current) {
              const arrestRes = stepPoliceArrestSequence(
                policeArrestSeqRef.current,
                player,
                vehicles,
                peds,
                subDt,
                pushPointOutOfWorld,
                {
                  onDoorOpen: () => {
                    audioRef.current.playDoorOpen(false);
                  },
                  onSubdueStart: () => {
                    showToast('¡Alto! Estás siendo arrestado', 2.0);
                  },
                }
              );
              if (arrestRes.done) {
                policeArrestSeqRef.current = null;
              }
              playerVeh = findVehicleById(vehicles, player.vehicleId);
            }

            const trafficPoles = trafficSignalPolesRef.current;
            stepVehicleTrafficPoleCollisions(vehicles, trafficPoles, player, peds, {
              onPoleKnocked: (pole, veh, impactSpeed, involvesPlayer) => {
                const sev = Math.min(1, Math.max(0.42, impactSpeed / 26));
                if (involvesPlayer) {
                  if (veh.kind !== 'moto') {
                    traumaRef.current = Math.min(0.92, traumaRef.current + 0.24 + sev * 0.4);
                    audioRef.current.playCrash(sev);
                    if (rumbleAllowed) {
                      crashRumbleUntilMsRef.current = now + 260;
                      triggerGamepadRumble(gp.index, 220, 0.55 * sev, 0.95 * sev);
                    }
                  } else {
                    traumaRef.current = Math.min(0.95, traumaRef.current + 0.35);
                    showToast('¡Derribaste el semáforo y saliste volando!', 2.4);
                  }
                } else {
                  const d = Math.hypot(pole.baseX - lngToX(player.lng), pole.baseZ - latToZ(player.lat));
                  if (d < 55) {
                    audioRef.current.playCrash(sev * Math.max(0.18, 1 - d / 55));
                  }
                }
                for (let k = 0; k < 14; k++) {
                  const ang = (Math.PI * 2 * k) / 14 + Math.random() * 0.35;
                  const spd = 2.6 + Math.random() * 5.2;
                  particles3d.spawnAtXYZ(
                    pole.baseX,
                    pole.baseY + 0.45,
                    pole.baseZ,
                    Math.cos(ang) * spd,
                    2.2 + Math.random() * 4.2,
                    Math.sin(ang) * spd,
                    0.65,
                    1.5,
                    k % 3 === 0 ? '#facc15' : '#fbbf24',
                    'spark'
                  );
                }
                for (let k = 0; k < 6; k++) {
                  particles3d.spawnAtXYZ(
                    pole.baseX + (Math.random() - 0.5) * 0.6,
                    pole.baseY + 0.35,
                    pole.baseZ + (Math.random() - 0.5) * 0.6,
                    (Math.random() - 0.5) * 2.2,
                    1.2 + Math.random() * 1.8,
                    (Math.random() - 0.5) * 2.2,
                    0.8,
                    1.9,
                    '#d6d3d1',
                    'smoke'
                  );
                }
              },
              onPoleBump: (pole, _veh, intoSpeed, involvesPlayer) => {
                const sev = Math.min(0.85, Math.max(0.2, intoSpeed / 22));
                if (involvesPlayer) {
                  traumaRef.current = Math.min(0.85, traumaRef.current + 0.16 + sev * 0.32);
                  audioRef.current.playCrash(sev);
                  if (rumbleAllowed && sev > 0.25) {
                    crashRumbleUntilMsRef.current = now + 200;
                    triggerGamepadRumble(gp.index, 160, 0.35 * sev, 0.8 * sev);
                  }
                }
                for (let k = 0; k < 7; k++) {
                  particles3d.spawnAtXYZ(
                    pole.baseX,
                    pole.baseY + 0.75,
                    pole.baseZ,
                    (Math.random() - 0.5) * 4.5,
                    1.4 + Math.random() * 2.5,
                    (Math.random() - 0.5) * 4.5,
                    0.45,
                    1.2,
                    '#fbbf24',
                    'spark'
                  );
                }
              },
              onMotoEject: handleMotoEject,
            });
            stepTrafficSignalPoles(trafficPoles, subDt);

            resolveCollisions(
              vehicles,
              player,
              peds,
              subDt,
              {
                onCrash: (cLat, cLng, sev, involvesPlayer) => {
                  // ONLY apply camera trauma & rumble when the player is directly involved!
                  if (involvesPlayer) {
                    traumaRef.current = Math.min(0.88, traumaRef.current + 0.12 + sev * 0.52);
                    audioRef.current.playCrash(sev);
                    if (rumbleAllowed && sev > 0.16) {
                      crashRumbleUntilMsRef.current = now + 180 + sev * 140;
                      triggerGamepadRumble(gp.index, 160 + sev * 210, 0.35 * sev, 0.9 * sev);
                    }
                  } else {
                    const d = haversineMeters(player, { lat: cLat, lng: cLng });
                    if (d < 45) {
                      audioRef.current.playCrash(sev * Math.max(0.15, 1 - d / 45));
                    }
                  }
                  const sparkCount = involvesPlayer ? Math.round(6 + sev * 12) : Math.round(4 + sev * 6);
                  particles3d.spawnBurst(cLat, cLng, sparkCount, 5.2 + sev * 3.2, '#fbbf24', 'spark', 2.8 + sev * 0.8);
                  if (sev > 0.32) {
                    particles3d.spawnBurst(cLat, cLng, involvesPlayer ? 7 : 4, 3.6 + sev * 2.2, '#d6d3d1', 'smoke', 2.6 + sev);
                  }
                },
                onPedHit: (ped, involvesPlayer) => {
                  if (involvesPlayer) {
                    traumaRef.current = Math.min(0.7, traumaRef.current + 0.22);
                    audioRef.current.playCrash(0.35);
                  }
                  particles3d.spawnBurst(ped.lat, ped.lng, 10, 4.5, '#ef4444', 'blood', 2.8);
                },
                onMotoEject: handleMotoEject,
                onWindshieldEject: handleWindshieldEject,
              },
              activeHijackId ?? activeExitId ?? activeArrestVehId,
              noclipRef.current
            );

            // Sync player coordinates AFTER collision resolution so camera & world never lag 1 frame
            if (playerVeh && player.vehicleId === playerVeh.id) {
              player.lat = playerVeh.lat;
              player.lng = playerVeh.lng;
              player.heading = playerVeh.heading;
              player.speed = Math.abs(playerVeh.speed);
            }
          }

          // Third-person weapon aiming, shooting, reload, Molotov aim/throw, & NPC panic
          if (weaponCooldown > 0) weaponCooldown = Math.max(0, weaponCooldown - simDt);
          if (molotovCooldown > 0) molotovCooldown = Math.max(0, molotovCooldown - simDt);
          if (molotovThrowAnimTimer > 0) molotovThrowAnimTimer = Math.max(0, molotovThrowAnimTimer - simDt);
          if (recoilTimer > 0) recoilTimer = Math.max(0, recoilTimer - simDt);
          if (muzzleFlashTimer > 0) muzzleFlashTimer = Math.max(0, muzzleFlashTimer - simDt);
          if (aimHoldTimer > 0) aimHoldTimer = Math.max(0, aimHoldTimer - simDt);
          if (hitMarkerTimer > 0) hitMarkerTimer = Math.max(0, hitMarkerTimer - simDt);
          crosshairSpread = Math.max(0, crosshairSpread - simDt * 3.4);

          if (reloadTimer > 0) {
            reloadTimer = Math.max(0, reloadTimer - simDt);
            if (reloadTimer <= 0) {
              player.pistolAmmo = player.pistolMagSize ?? PISTOL_MAG_SIZE;
            }
          }

          const arrestActiveNow = Boolean(policeArrestSeqRef.current);
          const isKnockedOrRagdoll =
            !playerVeh &&
            ((player.ragdoll && player.ragdoll.phase !== 'none') ||
              (player.euphoria && player.euphoria.phase !== 'none') ||
              (player.knockTimer ?? 0) > 0);
          const weaponActionEligible =
            !arrestActiveNow &&
            !activeHijackId &&
            !activeExitId &&
            !vehicleApproachRef.current &&
            !isKnockedOrRagdoll &&
            !player.swimming;
          const hasPistol =
            weaponActionEligible && (player.equippedWeapon ?? 'unarmed') === 'pistol';
          const equippedThrowable: ThrowableKind | null =
            weaponActionEligible && isThrowableWeapon(player.equippedWeapon ?? 'unarmed')
              ? (player.equippedWeapon as ThrowableKind)
              : null;
          const hasMolotov = equippedThrowable !== null;
          const gpFireBinding = playerVeh ? gpB.vehicleFire : gpB.onFootFire;
          const gpAimBinding = playerVeh ? gpB.vehicleAim : gpB.onFootAim;
          const gpFireNow =
            weaponActionEligible &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            gp.connected &&
            isGamepadInputHeld(gp, gpFireBinding);
          const gpFireEdge = gpFireNow && !prevGpTriggerFire;
          prevGpTriggerFire = gpFireNow;

          const pcFireHeld = isPcActionHeld('fire');
          const pcFireEdgeRaw = isPcActionEdge('fire');
          const pcFireEdge = pcFireEdgeRaw || (hasPistol && pcFireHeld);
          mouseButtonJustPressedRef.current = {};

          if (reloadRequestedRef.current) {
            reloadRequestedRef.current = false;
            const curAmmo = player.pistolAmmo ?? PISTOL_MAG_SIZE;
            const maxAmmo = player.pistolMagSize ?? PISTOL_MAG_SIZE;
            if (hasPistol && reloadTimer <= 0 && curAmmo < maxAmmo) {
              reloadTimer = PISTOL_RELOAD_SEC;
              audioRef.current.playReloadSound();
            }
          }

          const fireTriggered =
            hasPistol &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (pcFireEdge || gpFireEdge);

          const unarmedMeleeTriggered =
            !arrestActiveNow &&
            !activeHijackId &&
            !activeExitId &&
            !vehicleApproachRef.current &&
            !isKnockedOrRagdoll &&
            !playerVeh &&
            (player.equippedWeapon ?? 'unarmed') === 'unarmed' &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (isPcActionEdge('fire') || gpFireEdge);

          if (unarmedMeleeTriggered && weaponCooldown <= 0) {
            weaponCooldown = 0.42;
            recoilTimer = 0.24;
            const meleeOutcome = applyUnarmedMeleeAttack(player, peds);
            if (meleeOutcome.hitPed) {
              audioRef.current.playImpactSound('ped');
              hitMarkerTimer = 0.16;
              hitMarkerKill = meleeOutcome.pedKilled;
              particles3d.spawnBurst(
                meleeOutcome.hitPed.lat,
                meleeOutcome.hitPed.lng,
                8,
                3.8,
                '#ef4444',
                'blood',
                2.2
              );
              if (rumbleAllowed) {
                triggerGamepadRumble(gp.index, 80, 0.35, 0.45);
              }
            }
          }

          aimedPedIdNow = null;
          isAimingNow =
            (hasPistol || hasMolotov) &&
            !menuSuppressesGameplay &&
            !weaponWheelRef.current.open &&
            (isPcActionHeld('aim') || (gp.connected && isGamepadInputHeld(gp, gpAimBinding)));

          if (hasPistol && (isAimingNow || aimHoldTimer > 0 || fireTriggered)) {
            const pxPre = lngToX(playerVeh ? playerVeh.lng : player.lng);
            const pzPre = latToZ(playerVeh ? playerVeh.lat : player.lat);
            const pyPre =
              surfaceHeightAtXZ(pxPre, pzPre) +
              (player.verticalY ?? 0) +
              (playerVeh ? 1.15 : 1.32);
            const willShootNow = fireTriggered && weaponCooldown <= 0 && reloadTimer <= 0;

            let resolvedHit: ReturnType<typeof castWeaponRay> | null = null;
            let hipFireAutoLocked = false;
            if (isAimingNow) {
              resolvedHit = computeLiveCrosshairTarget(pxPre, pyPre, pzPre, Boolean(playerVeh));
              if (!playerVeh && resolvedHit.kind === 'ped' && resolvedHit.targetId) {
                aimedPedIdNow = resolvedHit.targetId;
              }
              triggerAimedWeaponPanic(
                _aimRayOrigin.x,
                _aimRayOrigin.y,
                _aimRayOrigin.z,
                _aimRayDir.x,
                _aimRayDir.y,
                _aimRayDir.z,
                PISTOL_MAX_RANGE_M,
                player,
                peds
              );
            } else if (willShootNow) {
              // Hip-fire without aiming: only auto-locks onto unobstructed NPCs at very close range;
              // otherwise shoots strictly straight ahead in the character's facing direction.
              camera.updateMatrixWorld();
              const m = camera.matrixWorld.elements;
              _hipCamBasis.camX = camera.position.x;
              _hipCamBasis.camY = camera.position.y;
              _hipCamBasis.camZ = camera.position.z;
              _hipCamBasis.rightX = m[0];
              _hipCamBasis.rightY = m[1];
              _hipCamBasis.rightZ = m[2];
              _hipCamBasis.upX = m[4];
              _hipCamBasis.upY = m[5];
              _hipCamBasis.upZ = m[6];
              _hipCamBasis.fwdX = -m[8];
              _hipCamBasis.fwdY = -m[9];
              _hipCamBasis.fwdZ = -m[10];
              _hipCamBasis.tanHalfFovY = Math.tan((camera.fov * Math.PI) / 360);
              _hipCamBasis.aspect = camera.aspect;

              const hipRes = resolveHipFireShot(
                pxPre,
                pyPre,
                pzPre,
                playerVeh ? playerVeh.heading : player.heading,
                _hipCamBasis,
                vehicles,
                peds,
                player.vehicleId
              );
              _aimWorldTarget.set(hipRes.targetX, hipRes.targetY, hipRes.targetZ);
              resolvedHit = hipRes.hit;
              hipFireAutoLocked = hipRes.usedAutoTarget;
            }

            if (!playerVeh && (isAimingNow || (willShootNow && hipFireAutoLocked))) {
              const targetBearing = Math.atan2(_aimWorldTarget.z - pzPre, _aimWorldTarget.x - pxPre);
              const aimDiff = normalizeAngle(targetBearing - player.heading);
              const aimTurnRate = willShootNow ? 1.0 : Math.min(1, simDt * 22);
              player.heading = normalizeAngle(player.heading + aimDiff * aimTurnRate);
            }

            if (willShootNow && resolvedHit) {
              const curAmmo = player.pistolAmmo ?? PISTOL_MAG_SIZE;
              if (curAmmo > 0) {
                player.pistolAmmo = curAmmo - 1;
                weaponCooldown = PISTOL_COOLDOWN_SEC;
                recoilTimer = 0.16;
                muzzleFlashTimer = 0.055;
                aimHoldTimer = isAimingNow ? 0.72 : 0.48;
                crosshairSpread = Math.min(1.0, crosshairSpread + 0.42);
                traumaRef.current = Math.min(0.85, traumaRef.current + 0.09);
                audioRef.current.playGunshot();
                if (rumbleAllowed) {
                  triggerGamepadRumble(gp.index, 85, 0.32, 0.55);
                }

                const hit = resolvedHit;
                const pxNow = pxPre;
                const pzNow = pzPre;
                const pgyNow = surfaceHeightAtXZ(pxNow, pzNow) + (player.verticalY ?? 0);

                // Snap character pose to aimed pose on fire so tracer exits straight from aimed barrel
                const seatedVehRig = playerVeh ? vehicleRigs.get(playerVeh.id) ?? null : null;
                if (playerVeh && seatedVehRig && cameraPresetRef.current !== 'hood' && playerRig.muzzleFlashMesh) {
                  if (playerRig.root.parent !== seatedVehRig.driverSeatAnchor) {
                    seatedVehRig.driverSeatAnchor.add(playerRig.root);
                  }
                  const seatedCamYaw = normalizeAngle(chaseCamStateRef.current.yaw + userOrbitOffsetRef.current);
                  applySolvedSeatedAimPose(
                    playerRig,
                    seatedVehRig,
                    playerVeh.kind,
                    playerVeh.steerAngle,
                    normalizeAngle(seatedCamYaw - playerVeh.heading),
                    cameraPitchRef.current,
                    1,
                    true
                  );
                  seatedVehRig.root.updateMatrixWorld();
                  playerRig.muzzleFlashMesh.getWorldPosition(_muzzleWorld);
                } else if (!playerVeh && playerRig.muzzleFlashMesh && playerRig.root.parent === scene) {
                  playerRig.root.position.set(pxNow, pgyNow, pzNow);
                  playerRig.root.rotation.y = -player.heading;
                  applySolvedStandingAimPose(
                    playerRig,
                    Math.min(1, player.speed / 6.5),
                    player.walkPhase,
                    true,
                    1,
                    true,
                    player.verticalY ?? 0
                  );
                  playerRig.root.updateMatrixWorld();
                  playerRig.muzzleFlashMesh.getWorldPosition(_muzzleWorld);
                } else {
                  const sideOff = playerVeh ? 0.65 : 0;
                  _muzzleWorld.set(
                    pxNow + Math.cos(activeCamYaw) * 0.55 + Math.sin(player.heading) * sideOff,
                    pgyNow + (playerVeh ? 1.35 : 1.48),
                    pzNow + Math.sin(activeCamYaw) * 0.55 - Math.cos(player.heading) * sideOff
                  );
                }
                bulletDecals3d.spawnTracer(
                  _muzzleWorld.x,
                  _muzzleWorld.y,
                  _muzzleWorld.z,
                  hit.x,
                  hit.y,
                  hit.z
                );
                dynamicLightPool3d.triggerMuzzleFlash(
                  _muzzleWorld.x,
                  _muzzleWorld.y,
                  _muzzleWorld.z
                );

                const shotOutcome = applyWeaponShotImpact(
                  hit,
                  pxNow,
                  pzNow,
                  player,
                  vehicles,
                  peds,
                  Math.random,
                  { isAimed: isAimingNow }
                );

                for (let gi = 0; gi < shotOutcome.brokenGlassHits.length; gi++) {
                  const gh = shotOutcome.brokenGlassHits[gi];
                  particles3d.spawnGlassBurstXYZ(gh.x, gh.y, gh.z, gh.nx, gh.nz, 14);
                }
                if (shotOutcome.brokenGlassHits.length > 0) {
                  audioRef.current.playGlassBreak(1.0);
                }

                if (hit.kind === 'building') {
                  bulletDecals3d.addWorldDecal(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz, 0.2);
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 5.2, '#e2e8f0', 'smoke', 2.4);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 4, 6.2, '#fde047', 'spark', 2.2);
                  audioRef.current.playImpactSound('building');
                } else if (hit.kind === 'ground') {
                  bulletDecals3d.addWorldDecal(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz, 0.22);
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 4.6, '#d6d3d1', 'smoke', 2.4);
                  audioRef.current.playImpactSound('ground');
                } else if (hit.kind === 'vehicle' && hit.targetId) {
                  if (
                    hit.localX !== undefined &&
                    hit.localY !== undefined &&
                    hit.localZ !== undefined
                  ) {
                    bulletDecals3d.addVehicleDecal(
                      hit.targetId,
                      hit.localX,
                      hit.localY,
                      hit.localZ,
                      hit.localNx ?? 0,
                      hit.localNy ?? 1,
                      hit.localNz ?? 0,
                      0.18
                    );
                  }
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 12, 7.2, '#fbbf24', 'spark', 2.8);
                  audioRef.current.playImpactSound('vehicle');
                  hitMarkerTimer = 0.14;
                  hitMarkerKill = false;
                } else if (hit.kind === 'ped' || hit.kind === 'occupant') {
                  const hitLL = metersXZToLatLng(hit.x, hit.z);
                  if (hit.throughGlass) {
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 6, 4.8, '#bae6fd', 'spark', 2.0);
                  }
                  particles3d.spawnBurst(hitLL.lat, hitLL.lng, 11, 4.8, '#ef4444', 'blood', 2.6);
                  audioRef.current.playImpactSound('ped');
                  hitMarkerTimer = 0.18;
                  hitMarkerKill = shotOutcome.pedKilled;
                }

                if (player.pistolAmmo <= 0) {
                  reloadTimer = PISTOL_RELOAD_SEC;
                  audioRef.current.playReloadSound();
                }
              }
            }
          }

          // Molotov & Grenade aiming arc preview & projectile throw
          molotovAimPreviewActiveRef.current = false;
          if (equippedThrowable && !menuSuppressesGameplay && !weaponWheelRef.current.open) {
            const isGrenade = equippedThrowable === 'grenade';
            const curThrowAmmo = isGrenade
              ? (player.grenadeAmmo ?? GRENADE_INITIAL_AMMO)
              : (player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO);
            const pxMol = lngToX(playerVeh ? playerVeh.lng : player.lng);
            const pzMol = latToZ(playerVeh ? playerVeh.lat : player.lat);
            const pyMol =
              surfaceHeightAtXZ(pxMol, pzMol) +
              (player.verticalY ?? 0) +
              (playerVeh ? 1.25 : 1.42);
            const throwYaw = isAimingNow
              ? activeCamYaw
              : playerVeh
              ? activeCamYaw
              : player.heading;

            if (!playerVeh && isAimingNow) {
              const yawDiff = normalizeAngle(throwYaw - player.heading);
              player.heading = normalizeAngle(player.heading + yawDiff * Math.min(1, simDt * 18));
            }

            const launch = computeMolotovThrowLaunch({
              originX: pxMol,
              originY: pyMol,
              originZ: pzMol,
              throwYaw,
              aimPitchRad: cameraPitchRef.current,
              isAiming: isAimingNow,
              carrierSpeed: playerVeh ? playerVeh.speed : player.speed,
              carrierHeading: playerVeh ? playerVeh.heading : player.heading,
            });

            if (isAimingNow && curThrowAmmo > 0) {
              molotovArcScratchRef.current.kind = equippedThrowable;
              sampleMolotovTrajectoryArcInPlace(
                launch.startX,
                launch.startY,
                launch.startZ,
                launch.vx,
                launch.vy,
                launch.vz,
                vehicles,
                player.vehicleId,
                molotovArcScratchRef.current
              );
              molotovAimPreviewActiveRef.current = true;
            }

            const throwTriggered = pcFireEdgeRaw || gpFireEdge;
            if (throwTriggered && molotovCooldown <= 0 && curThrowAmmo > 0) {
              if (isGrenade) {
                player.grenadeAmmo = curThrowAmmo - 1;
                molotovCooldown = GRENADE_THROW_COOLDOWN_SEC;
              } else {
                player.molotovAmmo = curThrowAmmo - 1;
                molotovCooldown = MOLOTOV_THROW_COOLDOWN_SEC;
              }
              molotovThrowAnimTimer = 0.32;
              if (!playerVeh) {
                player.heading = throwYaw;
              }
              spawnMolotovProjectile(molotovProjectilesRef.current, {
                id: `${equippedThrowable}-${Date.now()}-${curThrowAmmo}`,
                kind: equippedThrowable,
                startX: launch.startX,
                startY: launch.startY,
                startZ: launch.startZ,
                vx: launch.vx,
                vy: launch.vy,
                vz: launch.vz,
                fromVehicleId: player.vehicleId,
              });
              audioRef.current.playMolotovThrow();
              if (rumbleAllowed) {
                triggerGamepadRumble(gp.index, 70, 0.24, 0.34);
              }
            }
          }

          stepMolotovSystem(molotovProjectilesRef.current, molotovZonesRef.current, player, vehicles, peds, simDt, {
            godMode: godModeRef.current,
            callbacks: {
              onShatter: (ev) => {
                const distToPlayer = Math.hypot(
                  lngToX(player.lng) - ev.x,
                  latToZ(player.lat) - ev.z
                );
                const earVol = Math.max(0.18, Math.min(1.0, 1.0 - distToPlayer / 68));
                if (ev.inWater) {
                  audioRef.current.playWaterSplash(earVol * 0.75);
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 10, 4.2, '#e2e8f0', 'smoke', 2.4);
                  }
                } else {
                  audioRef.current.playMolotovShatter(earVol);
                  dynamicLightPool3d.triggerMolotovImpactFlash(ev.x, ev.y + 0.55, ev.z);
                  fireFx3d.spawnExplosionFireburst(ev.x, ev.y, ev.z);
                  const traumaBoost = Math.max(0, 0.26 * Math.max(0, 1 - distToPlayer / 32));
                  if (traumaBoost > 0.01) {
                    traumaRef.current = Math.min(0.85, traumaRef.current + traumaBoost);
                  }
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 7.6, '#fb923c', 'spark', 2.8);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 8, 4.4, '#27272a', 'smoke', 3.0);
                  }
                }
              },
              onGrenadeBounce: (bx, _by, bz, speed) => {
                const distToPlayer = Math.hypot(
                  lngToX(player.lng) - bx,
                  latToZ(player.lat) - bz
                );
                if (distToPlayer < 48) {
                  const earVol = Math.max(0.12, Math.min(0.95, 1.0 - distToPlayer / 48));
                  audioRef.current.playGrenadeBounce(Math.min(1, 0.25 + speed * 0.08) * earVol);
                }
              },
              onGrenadeExplode: (ev) => {
                const distToPlayer = Math.hypot(
                  lngToX(player.lng) - ev.x,
                  latToZ(player.lat) - ev.z
                );
                const earInt = Math.max(0.18, Math.min(1.0, 1.0 - distToPlayer / 72));
                if (ev.inWater) {
                  audioRef.current.playWaterSplash(earInt * 0.9);
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 5.5, '#e2e8f0', 'smoke', 2.8);
                  }
                } else {
                  audioRef.current.playExplosion(earInt);
                  dynamicLightPool3d.triggerExplosionFlash(ev.x, ev.y + 0.65, ev.z);
                  fireFx3d.spawnExplosionFireburst(ev.x, ev.y, ev.z);
                  const traumaBoost = distToPlayer < 45 ? 0.78 * Math.pow(1 - distToPlayer / 45, 1.35) : 0;
                  traumaRef.current = Math.min(1.0, traumaRef.current + traumaBoost);
                  triggerExplosionCameraFeedback(
                    explosionCamRef.current,
                    ev.x,
                    ev.z,
                    lngToX(player.lng),
                    latToZ(player.lat),
                    52,
                    0.88
                  );
                  if (rumbleAllowed && distToPlayer < 32) {
                    const rScale = Math.max(0.2, 1 - distToPlayer / 32);
                    crashRumbleUntilMsRef.current = now + 340;
                    triggerGamepadRumble(gp.index, 300, 0.55 * rScale, 0.9 * rScale);
                  }
                  if (gSettings.particles) {
                    const hitLL = metersXZToLatLng(ev.x, ev.z);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 22, 11.5, '#f97316', 'spark', 4.0);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 8.2, '#facc15', 'spark', 3.0);
                    particles3d.spawnBurst(hitLL.lat, hitLL.lng, 14, 5.6, '#18181b', 'smoke', 4.2);
                  }
                  if (ev.playerBlastHit) {
                    showToast(
                      player.hp <= 0
                        ? '¡Moriste por la explosión de la granada!'
                        : `¡Granada! -${ev.playerBlastDamage} HP`,
                      2.1
                    );
                  }
                }
              },
              onIgniteVehicle: (v) => {
                if (playerVeh && v.id === playerVeh.id) {
                  showToast('¡El vehículo está en llamas! Sal antes de que explote', 2.8);
                }
              },
            },
          });

          weaponVisualStateRef.current.isAiming = isAimingNow || aimHoldTimer > 0;
          weaponVisualStateRef.current.activelyAiming = isAimingNow;
          weaponVisualStateRef.current.aimPitch = isAimingNow ? cameraPitchRef.current - 0.16 : 0;
          weaponVisualStateRef.current.recoil01 = recoilTimer / 0.16;
          weaponVisualStateRef.current.muzzleFlashActive = muzzleFlashTimer > 0;
          weaponVisualStateRef.current.molotovThrow01 = Math.min(1, molotovThrowAnimTimer / 0.32);

          if (playerVeh) {
            driveDistTraveledRef.current += Math.abs(playerVeh.speed) * simDt;
            const curX = lngToX(playerVeh.lng);
            const curZ = latToZ(playerVeh.lat);
            const curSurface = getSurfaceAtXZ(curX, curZ);
            const surfRumble = computeVehicleSurfaceRumble({
              surface: curSurface,
              prevSurface: prevDriveSurfaceRef.current,
              speedMs: playerVeh.speed,
              maxSpeedMs: playerVeh.maxSpeed,
              lateralSpeedMs: playerVeh.lateralSpeed,
              handbrake: Boolean(input.handbrake),
              vehicleKind: playerVeh.kind,
              distTraveledM: driveDistTraveledRef.current,
              suspVel: playerVeh.suspVel ?? 0,
            });
            prevDriveSurfaceRef.current = curSurface;

            if (rumbleAllowed && now >= crashRumbleUntilMsRef.current) {
              if (surfRumble.curbBump) {
                lastSurfaceRumbleMsRef.current = now;
                triggerGamepadRumble(
                  gp.index,
                  surfRumble.durationMs,
                  surfRumble.weakMagnitude,
                  surfRumble.strongMagnitude
                );
              } else if (
                (surfRumble.weakMagnitude > 0.015 || surfRumble.strongMagnitude > 0.015) &&
                now - lastSurfaceRumbleMsRef.current >= 75
              ) {
                lastSurfaceRumbleMsRef.current = now;
                triggerGamepadRumble(
                  gp.index,
                  surfRumble.durationMs,
                  surfRumble.weakMagnitude,
                  surfRumble.strongMagnitude
                );
              }
            }
          } else {
            prevDriveSurfaceRef.current = null;
            driveDistTraveledRef.current = 0;
          }

          stepBurningVehicles(vehicles, player, peds, simDt, {
            onIgnite: (v) => {
              if (playerVeh && v.id === playerVeh.id) {
                showToast('¡El vehículo está en llamas! Sal antes de que explote', 2.8);
              }
            },
            onExplosion: (ev) => {
              const distToPlayer = Math.hypot(
                lngToX(player.lng) - ev.x,
                latToZ(player.lat) - ev.z
              );
              const earInt = Math.max(0.18, Math.min(1.0, 1.0 - distToPlayer / 75));
              audioRef.current.playExplosion(earInt);
              dynamicLightPool3d.triggerExplosionFlash(ev.x, ev.y + 0.65, ev.z);
              fireFx3d.spawnExplosionFireburst(ev.x, ev.y, ev.z);

              const traumaBoost = distToPlayer < 52 ? 0.95 * Math.pow(1 - distToPlayer / 52, 1.35) : 0;
              traumaRef.current = Math.min(1.0, traumaRef.current + traumaBoost);
              triggerExplosionCameraFeedback(
                explosionCamRef.current,
                ev.x,
                ev.z,
                lngToX(player.lng),
                latToZ(player.lat),
                65,
                1.0
              );

              if (rumbleAllowed && distToPlayer < 38) {
                const rScale = Math.max(0.2, 1 - distToPlayer / 38);
                crashRumbleUntilMsRef.current = now + 420;
                triggerGamepadRumble(gp.index, 380, 0.65 * rScale, 1.0 * rScale);
              }

              if (gSettings.particles) {
                particles3d.spawnBurst(ev.vehicle.lat, ev.vehicle.lng, 28, 13.5, '#f97316', 'spark', 4.6);
                particles3d.spawnBurst(ev.vehicle.lat, ev.vehicle.lng, 18, 9.2, '#facc15', 'spark', 3.4);
                particles3d.spawnBurst(ev.vehicle.lat, ev.vehicle.lng, 16, 6.4, '#18181b', 'smoke', 4.8);
              }

              if (ev.playerInsideKilled) {
                playerVeh = null;
                vehicleBannerRef.current = null;
                showToast('¡Moriste en la explosión del vehículo!', 2.6);
              } else if (ev.playerBlastHit) {
                showToast(
                  player.hp <= 0
                    ? '¡Moriste por la onda expansiva!'
                    : `¡Onda expansiva! -${ev.playerBlastDamage} HP`,
                  2.4
                );
              }
            },
          });
          playerVeh = findVehicleById(vehicles, player.vehicleId);
          if (!playerVeh && vehicleBannerRef.current) {
            vehicleBannerRef.current = null;
          }

          const prevWantedLevel = player.wantedLevel;
          const prevDispatchLeft = player.wantedDispatchLeft ?? 0;

          stepWantedDecay(player, simDt);

          const pursuitRes = stepPolicePursuitAndEscape(player, vehicles, peds, simDt);
          if (prevWantedLevel === 0 && player.wantedLevel >= 1 && (player.wantedDispatchLeft ?? 0) > 0) {
            showToast('¡Alerta policial! Patrullas en camino al área', 2.6);
          } else if (prevDispatchLeft > 0 && (player.wantedDispatchLeft ?? 0) <= 0 && player.wantedLevel >= 1) {
            showToast('¡Patrullas desplegadas! Persecución iniciada', 2.6);
          } else if (pursuitRes.enteredPassive) {
            showToast('Policía en búsqueda pasiva · Evita que te vea una patrulla', 3.0);
          } else if (pursuitRes.spottedAgain) {
            showToast('¡Una patrulla te vio en el área! Persecución activa', 2.8);
          } else if (pursuitRes.escaped) {
            audioRef.current.playMissionChime(true);
            showToast('Alerta policial desactivada · +$100', 3.4);
          }

          if (
            player.wantedLevel >= 1 &&
            player.wantedState === 'active' &&
            (player.wantedDispatchLeft ?? 0) <= 0
          ) {
            const desiredPolice = Math.min(6, Math.max(1, player.wantedLevel));
            let policeCount = 0;
            let healthyNearCount = 0;
            let farOrWrecked: Vehicle | null = null;
            for (let i = 0; i < vehicles.length; i++) {
              const v = vehicles[i];
              if (v.kind !== 'police' || v.occupiedBy === 'player' || v.onFire) continue;
              policeCount++;
              const dist = haversineMeters(v, player);
              if (v.hp > 0 && dist < 250) {
                healthyNearCount++;
              } else if (!farOrWrecked && !v.onFire && (dist >= 250 || (v.hp <= 0 && dist >= 90))) {
                farOrWrecked = v;
              }
            }

            if (healthyNearCount < desiredPolice && (farOrWrecked || policeCount < 8)) {
              const spawnPick = findOutOfViewPoliceSpawn({
                playerX: lngToX(player.lng),
                playerZ: latToZ(player.lat),
                playerHeading: player.heading,
                camX: camera.position.x,
                camZ: camera.position.z,
                camLookX: _lookTarget.x,
                camLookZ: _lookTarget.z,
                fovDeg: camera.fov,
                aspect: camera.aspect,
                existingVehicles: vehicles,
                minDistM: 92,
                maxDistM: 195,
              });

              const spawnNode =
                spawnPick?.node ??
                findNearestRoadNode(
                  metersXZToLatLng(
                    lngToX(player.lng) - Math.cos(player.heading) * 145,
                    latToZ(player.lat) - Math.sin(player.heading) * 145
                  )
                );
              const targetN = spawnPick?.targetNodeId ?? spawnNode.neighbors[0] ?? spawnNode.id;
              const initHeading =
                spawnPick?.initHeading ??
                Math.atan2(
                  latToZ(player.lat) - latToZ(spawnNode.lat),
                  lngToX(player.lng) - lngToX(spawnNode.lng)
                );

              const spawnSurfY = surfaceHeightAtXZ(lngToX(spawnNode.lng), latToZ(spawnNode.lat));
              if (farOrWrecked) {
                farOrWrecked.lat = spawnNode.lat;
                farOrWrecked.lng = spawnNode.lng;
                farOrWrecked.heading = initHeading;
                farOrWrecked.hp = farOrWrecked.maxHp;
                farOrWrecked.onFire = false;
                farOrWrecked.fireTimer = 0;
                farOrWrecked.exploded = false;
                farOrWrecked.waterDamaged = false;
                farOrWrecked.waterSubmergeTime = 0;
                farOrWrecked.inWater = false;
                farOrWrecked.driverDead = false;
                farOrWrecked.coastingDriverless = false;
                resetVehiclePanelDamage(farOrWrecked);
                farOrWrecked.brokenWindows = undefined;
                farOrWrecked.occupiedBy = 'npc';
                farOrWrecked.driverHp = 110;
                farOrWrecked.sirenOn = true;
                farOrWrecked.speed = 22;
                farOrWrecked.lateralSpeed = 0;
                farOrWrecked.steerAngle = 0;
                farOrWrecked.pitchImpulse = 0;
                farOrWrecked.rollAngle = 0;
                farOrWrecked.suspOffset = 0;
                farOrWrecked.suspVel = 0;
                farOrWrecked.yawVel = 0;
                farOrWrecked.bodyY = spawnSurfY;
                farOrWrecked.verticalY = 0;
                farOrWrecked.verticalVel = 0;
                farOrWrecked.bodyPitch = 0;
                farOrWrecked.pitchVel = 0;
                farOrWrecked.bodyRoll = 0;
                farOrWrecked.rollVel = 0;
                farOrWrecked.wheelDroop = [0, 0, 0, 0];
                farOrWrecked.groundedWheelCount = 4;
                farOrWrecked.tractionLossTimer = 0;
                farOrWrecked.impactShudder = 0;
                farOrWrecked.impactStunTimer = 0;
                farOrWrecked.fallen = false;
                farOrWrecked.fallAngle = 0;
                farOrWrecked.fallAngularVel = 0;
                farOrWrecked.fallSide = undefined;
                farOrWrecked.aiTargetNodeId = targetN;
                farOrWrecked.aiPrevNodeId = spawnNode.id;
                farOrWrecked.aiPursuitRouteIds = undefined;
                farOrWrecked.aiPursuitRole = undefined;
                farOrWrecked.aiPursuitRouteTimer = 0;
                farOrWrecked.aiStuckTimer = 0;
                farOrWrecked.aiReverseTimer = 0;
                farOrWrecked.aiPoliceBoostTimer = 6.5;
                farOrWrecked.aiPoliceDisembarked = false;
              } else if (policeCount < 8) {
                const spec = VEHICLE_SPECS.police;
                vehicles.push({
                  id: `veh-cop-reinf-${nextPoliceSpawnIdRef.current++}`,
                  kind: 'police',
                  name: spec.name,
                  lat: spawnNode.lat,
                  lng: spawnNode.lng,
                  heading: initHeading,
                  speed: 22,
                  lateralSpeed: 0,
                  steerAngle: 0,
                  pitchImpulse: 0,
                  rollAngle: 0,
                  suspOffset: 0,
                  suspVel: 0,
                  yawVel: 0,
                  bodyY: spawnSurfY,
                  verticalY: 0,
                  verticalVel: 0,
                  bodyPitch: 0,
                  pitchVel: 0,
                  bodyRoll: 0,
                  rollVel: 0,
                  wheelDroop: [0, 0, 0, 0],
                  groundedWheelCount: 4,
                  maxSpeed: spec.maxSpeed,
                  accel: spec.accel,
                  turnRate: spec.turnRate,
                  lengthM: spec.lengthM,
                  widthM: spec.widthM,
                  mass: spec.mass,
                  hp: spec.hp,
                  maxHp: spec.hp,
                  frontDamage: 0,
                  rearDamage: 0,
                  sideDamage: 0,
                  smokeTimer: 0,
                  color: spec.colors[0],
                  accentColor: spec.accentColor,
                  occupiedBy: 'npc',
                  driverHp: 110,
                  sirenOn: true,
                  hitFlash: 0,
                  aiTargetNodeId: targetN,
                  aiPrevNodeId: spawnNode.id,
                  aiWaitTimer: 0,
                  aiPursuitRouteTimer: 0,
                  aiStuckTimer: 0,
                  aiReverseTimer: 0,
                  aiPoliceBoostTimer: 6.5,
                  aiPoliceDisembarked: false,
                });
              }
            }
          }

          const mOutcome = stepActiveMission(missions, player, simDt);
          if (mOutcome.completedMission) {
            completedCountRef.current += 1;
            setMissionsUi([...missions]);
            audioRef.current.playMissionChime(true);
            showToast(`¡Misión completada! +$${mOutcome.completedMission.rewardCash}`, 3.2);
          } else if (mOutcome.failedMission) {
            setMissionsUi([...missions]);
            showToast('Tiempo agotado en la misión', 2.5);
          }

          const cwp = customWaypointRef.current;
          if (cwp) {
            if (cwp.routePath.length >= 2) {
              cwp.routePath = consumeRouteProgress(cwp.routePath, player);
            }
            if (haversineMeters(player, cwp) <= 18) {
              customWaypointRef.current = null;
              minimapLiveRef.current.customWaypoint = null;
              setCustomWaypointUi(null);
              audioRef.current.playMissionChime(true);
              showToast(`¡Llegaste a ${cwp.label}!`, 3.0);
            }
          }

          const currentSector = getSectorName(player.lat, player.lng);
          if (currentSector !== lastSectorRef.current) {
            lastSectorRef.current = currentSector;
            const sxz = latLngToMetersXZ(player.lat, player.lng);
            zoneBannerRef.current = {
              info: {
                title: currentSector,
                altitudeM: Math.round(elevationMetersAtXZ(sxz.x, sxz.z)),
              },
              timer: 3.0,
            };
          }

          if (godModeRef.current) {
            player.hp = player.maxHp;
            player.stamina = 100;
            player.bustedProgress = 0;
            player.bustedDone = false;
            if (playerVeh && player.vehicleId === playerVeh.id) {
              playerVeh.hp = playerVeh.maxHp;
              playerVeh.onFire = false;
              playerVeh.waterDamaged = false;
            }
          }

          if (player.hp <= 0 || player.bustedDone || player.bustedProgress >= 1) {
            endReasonRef.current =
              player.bustedDone || player.bustedProgress >= 1 ? 'busted' : 'wasted';
            phaseRef.current = 'gameover';
            vehicleApproachRef.current = null;
            hijackSeqRef.current = null;
            document.exitPointerLock?.();
            syncBodyState('gameover');
            audioRef.current.silenceLoops();
            keysHeldRef.current = {};
            lookBehindRef.current = false;
            steerInputRef.current = 0;
          }

          puddleWetnessRef.current = stepPuddleWetness(
            puddleWetnessRef.current,
            lastRainAmountRef.current,
            simDt
          );
          const pNowXForPuddles = lngToX(player.lng);
          const pNowZForPuddles = latToZ(player.lat);
          puddleField3d.update(
            pNowXForPuddles,
            pNowZForPuddles,
            puddleWetnessRef.current,
            lastRainAmountRef.current,
            simTimeSec
          );

          if (puddleWetnessRef.current > 0.08 && gSettings.particles) {
            const wetLevel = puddleWetnessRef.current;
            const wheelCooldowns = wheelSplashCooldownsRef.current;
            for (let wi = 0; wi < wheelCooldowns.length; wi++) {
              if (wheelCooldowns[wi] > 0) wheelCooldowns[wi] = Math.max(0, wheelCooldowns[wi] - simDt);
            }
            if (footSplashCooldownRef.current > 0) {
              footSplashCooldownRef.current = Math.max(0, footSplashCooldownRef.current - simDt);
            }
            if (puddleAudioCooldownRef.current > 0) {
              puddleAudioCooldownRef.current = Math.max(0, puddleAudioCooldownRef.current - simDt);
            }

            const pActiveVeh = findVehicleById(vehicles, player.vehicleId);
            if (pActiveVeh && !pActiveVeh.inWater) {
              const vx = lngToX(pActiveVeh.lng);
              const vz = latToZ(pActiveVeh.lat);
              const vehAirborneH =
                pActiveVeh.bodyY !== undefined ? pActiveVeh.bodyY - surfaceHeightAtXZ(vx, vz) : 0;
              const vSpeed = Math.hypot(pActiveVeh.speed, pActiveVeh.lateralSpeed);
              if (vehAirborneH < 0.22 && vSpeed > 1.35) {
                const cosH = Math.cos(pActiveVeh.heading);
                const sinH = Math.sin(pActiveVeh.heading);
                const chassis = getVehicleChassisSpec(pActiveVeh.kind);
                const isMoto = pActiveVeh.kind === 'moto';
                let playedSoundThisTick = false;

                for (let wi = 0; wi < chassis.wheels.length; wi++) {
                  if (wheelCooldowns[wi] > 0) continue;
                  const wm = chassis.wheels[wi];
                  const wx = vx + cosH * wm.z - sinH * wm.x;
                  const wz = vz + sinH * wm.z + cosH * wm.x;
                  const puddleHit = puddleField3d.queryAtXZ(wx, wz, wetLevel);
                  if (!puddleHit.inPuddle) continue;

                  const splash = computePuddleSplashParams(
                    vSpeed,
                    true,
                    puddleHit.puddleFill01,
                    puddleHit.surfaceGroup,
                    isMoto,
                    puddleHit.puddleRadiusM
                  );
                  if (!splash.active) continue;

                  wheelCooldowns[wi] = splash.cooldownSec;
                  if (!playedSoundThisTick && puddleAudioCooldownRef.current <= 0) {
                    audioRef.current.playWaterSplash(splash.audioIntensity);
                    puddleAudioCooldownRef.current = 0.16;
                    playedSoundThisTick = true;
                  }

                  const fwdSign = pActiveVeh.speed >= 0 ? -1 : 1;
                  const sideSign = wm.x === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(wm.x);
                  for (let k = 0; k < splash.count; k++) {
                    const spreadOut = splash.outVelocity * (0.45 + Math.random() * 0.75);
                    const spreadBack = Math.min(8.5, vSpeed * 0.24) * fwdSign;
                    const jitterAng = (Math.random() - 0.5) * 1.1;
                    const outX = (-sinH * sideSign) * spreadOut + cosH * (spreadBack + Math.sin(jitterAng) * 1.2);
                    const outZ = (cosH * sideSign) * spreadOut + sinH * (spreadBack + Math.cos(jitterAng) * 1.2);
                    particles3d.spawnAtXYZ(
                      wx + (Math.random() - 0.5) * 0.28,
                      puddleHit.puddleY + 0.06,
                      wz + (Math.random() - 0.5) * 0.28,
                      outX,
                      splash.upVelocity * (0.55 + Math.random() * 0.65),
                      outZ,
                      splash.lifeSec * (0.8 + Math.random() * 0.35),
                      splash.particleSize * (0.8 + Math.random() * 0.4),
                      k % 2 === 0 ? splash.primaryColorHex : splash.secondaryColorHex,
                      'spark'
                    );
                  }
                }
              }
            } else if (
              !pActiveVeh &&
              !player.swimming &&
              !player.inWater &&
              (player.verticalY ?? 0) < 0.12 &&
              player.speed > 1.05 &&
              footSplashCooldownRef.current <= 0
            ) {
              const puddleHit = puddleField3d.queryAtXZ(pNowXForPuddles, pNowZForPuddles, wetLevel);
              if (puddleHit.inPuddle) {
                const splash = computePuddleSplashParams(
                  player.speed,
                  false,
                  puddleHit.puddleFill01,
                  puddleHit.surfaceGroup,
                  false,
                  puddleHit.puddleRadiusM
                );
                if (splash.active) {
                  footSplashCooldownRef.current = splash.cooldownSec;
                  if (puddleAudioCooldownRef.current <= 0) {
                    audioRef.current.playWaterSplash(splash.audioIntensity);
                    puddleAudioCooldownRef.current = 0.16;
                  }
                  for (let k = 0; k < splash.count; k++) {
                    const ang = Math.random() * Math.PI * 2;
                    const spd = splash.outVelocity * (0.4 + Math.random() * 0.7);
                    particles3d.spawnAtXYZ(
                      pNowXForPuddles + (Math.random() - 0.5) * 0.25,
                      puddleHit.puddleY + 0.05,
                      pNowZForPuddles + (Math.random() - 0.5) * 0.25,
                      Math.cos(ang) * spd,
                      splash.upVelocity * (0.65 + Math.random() * 0.5),
                      Math.sin(ang) * spd,
                      splash.lifeSec,
                      splash.particleSize * (0.82 + Math.random() * 0.36),
                      k % 2 === 0 ? splash.primaryColorHex : splash.secondaryColorHex,
                      'spark'
                    );
                  }
                }
              }
            }

            // Nearby traffic puddle splashes
            const npcCooldowns = npcSplashCooldownsRef.current;
            for (let vi = 0; vi < vehicles.length; vi++) {
              const nv = vehicles[vi];
              if (nv.id === player.vehicleId || nv.hp <= 0 || nv.inWater) continue;
              const nvSpeed = Math.abs(nv.speed);
              if (nvSpeed < 2.4) continue;
              const nvx = lngToX(nv.lng);
              const nvz = latToZ(nv.lat);
              const dSq =
                (nvx - pNowXForPuddles) * (nvx - pNowXForPuddles) +
                (nvz - pNowZForPuddles) * (nvz - pNowZForPuddles);
              if (dSq > 55 * 55) continue;
              const nextAllowedAt = npcCooldowns.get(nv.id) ?? 0;
              if (simTimeSec < nextAllowedAt) continue;

              const cosN = Math.cos(nv.heading);
              const sinN = Math.sin(nv.heading);
              const rearX = nvx - cosN * (nv.lengthM * 0.34);
              const rearZ = nvz - sinN * (nv.lengthM * 0.34);
              const puddleHit = puddleField3d.queryAtXZ(rearX, rearZ, wetLevel);
              if (!puddleHit.inPuddle) continue;

              const splash = computePuddleSplashParams(
                nvSpeed,
                true,
                puddleHit.puddleFill01,
                puddleHit.surfaceGroup,
                nv.kind === 'moto',
                puddleHit.puddleRadiusM
              );
              if (!splash.active) continue;
              npcCooldowns.set(nv.id, simTimeSec + Math.max(0.14, splash.cooldownSec * 1.4));
              const burstCount = Math.min(4, splash.count);
              for (let k = 0; k < burstCount; k++) {
                const side = k % 2 === 0 ? -1 : 1;
                const spreadOut = splash.outVelocity * (0.4 + Math.random() * 0.6);
                particles3d.spawnAtXYZ(
                  rearX - sinN * side * (nv.widthM * 0.35),
                  puddleHit.puddleY + 0.06,
                  rearZ + cosN * side * (nv.widthM * 0.35),
                  -sinN * side * spreadOut - cosN * 1.2,
                  splash.upVelocity * (0.55 + Math.random() * 0.45),
                  cosN * side * spreadOut - sinN * 1.2,
                  splash.lifeSec,
                  splash.particleSize * 0.9,
                  k % 2 === 0 ? splash.primaryColorHex : splash.secondaryColorHex,
                  'spark'
                );
              }
            }
            if (npcCooldowns.size > 160) {
              npcCooldowns.clear();
            }
          }

          particles3d.stepAndSync(simDt);
          bulletDecals3d.stepAndSync(simDt, vehicles);

          // Dynamic Caldasrotten NPC & traffic bubble streaming centered around player position & density settings
          const streamTracker = lastStreamRef.current;
          streamTracker.timer += simDt;
          const pNowX = lngToX(player.lng);
          const pNowZ = latToZ(player.lat);
          const movedFar =
            Math.hypot(pNowX - streamTracker.x, pNowZ - streamTracker.z) > 22;
          const densityKey = `${budgets.npcVehicleTarget}|${budgets.pedTarget}|${budgets.vehicleDespawnDistM}`;
          if (
            streamTracker.timer >= 0.65 ||
            movedFar ||
            streamTracker.densityKey !== densityKey
          ) {
            streamTracker.timer = 0;
            streamTracker.x = pNowX;
            streamTracker.z = pNowZ;
            streamTracker.densityKey = densityKey;
            syncWorldPopulationBubble(
              player,
              vehicles,
              peds,
              {
                targetNpcVehicles: budgets.npcVehicleTarget,
                targetPeds: budgets.pedTarget,
                vehicleDespawnDistM: budgets.vehicleDespawnDistM,
                vehicleSpawnMinM: budgets.vehicleSpawnMinM,
                vehicleSpawnMaxM: budgets.vehicleSpawnMaxM,
                pedDespawnDistM: budgets.pedDespawnDistM,
                pedSpawnMinM: budgets.pedSpawnMinM,
                pedSpawnMaxM: budgets.pedSpawnMaxM,
              },
              streamIdCounterRef.current
            );
          }

          if (phaseRef.current === 'playing' && !modalPaused) {
            const sirenSpatial = computeSirenSpatialMix(
              vehicles,
              pNowX,
              pNowZ,
              activeCamYaw,
              135
            );
            const skidIntensity = playerVeh
              ? Math.min(
                  1,
                  Math.max(
                    playerVeh.handbraking && Math.abs(playerVeh.speed) > 4 ? 0.85 : 0,
                    playerVeh.braking && !playerVeh.reversing && Math.abs(playerVeh.speed) > 13.5
                      ? Math.min(0.68, ((Math.abs(playerVeh.speed) - 13.5) / 24) * 0.68)
                      : 0,
                    Math.max(0, Math.abs(playerVeh.lateralSpeed) - 2.6) / 6.5
                  )
                )
              : 0;
            audioRef.current.updateDrivingLoops(
              Boolean(playerVeh && !playerVeh.waterDamaged),
              playerVeh ? playerVeh.speed : 0,
              sirenSpatial,
              simDt,
              playerVeh?.rpmNorm ?? 0.2,
              skidIntensity,
              playerVeh?.kind === 'moto'
            );
          } else {
            audioRef.current.silenceLoops();
          }
        } else {
          audioRef.current.silenceLoops();
        }

        const activeVeh = findVehicleById(vehicles, player.vehicleId);
        const focusLat = activeVeh ? activeVeh.lat : player.lat;
        const focusLng = activeVeh ? activeVeh.lng : player.lng;
        const pxz = latLngToMetersXZ(focusLat, focusLng);
        const pgy = groundHeightAtXZ(pxz.x, pxz.z);
        const noclipActiveNow = noclipRef.current;
        const targetWorldY = noclipActiveNow
          ? activeVeh
            ? activeVeh.bodyY ?? pgy
            : pgy + (player.verticalY ?? 0)
          : pgy + (activeVeh ? 0 : (player.verticalY ?? 0) * 0.45);
        _targetWorld.set(pxz.x, targetWorldY, pxz.z);

        let terrainSlopePitch = 0;
        if (activeVeh && !noclipActiveNow) {
          getTerrainSlopeXZInPlace(pxz.x, pxz.z, activeVeh.heading, _slopeScratch);
          terrainSlopePitch = _slopeScratch.pitch;
        }

        const camOut = stepChaseCamera(chaseCamStateRef.current, {
          targetX: _targetWorld.x,
          targetY: _targetWorld.y,
          targetZ: _targetWorld.z,
          heading: activeVeh ? activeVeh.heading : player.heading,
          speed: activeVeh ? Math.abs(activeVeh.speed) : player.speed,
          signedSpeed: activeVeh ? activeVeh.speed : player.speed,
          lateralSpeed: activeVeh ? activeVeh.lateralSpeed : 0,
          longAccel: activeVeh ? (activeVeh.longAccel ?? 0) : 0,
          handbraking: Boolean(activeVeh?.handbraking),
          surface: activeVeh ? getSurfaceAtXZ(pxz.x, pxz.z) : undefined,
          inVehicle: Boolean(activeVeh),
          isMoto: activeVeh?.kind === 'moto',
          preset: cameraPresetRef.current,
          userOrbitOffset: userOrbitOffsetRef.current,
          cameraPitch: cameraPitchRef.current,
          zoomOffset: cameraZoomOffsetRef.current,
          lookBehind: lookBehindRef.current || isGamepadInputHeld(gp, gpB.lookBehind),
          orbitIdleTime: orbitIdleTimeRef.current,
          slopePitch: terrainSlopePitch,
          draggingLook: draggingLookRef.current.active || gpUsingLook,
          trauma: traumaRef.current,
          explosionFeedback: explosionCamRef.current,
          timeSec,
          dt,
          groundHeightFn: noclipActiveNow ? () => -100 : groundHeightAtXZ,
          disableWallCollision: noclipActiveNow,
          isAiming: isAimingNow,
          motoLeanRad: activeVeh?.kind === 'moto' ? (activeVeh.rollAngle ?? 0) : 0,
          motoWheelie01: activeVeh?.kind === 'moto' ? (activeVeh.motoWheelie ?? 0) : 0,
          motoTuck01: activeVeh?.kind === 'moto' ? (activeVeh.motoTuck ?? 0) : 0,
        });

        userOrbitOffsetRef.current = camOut.nextUserOrbitOffset;
        camera.position.set(camOut.camX, camOut.camY, camOut.camZ);
        _lookTarget.set(camOut.lookX, camOut.lookY, camOut.lookZ);
        camera.lookAt(_lookTarget);
        if (camOut.rollRad !== 0) {
          camera.rotateZ(camOut.rollRad);
        }

        if (Math.abs(camera.fov - camOut.fov) > 0.03) {
          camera.fov = camOut.fov;
          camera.updateProjectionMatrix();
        }
        camera.updateMatrixWorld();
      }

      const weatherOut = weatherRig.update(
        weather,
        camera.position,
        _targetWorld,
        dt,
        frameSimDt
      );
      const { nightAmount, rainAmount } = weatherOut;
      lastRainAmountRef.current = rainAmount;
      const nextEnvTexture = envCubemaps.getTextureForNightAmount(nightAmount);
      if (scene.environment !== nextEnvTexture) {
        scene.environment = nextEnvTexture;
      }
      scene.environmentIntensity = weatherOut.environmentIntensity;
      renderer.toneMappingExposure = weatherOut.exposure;
      worldProps.setGlobalLightTint(
        weatherOut.unlitTintR,
        weatherOut.unlitTintG,
        weatherOut.unlitTintB
      );
      const headlightsOnNow = wMods.headlightsOn || nightAmount > 0.25;
      const cachedSeated = findVehicleById(vehicles, player.vehicleId);
      syncEntitiesToScene(frameSimDt, simTimeSec, nightAmount, headlightsOnNow, false, dynamicLodScale, cachedSeated);

      _pxzScratch.x = lngToX(player.lng);
      _pxzScratch.z = latToZ(player.lat);
      fireFx3d.update({
        dt: frameSimDt,
        timeSec: simTimeSec,
        vehicles,
        molotovZones: molotovZonesRef.current,
        molotovProjectiles: molotovProjectilesRef.current,
        aimPreview: molotovAimPreviewActiveRef.current ? molotovArcScratchRef.current : null,
        playerX: _pxzScratch.x,
        playerZ: _pxzScratch.z,
      });
      dynamicLightPool3d.stepAndSync({
        enabled: gSettings.dynamicLights,
        dt: frameSimDt,
        timeSec: simTimeSec,
        nightAmount,
        focusX: _targetWorld.x,
        focusY: _targetWorld.y,
        focusZ: _targetWorld.z,
        vehicles,
        peds,
        molotovZones: molotovZonesRef.current,
        molotovProjectiles: molotovProjectilesRef.current,
        heldMolotovFlamePos,
      });

      const nearbyVehicle =
        phase === 'playing' &&
        !player.vehicleId &&
        !hijackSeqRef.current &&
        !exitSeqRef.current &&
        !vehicleApproachRef.current &&
        canPlayerBoardVehicle(player)
          ? findNearestStealableVehicle(player.lat, player.lng, vehicles, 11.5)
          : null;
      const nearbyMission =
        phase === 'playing' ? findNearestAvailableMission(player, missions) : null;
      let activeM: SideMission | null = null;
      for (let i = 0; i < missions.length; i++) {
        if (missions[i].status === 'active') {
          activeM = missions[i];
          break;
        }
      }

      let nearbyRingXZ: { x: number; z: number } | null = null;
      if (nearbyVehicle) {
        _nearbyRingScratch.x = lngToX(nearbyVehicle.lng);
        _nearbyRingScratch.z = latToZ(nearbyVehicle.lat);
        nearbyRingXZ = _nearbyRingScratch;
      } else if (nearbyMission) {
        _nearbyRingScratch.x = lngToX(nearbyMission.pickupLng);
        _nearbyRingScratch.z = latToZ(nearbyMission.pickupLat);
        nearbyRingXZ = _nearbyRingScratch;
      }

      const cwpActive = customWaypointRef.current;
      const activeRoute: LatLng[] = activeM
        ? activeM.routePath
        : cwpActive
        ? cwpActive.routePath
        : EMPTY_ROUTE;
      let beaconTarget: LatLng | null = null;
      if (activeM) {
        _beaconTargetScratch.lat = activeM.stage === 'to_pickup' ? activeM.pickupLat : activeM.targetLat;
        _beaconTargetScratch.lng = activeM.stage === 'to_pickup' ? activeM.pickupLng : activeM.targetLng;
        beaconTarget = _beaconTargetScratch;
      } else if (cwpActive) {
        _beaconTargetScratch.lat = cwpActive.lat;
        _beaconTargetScratch.lng = cwpActive.lng;
        beaconTarget = _beaconTargetScratch;
      }
      const beaconColor = activeM ? '#10b981' : '#38bdf8';

      worldProps.syncTrafficSignalPoles(trafficSignalPolesRef.current);
      worldProps.updateDynamicMarkers(
        simTimeSec,
        activeRoute,
        beaconTarget,
        beaconColor,
        nearbyRingXZ,
        nightAmount,
        _pxzScratch,
        rainAmount,
        budgets.maxStreetLights
      );

      const shadowsActiveNow = !isSoftwareGl && budgets.shadowMapSize > 0;
      if (shadowsActiveNow && (phase !== 'paused' || settingsChangedThisFrame)) {
        // Re-sync shadow light & update shadow map EVERY active frame AFTER entity positions settle -> zero 1-frame shadow lag!
        weatherRig.syncShadowLight(_targetWorld);
        renderer.shadowMap.needsUpdate = true;
      }
      const chunkStats = worldProps.updateWorldStreaming(
        camera,
        budgets,
        shadowsActiveNow,
        dynamicLodScale
      );

      renderer.render(scene, camera);

      telemetrySyncAcc += dt;
      if (telemetrySyncAcc >= 0.4) {
        telemetrySyncAcc = 0;
        const currentTelemetry: PerformanceTelemetry = {
          fps: fpsEma,
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          visibleChunks: chunkStats.visibleChunks,
          totalChunks: chunkStats.totalChunks,
          activeVehicles: vehicles.length,
          activePeds: peds.length,
          renderWidth: Math.round(vpW * renderer.getPixelRatio()),
          renderHeight: Math.round(vpH * renderer.getPixelRatio()),
        };
        perfTelemetryRef.current = currentTelemetry;
        if (settingsModalOpenRef.current || gSettings.showFpsCounter) {
          setPerfTelemetry(currentTelemetry);
        }
      }

      const showBubbles =
        phase === 'playing' &&
        !mapModalOpenRef.current &&
        !settingsModalOpenRef.current &&
        !devMenuOpenRef.current;
      if (showBubbles) {
        camera.getWorldDirection(_camFwd);
        _bubbleVpW = vpW;
        _bubbleVpH = vpH;
        const talkingCount = selectVisibleSpeechBubbles(peds, _talkingPool, _talkingOutSlots, {
          playerInVehicle: player.vehicleId !== null,
          playerX: _pxzScratch.x,
          playerZ: _pxzScratch.z,
          camPosX: camera.position.x,
          camPosY: camera.position.y,
          camPosZ: camera.position.z,
          camFwdX: _camFwd.x,
          camFwdY: _camFwd.y,
          camFwdZ: _camFwd.z,
          vpW,
          vpH,
          dt: frameSimDt,
          aimingWeapon: isAimingNow,
          aimedPedId: player.vehicleId === null ? aimedPedIdNow : null,
          projectToScreen: projectBubbleToScreen,
          checkLineOfSight: true,
          maxTotalSlots: 3,
          maxNonStaredCalm: 2,
          maxNonStaredTotal: 3,
        });

        for (let b = 0; b < 4; b++) {
          const el = speechBubbleRefs.current[b];
          const textEl = speechTextRefs.current[b];
          const roleEl = speechRoleRefs.current[b];
          if (!el || !textEl || !roleEl) continue;
          const item = b < talkingCount ? _talkingOutSlots[b] : null;
          if (!item || !item.ped || !item.ped.dialogueText) {
            if (el.style.display !== 'none') el.style.display = 'none';
          } else {
            if (el.style.display !== 'block') el.style.display = 'block';
            el.style.transform = `translate3d(${Math.round(item.x)}px, ${Math.round(item.y)}px, 0) translate(-50%, -100%)`;
            el.style.opacity =
              item.staredAt
                ? '1'
                : item.dist > 20
                ? String(Math.max(0.25, 1 - (item.dist - 20) / 8))
                : '1';
            if (textEl.textContent !== item.ped.dialogueText) {
              textEl.textContent = item.ped.dialogueText;
            }
            const roleLabel =
              item.ped.role === 'police'
                ? 'Policía'
                : item.ped.role === 'vendor'
                ? 'Vendedor'
                : 'Caldeño';
            if (roleEl.textContent !== roleLabel) {
              roleEl.textContent = roleLabel;
            }
          }
        }
      } else {
        for (let b = 0; b < 4; b++) {
          const el = speechBubbleRefs.current[b];
          if (el && el.style.display !== 'none') el.style.display = 'none';
        }
      }

      // Keep CaldasrottenMinimap live ref pointed at current mutable state (zero React renders)
      minimapLiveRef.current.player = player;
      minimapLiveRef.current.vehicles = vehicles;
      minimapLiveRef.current.missions = missions;
      minimapLiveRef.current.customWaypoint = customWaypointRef.current;
      minimapLiveRef.current.cameraYaw = chaseCamStateRef.current.yaw;
      minimapLiveRef.current.timeSec = simTimeSec;

      const nextNearbyVehName = nearbyVehicle ? nearbyVehicle.name : null;
      if (
        isAimingNow !== Boolean(lastCommittedHud.isAiming) ||
        (player.equippedWeapon ?? 'unarmed') !== lastCommittedHud.equippedWeapon ||
        (player.pistolAmmo ?? PISTOL_MAG_SIZE) !== lastCommittedHud.pistolAmmo ||
        (player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) !==
          (lastCommittedHud.molotovAmmo ?? MOLOTOV_INITIAL_AMMO) ||
        (player.grenadeAmmo ?? GRENADE_INITIAL_AMMO) !==
          (lastCommittedHud.grenadeAmmo ?? GRENADE_INITIAL_AMMO) ||
        (reloadTimer > 0) !== Boolean(lastCommittedHud.isReloading) ||
        (hitMarkerTimer > 0) !== Boolean(lastCommittedHud.hitMarkerActive) ||
        nextNearbyVehName !== lastCommittedHud.nearbyVehicleName
      ) {
        hudSyncAcc = 0.2;
      }

      hudSyncAcc += dt;
      if (forceHudSyncRef.current || hudSyncAcc >= 0.13) {
        forceHudSyncRef.current = false;
        hudSyncAcc = 0;
        const playerVeh = cachedSeated;
        const activeDest = activeM
          ? activeM.stage === 'to_pickup'
            ? { lat: activeM.pickupLat, lng: activeM.pickupLng }
            : { lat: activeM.targetLat, lng: activeM.targetLng }
          : null;
        const curAlt = Math.round(elevationMetersAtXZ(_pxzScratch.x, _pxzScratch.z));
        const wp = customWaypointRef.current;

        let availCount = 0;
        for (let i = 0; i < missions.length; i++) {
          if (missions[i].status === 'available') availCount++;
        }

        const nextHud: HudSnapshot = {
          phase: phaseRef.current,
          hp: Math.round(player.hp),
          maxHp: player.maxHp,
          stamina: Math.round(player.stamina),
          cash: Math.round(player.cash),
          wantedLevel: player.wantedLevel,
          wantedState: player.wantedState,
          wantedDispatching: player.wantedLevel > 0 && (player.wantedDispatchLeft ?? 0) > 0,
          wantedEscaping: player.wantedEscaping,
          wantedEvadeProgress: player.wantedEvadeProgress,
          wantedCooldownLeft: player.wantedCooldownLeft,
          bustedProgress: player.bustedProgress,
          speedKmh: playerVeh ? Math.round(Math.abs(playerVeh.speed) * 3.6) : 0,
          inVehicle: Boolean(playerVeh),
          vehicleName: playerVeh ? playerVeh.name : '',
          vehicleHp: playerVeh ? Math.round(playerVeh.hp) : 0,
          vehicleMaxHp: playerVeh ? playerVeh.maxHp : 0,
          vehicleGear: playerVeh ? (playerVeh.gear ?? 1) : 1,
          vehicleRpmNorm: playerVeh ? (playerVeh.rpmNorm ?? 0.2) : 0,
          vehicleBraking: playerVeh ? Boolean(playerVeh.braking) : false,
          vehicleHandbraking: playerVeh ? Boolean(playerVeh.handbraking) : false,
          vehicleDrifting: playerVeh
            ? Math.abs(playerVeh.speed) > 6 && Math.abs(playerVeh.lateralSpeed) > 2.2
            : false,
          vehicleWaterDamaged: Boolean(playerVeh?.waterDamaged),
          vehicleOnFire: Boolean(playerVeh?.onFire),
          vehicleFireTimeLeft: playerVeh?.onFire
            ? Math.max(0, playerVeh.fireTimer ?? VEHICLE_FIRE_DURATION_SEC)
            : 0,
          swimming: Boolean(player.swimming),
          isMoto: playerVeh?.kind === 'moto',
          motoWheelie: playerVeh?.kind === 'moto' && (playerVeh.motoWheelie ?? 0) > 0.22,
          motoStoppie: playerVeh?.kind === 'moto' && (playerVeh.motoStoppie ?? 0) > 0.22,
          motoTuck: playerVeh?.kind === 'moto' && (playerVeh.motoTuck ?? 0) > 0.4,
          gamepadConnected: gamepadStatusRef.current.connected,
          gamepadProfile: gamepadStatusRef.current.profile,
          gamepadLabel: gamepadStatusRef.current.label,
          nearbyVehicleName: nearbyVehicle ? nearbyVehicle.name : null,
          nearbyMissionTitle: nearbyMission ? nearbyMission.title : null,
          activeMission:
            activeM && activeDest
              ? {
                  title: activeM.title,
                  objectiveText:
                    activeM.stage === 'to_pickup'
                      ? `Recoger en ${activeM.pickupName}`
                      : `Ir a ${activeM.targetName}`,
                  timeLeftSec: activeM.timeLeftSec,
                  distanceM: haversineMeters(player, activeDest),
                  rewardCash: activeM.rewardCash,
                }
              : null,
          customWaypoint: wp
            ? {
                label: wp.label,
                distanceM: haversineMeters(player, wp),
              }
            : null,
          availableMissionsCount: availCount,
          completedMissionsCount: completedCountRef.current,
          stolenVehiclesCount: stolenCountRef.current,
          weather: weather.next,
          weatherLabel: WEATHER_LABELS[weather.next],
          sectorName: (() => {
            const dxG = _pxzScratch.x - lastGeoNameX;
            const dzG = _pxzScratch.z - lastGeoNameZ;
            if (Number.isNaN(lastGeoNameX) || dxG * dxG + dzG * dzG > 6.25) {
              lastGeoNameX = _pxzScratch.x;
              lastGeoNameZ = _pxzScratch.z;
              cachedSectorName = getSectorName(player.lat, player.lng);
              cachedRoadName = getRoadNameAtXZ(_pxzScratch.x, _pxzScratch.z);
            }
            return cachedSectorName;
          })(),
          roadName: cachedRoadName,
          altitudeM: curAlt,
          mapType: 'hybrid',
          cameraMode: cameraPresetRef.current,
          muted: audioRef.current.isMuted(),
          placesLoadedCount: placesRef.current.length,
          elapsedSec: elapsedSecRef.current,
          endReason: endReasonRef.current,
          toastText: toastRef.current ? toastRef.current.text : null,
          vehicleBanner: vehicleBannerRef.current ? vehicleBannerRef.current.info : null,
          zoneBanner: zoneBannerRef.current ? zoneBannerRef.current.info : null,
          equippedWeapon: player.equippedWeapon ?? 'unarmed',
          pistolAmmo: player.pistolAmmo ?? PISTOL_MAG_SIZE,
          pistolMagSize: player.pistolMagSize ?? PISTOL_MAG_SIZE,
          molotovAmmo: player.molotovAmmo ?? MOLOTOV_INITIAL_AMMO,
          molotovMaxAmmo: player.molotovMaxAmmo ?? MOLOTOV_MAX_AMMO,
          grenadeAmmo: player.grenadeAmmo ?? GRENADE_INITIAL_AMMO,
          grenadeMaxAmmo: player.grenadeMaxAmmo ?? GRENADE_MAX_AMMO,
          isReloading: reloadTimer > 0,
          isAiming: isAimingNow,
          crosshairSpread: crosshairSpread + (player.speed > 1.2 ? 0.25 : 0),
          hitMarkerActive: hitMarkerTimer > 0,
          hitMarkerKill,
          quickWeaponBadge: quickWeaponBadgeRef.current
            ? {
                weapon: quickWeaponBadgeRef.current.weapon,
                progress01: Math.max(
                  0,
                  Math.min(1, quickWeaponBadgeRef.current.timer / QUICK_WEAPON_BADGE_SEC)
                ),
              }
            : null,
          radio: radioPlayerRef.current.getHudState(),
        };

        if (!hudSnapshotsEqual(lastCommittedHud, nextHud)) {
          lastCommittedHud = nextHud;
          setHud(nextHud);
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      canvasEl.removeEventListener('webglcontextlost', onContextLost);
      canvasEl.removeEventListener('mousedown', onMouseDown);
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      canvasEl.removeEventListener('wheel', onWheel);
      canvasEl.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('resize', onResize);

      for (const rig of vehicleRigs.values()) {
        if (playerRig.root.parent === rig.driverSeatAnchor) {
          scene.add(playerRig.root);
        }
        disposeActiveVehicleRig(rig);
      }
      vehicleRigs.clear();
      vehicleRigPool.dispose();

      for (const rig of pedRigs.values()) {
        disposeActiveCharacterRig(rig);
      }
      pedRigs.clear();
      pedRigPool.dispose();

      scene.remove(
        playerRig.root,
        ejectedNpcRig.root,
        ejectedPoliceRig.root,
        headlightMainBeam,
        headlightWideFill,
        headlightMainTarget,
        headlightFillTarget,
        taillightLeft,
        taillightRight,
        taillightLeftTarget,
        taillightRightTarget,
        sirenLightRed,
        sirenLightBlue
      );
      particles3d.dispose();
      puddleField3d.dispose();
      bulletDecals3d.dispose();
      fireFx3d.dispose();
      dynamicLightPool3d.dispose();
      weatherRig.dispose();
      worldProps.dispose();
      envCubemaps.dispose();
      renderer.dispose();
      if (canvasEl.parentNode === mount) {
        mount.removeChild(canvasEl);
      }
      worldPropsRef.current = null;
      weatherRigRef.current = null;
      particles3dRef.current = null;
      puddleField3dRef.current = null;
      bulletDecals3dRef.current = null;
      fireFx3dRef.current = null;
      dynamicLightPool3dRef.current = null;
    };
  }, [showToast, startMissionWithRoute, syncBodyState]);

  const handleTriggerInteract = useCallback(() => {
    justPressedRef.current.interact = true;
  }, []);

  const handleTriggerMissionKey = useCallback(() => {
    justPressedRef.current.mission = true;
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0b0f14]">
      {/* Dedicated Three.js 3D WebGL Viewport */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Pooled Breath-of-the-Wild style NPC Floating Speech Bubbles */}
      <div className="fixed inset-0 z-10 pointer-events-none overflow-hidden">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            ref={(el) => {
              speechBubbleRefs.current[idx] = el;
            }}
            style={{
              display: 'none',
              position: 'absolute',
              left: 0,
              top: 0,
              willChange: 'transform',
            }}
          >
            <div
              className="relative max-w-[195px] rounded-xl border border-amber-300/45 px-2.5 py-1.5 shadow-xl"
              style={{ backgroundColor: 'rgba(13, 18, 25, 0.92)' }}
            >
              <span
                ref={(el) => {
                  speechRoleRefs.current[idx] = el;
                }}
                className="block text-[9px] font-bold uppercase tracking-wider text-amber-400 leading-none mb-0.5"
              />
              <span
                ref={(el) => {
                  speechTextRefs.current[idx] = el;
                }}
                className="block text-[11px] font-medium text-[#f4f1ea] leading-snug"
              />
              <div
                className="w-2.5 h-2.5 rotate-45 border-r border-b border-amber-300/45 absolute left-1/2 -translate-x-1/2 -bottom-1.5"
                style={{ backgroundColor: 'rgba(13, 18, 25, 0.92)' }}
              />
            </div>
          </div>
        ))}
      </div>

      {hud.phase === 'title' && (
        <TitleOverlay
          onStart={() => startGame(true)}
          onOpenMap={handleOpenMap}
          onOpenSettings={handleOpenSettings}
          gamepadConnected={hud.gamepadConnected}
          gamepadProfile={hud.gamepadProfile}
          gamepadLabel={hud.gamepadLabel}
        />
      )}

      <React.Suspense fallback={null}>
        {hud.phase !== 'title' && (
          <GameHud
            hud={hud}
            missions={missionsUi}
            missionBoardOpen={missionBoardOpen}
            minimapLiveRef={minimapLiveRef}
            showFpsCounter={graphicsSettings.showFpsCounter}
            fpsReadout={perfTelemetry.fps}
            displaySettings={displaySettings}
            pcBindings={pcControls.bindings}
            gpBindings={gamepadControls.bindings}
            onStartMission={startMissionWithRoute}
            onOpenMap={handleOpenMap}
            onClearWaypoint={handleClearWaypoint}
            onTriggerInteract={handleTriggerInteract}
            onTriggerMissionKey={handleTriggerMissionKey}
          />
        )}

        {weaponWheelUi.open && (
          <WeaponWheel
            open={weaponWheelUi.open}
            selectedWeapon={weaponWheelUi.selected}
            topSlotWeapon={weaponWheelUi.topSlotWeapon}
            pointerDx={weaponWheelUi.dx}
            pointerDy={weaponWheelUi.dy}
            pistolAmmo={weaponWheelUi.ammo}
            pistolMagSize={weaponWheelUi.magSize}
            molotovAmmo={weaponWheelUi.molotovAmmo}
            molotovMaxAmmo={weaponWheelUi.molotovMaxAmmo}
            grenadeAmmo={weaponWheelUi.grenadeAmmo}
            grenadeMaxAmmo={weaponWheelUi.grenadeMaxAmmo}
            gamepadConnected={hud.gamepadConnected}
            gamepadProfile={hud.gamepadProfile}
            pcWheelKeyLabel={formatPcBindingLabel(pcControls.bindings.weaponWheel)}
            gpWheelLabel={getGamepadInputLabel(
              gamepadControls.bindings.weaponWheel,
              hud.gamepadProfile ?? 'xbox'
            )}
            onStepTopSlot={switchTopThrowable}
          />
        )}

        {radioWheelUi.open && (
          <RadioWheel
            open={radioWheelUi.open}
            selectedStationId={radioWheelUi.selectedStationId}
            pointerDx={radioWheelUi.dx}
            pointerDy={radioWheelUi.dy}
            stations={radioWheelUi.stations}
            gamepadConnected={hud.gamepadConnected}
            pcRadioKeyLabel={formatPcBindingLabel(pcControls.bindings.radio)}
          />
        )}

        {mapModalOpen && (
          <MapPickerModal
            open={mapModalOpen}
            playerPos={{ lat: playerRef.current.lat, lng: playerRef.current.lng }}
            playerHeading={playerRef.current.heading}
            vehicles={vehiclesRef.current}
            missions={missionsUi}
            places={placesUi}
            activeWaypoint={customWaypointUi}
            wantedLevel={playerRef.current.wantedLevel}
            wantedState={playerRef.current.wantedState}
            crimeArea={
              playerRef.current.wantedLevel > 0 &&
              playerRef.current.crimeLat !== null &&
              playerRef.current.crimeLng !== null &&
              playerRef.current.crimeRadiusM > 0
                ? {
                    lat: playerRef.current.crimeLat,
                    lng: playerRef.current.crimeLng,
                    radiusM: playerRef.current.crimeRadiusM,
                  }
                : null
            }
            gamepadConnected={hud.gamepadConnected}
            gamepadProfile={hud.gamepadProfile}
            onClose={() => setMapModalOpen(false)}
            onSelectDestination={handleSelectCustomDestination}
            onClearDestination={handleClearWaypoint}
            onLaunchMission={(missionId) => {
              if (phaseRef.current === 'title') {
                startGame(true);
              }
              startMissionWithRoute(missionId);
            }}
          />
        )}

        {(hud.phase === 'paused' || hud.phase === 'gameover') && (
          <StatusModal
            hud={hud}
            isFullscreen={isFullscreen}
            onResume={togglePause}
            onOpenMap={handleOpenMap}
            onOpenSettings={handleOpenSettings}
            onToggleFullscreen={handleToggleFullscreen}
            onRestart={() => resetWorld('playing')}
            onReturnTitle={() => resetWorld('title')}
          />
        )}

        {settingsModalOpen && (
          <GraphicsSettingsModal
            open={settingsModalOpen}
            settings={graphicsSettings}
            displaySettings={displaySettings}
            audioSettings={audioSettings}
            pcControls={pcControls}
            gamepadControls={gamepadControls}
            isFullscreen={isFullscreen}
            telemetry={perfTelemetry}
            gamepadConnected={hud.gamepadConnected}
            gamepadProfile={hud.gamepadProfile}
            onChange={handleChangeGraphicsSettings}
            onChangeDisplay={handleChangeDisplaySettings}
            onChangeAudio={handleChangeAudioSettings}
            onChangePcControls={handleChangePcControls}
            onChangeGamepadControls={handleChangeGamepadControls}
            onTestAudio={() => {
              audioRef.current.unlock();
              audioRef.current.playUiClick();
            }}
            onCapturingChange={(capturing) => {
              settingsCapturingRef.current = capturing;
            }}
            onToggleFullscreen={handleToggleFullscreen}
            onResetDefault={handleResetOptionsTab}
            onClose={() => setSettingsModalOpen(false)}
          />
        )}

        {devMenuOpen && (
          <DeveloperMenuModal
            open={devMenuOpen}
            state={devMenuState}
            onClose={() => setDevMenuOpen(false)}
            onSpawnVehicle={handleDevSpawnVehicle}
            onRepairVehicle={handleDevRepairVehicle}
            onClearExtraVehicles={handleDevClearExtraVehicles}
            onSetWeather={handleDevSetWeather}
            onSetSolarHours={handleDevSetSolarHours}
            onToggleHeadlights={handleDevToggleHeadlights}
            onSpawnNpcs={handleDevSpawnNpcs}
            onClearExtraNpcs={handleDevClearExtraNpcs}
            onToggleNoclip={handleDevToggleNoclip}
            onSetNoclipSpeed={handleDevSetNoclipSpeed}
            onToggleGodMode={handleDevToggleGodMode}
            onHealFull={handleDevHealFull}
            onAddCash={handleDevAddCash}
            onGiveAmmo={handleDevGiveAmmo}
            onSetWantedLevel={handleDevSetWantedLevel}
            onTeleport={handleDevTeleport}
          />
        )}
      </React.Suspense>
    </div>
  );
};

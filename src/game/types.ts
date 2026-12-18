import type { GamepadProfile } from './gamepad';
import type { RadioHudState } from './radio';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type WeatherType = 'clear' | 'rain' | 'storm' | 'fog' | 'night';

export type CameraPreset = 'chase' | 'far' | 'hood';

export type VehicleKind = 'taxi' | 'sedan' | 'suv' | 'police' | 'chiva' | 'moto';

export type DrivingSurface =
  | 'asphalt_smooth'
  | 'asphalt_urban'
  | 'asphalt_rough'
  | 'cobblestone'
  | 'grass'
  | 'offroad';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface UrbanBounds {
  north: number;
  south: number;
  west: number;
  east: number;
}

export interface RoadNode {
  id: string;
  lat: number;
  lng: number;
  neighbors: string[];
  roadName: string;
  isMain?: boolean;
}

export interface RoadSegment {
  id: string;
  aId: string;
  bId: string;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  widthM: number;
  roadClass: number; // 0=trunk, 1=primary/secondary, 2=tertiary, 3=residential, 4=service, 5=pedestrian
  isMain: boolean;
  roadName: string;
}

export type BuildingStyle = 'colonial' | 'brick' | 'modern' | 'church' | 'kiosk' | 'industrial' | 'hospital';

export interface BuildingFootprint {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  floors: number;
  rotationY: number;
  style: BuildingStyle;
  wallColor: string;
  roofColor: string;
  accentColor: string;
  name?: string;
  polygon?: ReadonlyArray<readonly [number, number]>;
}

export type StaticCollider =
  | {
      kind: 'box';
      id: string;
      x: number;
      z: number;
      halfW: number;
      halfD: number;
      height?: number;
    }
  | {
      kind: 'circle';
      id: string;
      x: number;
      z: number;
      radius: number;
      height?: number;
    }
  | {
      kind: 'poly';
      id: string;
      x: number;
      z: number;
      radius: number;
      pts: ReadonlyArray<readonly [number, number]>;
      height?: number;
    };

export interface CaldasPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  address: string;
  category: string;
}

export type WantedState = 'none' | 'active' | 'passive';

export type WeaponId = 'unarmed' | 'pistol' | 'molotov' | 'grenade';

export type EuphoriaPhase = 'none' | 'stumble' | 'airborne' | 'tumble' | 'settled' | 'getup';

export interface EuphoriaBodyState {
  phase: EuphoriaPhase;
  /** Elapsed time in current phase (s) */
  phaseTime: number;
  /** Remaining duration before transitioning to getup (when alive) */
  holdTimer: number;
  /** World linear velocity (m/s) */
  vx: number;
  vz: number;
  /** Elevation above surfaceHeightAtXZ (m) & vertical velocity (m/s) */
  vertY: number;
  vertVel: number;
  /** Torso orientation relative to character root (radians): pitch (fwd/back Z-rot), roll (side X-rot), twist (Y-rot) */
  torsoPitch: number;
  torsoRoll: number;
  torsoTwist: number;
  torsoPitchVel: number;
  torsoRollVel: number;
  torsoTwistVel: number;
  /** Independent head/neck spring-damper orientation (whiplash + look-toward-ground reflex) */
  headPitch: number;
  headRoll: number;
  headYaw: number;
  headPitchVel: number;
  headRollVel: number;
  headYawVel: number;
  /** Articulated limb spring-damper angles (radians) */
  armLPitch: number;
  armLRoll: number;
  armRPitch: number;
  armRRoll: number;
  legLPitch: number;
  legLRoll: number;
  legRPitch: number;
  legRRoll: number;
  /** Limb angular velocities for organic spring-damper trailing & bounce splay */
  armLPitchVel: number;
  armRPitchVel: number;
  legLPitchVel: number;
  legRPitchVel: number;
  /** Stumble active-balance metrics */
  stumblePhase: number;
  stumbleInstability: number;
  /** Reflexive bracing strength [0..1] while falling */
  braceAmount: number;
  /** Smooth 0 -> 1 stand-up animation progress */
  getupProgress: number;
  /** Dominant side of impact (-1 left, +1 right) */
  impactSide: -1 | 1;
  /** Whether character fell face-down (+1) or supine (-1) */
  fallForwardSign: -1 | 1;
}

export type RagdollPhase = 'none' | 'ragdoll' | 'getup';

/**
 * True 12-node 3D Position-Based Dynamics / Verlet articulated ragdoll skeleton:
 * 0: pelvis, 1: shoulderL, 2: shoulderR, 3: head,
 * 4: elbowL, 5: handL, 6: elbowR, 7: handR,
 * 8: kneeL, 9: footL, 10: kneeR, 11: footR.
 * Stored in flat Float32Arrays for zero-GC 60fps simulation.
 */
export interface RagdollState {
  phase: RagdollPhase;
  pos: Float32Array;
  prev: Float32Array;
  getupStartPos: Float32Array;
  phaseTime: number;
  holdTimer: number;
  sleepTimer: number;
  sleeping: boolean;
  alive: boolean;
  getupProgress: number;
  getupHeading: number;
  pelvisGroundY: number;
  pelvisHeightAboveGround: number;
  getupStartX?: number;
  getupStartZ?: number;
  getupTargetX?: number;
  getupTargetZ?: number;
  /** Peak collision normal speed (m/s) recorded on the most recent active Verlet step */
  pendingImpactSpeedMps?: number;
  /** Cooldown (s) preventing a single landing bounce from applying multi-frame impact damage */
  impactHurtCooldown?: number;
  /** Previous Verlet integration dt (s) so speed scales accurately across slow-mo transitions */
  prevStepDt?: number;
}

export interface PlayerState {
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  hp: number;
  maxHp: number;
  stamina: number;
  cash: number;
  wantedLevel: number;
  wantedState: WantedState;
  wantedTimer: number;
  wantedEscaping: boolean;
  wantedEvadeProgress: number;
  wantedCooldownLeft: number;
  wantedSightLostTimer: number;
  wantedDispatchLeft: number;
  policeCatchupLeft: number;
  crimeLat: number | null;
  crimeLng: number | null;
  crimeRadiusM: number;
  bustedProgress: number;
  bustedDone?: boolean;
  vehicleId: string | null;
  walkPhase: number;
  hitFlash: number;
  verticalY?: number;
  verticalVel?: number;
  fallTime?: number;
  knockTimer?: number;
  knockVx?: number;
  knockVz?: number;
  knockPitch?: number;
  knockRoll?: number;
  knockSpin?: number;
  euphoria?: EuphoriaBodyState;
  ragdoll?: RagdollState;
  equippedWeapon?: WeaponId;
  pistolAmmo?: number;
  pistolMagSize?: number;
  molotovAmmo?: number;
  molotovMaxAmmo?: number;
  grenadeAmmo?: number;
  grenadeMaxAmmo?: number;
  policeLethalAuthorized?: boolean;
  inWater?: boolean;
  swimming?: boolean;
  swimPhase?: number;
  waterDepth?: number;
  /** Vehicle ID the player just exited/bailed from (suppresses immediate self-door snap during grace) */
  exitGraceVehicleId?: string | null;
  exitGraceTimer?: number;
}

export interface Vehicle {
  id: string;
  kind: VehicleKind;
  name: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  lateralSpeed: number;
  steerAngle: number;
  pitchImpulse: number;
  rollAngle?: number;
  /** Motorcycle lean angular velocity (rad/s) for 2nd-order lean-in spring */
  motoLeanVel?: number;
  /** Motorcycle driving pitch offset (rad): >0 wheelie nose-up, <0 stoppie nose-down */
  motoPitchAngle?: number;
  /** Motorcycle pitch angular velocity (rad/s) */
  motoPitchVel?: number;
  /** Forward aero tuck blend [0..1] for reduced drag & higher top speed */
  motoTuck?: number;
  /** Active wheelie intensity [0..1] */
  motoWheelie?: number;
  /** Active stoppie intensity [0..1] */
  motoStoppie?: number;
  /** Continuous foot-paddle animation phase while reversing slowly on a bike */
  motoReversePaddlePhase?: number;
  suspOffset?: number;
  suspVel?: number;
  yawVel?: number;
  /** Continuous world elevation of wheel-driven chassis reference plane (m) */
  bodyY?: number;
  /** Continuous wheel-driven world pitch angle & velocity (rad, rad/s) */
  bodyPitch?: number;
  pitchVel?: number;
  /** Continuous wheel-driven world roll angle & velocity (rad, rad/s) */
  bodyRoll?: number;
  rollVel?: number;
  /** Internal 3D angular velocity state (rad/s in heading frame) during gimbal-free rollover */
  rollSpinX?: number;
  rollSpinY?: number;
  rollSpinZ?: number;
  rollSyncPitchVel?: number;
  rollSyncRollVel?: number;
  rollSyncYawVel?: number;
  /** Per-wheel vertical droop (0 = grounded, >0 = hanging below chassis in air) */
  wheelDroop?: [number, number, number, number];
  /** Number of tires currently within ground contact span */
  groundedWheelCount?: number;
  /** True on previous physics step if vehicle had zero ground contact while elevated */
  wasAirborne?: boolean;
  /** Cooldown (s) preventing one touchdown bounce from firing duplicate ground-slam FX */
  lastLandingCooldown?: number;
  /** Pending ground touchdown impact intensity [0..1] consumed by audio/particles/camera */
  pendingLandImpact?: number;
  pendingLandX?: number;
  pendingLandY?: number;
  pendingLandZ?: number;
  /** Transient tire traction loss timer after a heavy collision (s) */
  tractionLossTimer?: number;
  /** Kinetic chassis shudder amplitude after impact (decays smoothly, replaces white flash) */
  impactShudder?: number;
  verticalY?: number;
  verticalVel?: number;
  impactStunTimer?: number;
  fallen?: boolean;
  fallAngle?: number;
  fallSide?: -1 | 1;
  fallAngularVel?: number;
  /** True when an unmanned moving vehicle coasts naturally on momentum instead of applying parked brakes */
  coastingDriverless?: boolean;
  /** True when a motorcycle lost its active rider and undergoes physical balance-loss topple */
  motoUnbalanced?: boolean;
  /** True when an enclosed vehicle's NPC driver died in the seat (kept slumped until pulled out) */
  driverDead?: boolean;
  braking?: boolean;
  reversing?: boolean;
  handbraking?: boolean;
  /** Accumulated braking heat [0..1] from high-speed stops so hard stops carry realistic fade */
  brakeHeat?: number;
  /** Smoothly decaying rear-axle slip blend [0..1] after handbrake release for fluid drift exit */
  driftSlideBlend?: number;
  /** Continuous duration (s) the handbrake has been held during the current engagement */
  handbrakeHoldTime?: number;
  /** Smoothed longitudinal acceleration (m/s^2) for weight transfer and camera lag */
  longAccel?: number;
  /** Whether vehicle tires/hull are submerged in Río Medellín */
  inWater?: boolean;
  /** Cumulative seconds spent with engine submerged in river water */
  waterSubmergeTime?: number;
  /** True once river water has flooded/disabled the engine */
  waterDamaged?: boolean;
  gear?: number;
  rpmNorm?: number;
  maxSpeed: number;
  accel: number;
  turnRate: number;
  lengthM: number;
  widthM: number;
  mass: number;
  hp: number;
  maxHp: number;
  onFire?: boolean;
  fireTimer?: number;
  exploded?: boolean;
  frontDamage: number;
  rearDamage: number;
  sideDamage: number;
  /** Accumulated left-side (-Z, driver door) impact severity [0..1] */
  leftSideDamage?: number;
  /** Accumulated right-side (+Z, passenger door) impact severity [0..1] */
  rightSideDamage?: number;
  /** Predefined GTA 3D-era damaged panel flags triggered only by strong impacts */
  hoodDamaged?: boolean;
  trunkDamaged?: boolean;
  leftDoorDamaged?: boolean;
  rightDoorDamaged?: boolean;
  /** Hinged hood angle (rad, 0 = latched, ~1.06 = open against windshield) & angular velocity */
  hoodAngle?: number;
  hoodVel?: number;
  /** Hinged trunk/tailgate angle (rad, 0 = latched, ~1.00 = open) & angular velocity */
  trunkAngle?: number;
  trunkVel?: number;
  smokeTimer: number;
  color: string;
  accentColor: string;
  occupiedBy: 'none' | 'npc' | 'player';
  driverHp?: number;
  sirenOn: boolean;
  hitFlash: number;
  doorOpenAngle?: number;
  brokenWindows?: {
    front?: boolean;
    rear?: boolean;
    left?: boolean;
    right?: boolean;
  };
  aiTargetNodeId: string;
  aiPrevNodeId: string;
  aiWaitTimer: number;
  aiPursuitRole?: 'direct' | 'intercept_ahead' | 'flank_left' | 'flank_right' | 'rear_left' | 'rear_right';
  aiPursuitRouteIds?: string[];
  aiPursuitRouteTimer?: number;
  aiStuckTimer?: number;
  aiReverseTimer?: number;
  aiPoliceBoostTimer?: number;
  aiPoliceDisembarked?: boolean;
}

export interface Pedestrian {
  id: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  /** Baseline normal walking speed (m/s) preserved across knockdowns, ragdolls, stumbles, and fleeing */
  walkSpeed?: number;
  shirtColor: string;
  hairColor: string;
  role: 'citizen' | 'vendor' | 'police';
  state: 'walk' | 'flee' | 'ko' | 'combat';
  koTimer: number;
  walkPhase: number;
  hitFlash: number;
  targetNodeId: string;
  prevNodeId?: string;
  sidewalkSide?: 1 | -1;
  isCrossing?: boolean;
  crossingCooldown?: number;
  waitAtSignal?: boolean;
  hp?: number;
  maxHp?: number;
  panicTimer?: number;
  panicOriginX?: number;
  panicOriginZ?: number;
  equippedWeapon?: WeaponId;
  fireCooldown?: number;
  recoilTimer?: number;
  muzzleFlashTimer?: number;
  sourceVehicleId?: string;
  combatAggroTimer?: number;
  combatReactionTimer?: number;
  combatApproachSeen?: boolean;
  combatMoveSpeed?: number;
  verticalY?: number;
  verticalVel?: number;
  knockVx?: number;
  knockVz?: number;
  knockPitch?: number;
  knockRoll?: number;
  knockSpin?: number;
  euphoria?: EuphoriaBodyState;
  ragdoll?: RagdollState;
  dialogueText: string | null;
  calmQuote?: string | null;
  dialogueKind?: 'calm' | 'danger' | 'police';
  dialogueTimer: number;
  dialogueCooldown?: number;
  gazeDwellSec?: number;
  aimPanicCooldown?: number;
  crossTimer?: number;
  waitSignalTimer?: number;
  stallCheckX?: number;
  stallCheckZ?: number;
  stallTimer?: number;
  steerPrefSign?: 1 | -1;
  bubbleScreenX?: number;
  bubbleScreenY?: number;
  bubbleSmoothTimer?: number;
}

export function isPedestrianEntity(entity: PlayerState | Pedestrian): entity is Pedestrian {
  return 'role' in entity;
}

export function resolvePedWalkSpeed(ped: Pick<Pedestrian, 'role' | 'walkSpeed'>): number {
  if (ped.walkSpeed !== undefined && Number.isFinite(ped.walkSpeed) && ped.walkSpeed > 0.1) {
    return ped.walkSpeed;
  }
  return ped.role === 'vendor' ? 0.55 : ped.role === 'police' ? 1.85 : 1.65;
}

export interface SideMission {
  id: string;
  title: string;
  pickupName: string;
  targetName: string;
  pickupLat: number;
  pickupLng: number;
  targetLat: number;
  targetLng: number;
  rewardCash: number;
  timeLimitSec: number;
  timeLeftSec: number;
  status: 'available' | 'active' | 'completed';
  stage: 'to_pickup' | 'to_target';
  routePath: LatLng[];
}

export interface CustomWaypoint {
  lat: number;
  lng: number;
  label: string;
  routePath: LatLng[];
}

export interface WeatherState {
  current: WeatherType;
  next: WeatherType;
  blend: number;
  cycleTimer: number;
  lightningFlash: number;
  nextLightningDelay: number;
}

export interface InputSnapshot {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  analogMoveX?: number;
  analogMoveY?: number;
  sprintOrBrake: boolean;
  sprint?: boolean;
  handbrake?: boolean;
  jumpJustPressed?: boolean;
  interactJustPressed: boolean;
  honkJustPressed: boolean;
  missionJustPressed: boolean;
}

export interface VehicleBannerInfo {
  name: string;
  kind: VehicleKind;
  color: string;
  accentColor: string;
  maxSpeedKmh: number;
}

export interface ZoneBannerInfo {
  title: string;
  altitudeM: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  stamina: number;
  cash: number;
  wantedLevel: number;
  wantedState: WantedState;
  wantedDispatching?: boolean;
  wantedEscaping: boolean;
  wantedEvadeProgress: number;
  wantedCooldownLeft: number;
  bustedProgress: number;
  speedKmh: number;
  inVehicle: boolean;
  vehicleName: string;
  vehicleHp: number;
  vehicleMaxHp: number;
  vehicleGear?: number;
  vehicleRpmNorm?: number;
  vehicleBraking?: boolean;
  vehicleHandbraking?: boolean;
  vehicleDrifting?: boolean;
  vehicleWaterDamaged?: boolean;
  vehicleOnFire?: boolean;
  vehicleFireTimeLeft?: number;
  swimming?: boolean;
  isMoto?: boolean;
  motoWheelie?: boolean;
  motoStoppie?: boolean;
  motoTuck?: boolean;
  gamepadConnected?: boolean;
  gamepadProfile?: GamepadProfile;
  gamepadLabel?: string;
  nearbyVehicleName: string | null;
  nearbyMissionTitle: string | null;
  activeMission: {
    title: string;
    objectiveText: string;
    timeLeftSec: number;
    distanceM: number;
    rewardCash: number;
  } | null;
  customWaypoint: {
    label: string;
    distanceM: number;
  } | null;
  availableMissionsCount: number;
  completedMissionsCount: number;
  stolenVehiclesCount: number;
  weather: WeatherType;
  weatherLabel: string;
  sectorName: string;
  roadName: string;
  altitudeM: number;
  mapType: 'hybrid';
  cameraMode: CameraPreset;
  muted: boolean;
  placesLoadedCount: number;
  elapsedSec: number;
  endReason: 'wasted' | 'busted' | null;
  toastText: string | null;
  vehicleBanner: VehicleBannerInfo | null;
  zoneBanner: ZoneBannerInfo | null;
  equippedWeapon?: WeaponId;
  pistolAmmo?: number;
  pistolMagSize?: number;
  molotovAmmo?: number;
  molotovMaxAmmo?: number;
  grenadeAmmo?: number;
  grenadeMaxAmmo?: number;
  isReloading?: boolean;
  isAiming?: boolean;
  crosshairSpread?: number;
  hitMarkerActive?: boolean;
  hitMarkerKill?: boolean;
  quickWeaponBadge?: {
    weapon: WeaponId;
    progress01: number;
  } | null;
  radio?: RadioHudState | null;
}

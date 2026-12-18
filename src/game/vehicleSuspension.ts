import type { VehicleKind } from './types';

export interface WheelLocalMount {
  /** Longitudinal offset along vehicle forward (+X) axis in meters */
  x: number;
  /** Lateral offset along vehicle right (+Z) axis in meters */
  z: number;
  /** True if wheel steers with front steering angle */
  steers: boolean;
  /** Tire radius in meters */
  radius: number;
}

export interface VehicleChassisSpec {
  kind: VehicleKind;
  lengthM: number;
  widthM: number;
  wheelRadius: number;
  wheelWidth: number;
  /** Rest height of chassis floor/body bottom above ground */
  rideHeight: number;
  /** Maximum downward travel of body before hitting bump stops */
  maxCompression: number;
  /** Maximum upward extension of body */
  maxRebound: number;
  /** Minimum clearance from wheel bottom to chassis floor reference */
  minClearance: number;
  /** Local front headlight center (longitudinal +X, height Y, lateral +/-Z) */
  headlightX: number;
  headlightY: number;
  headlightZ: number;
  /** Number of front headlight emitters (2 for 4-wheelers, 1 centered on fork for moto) */
  headlightCount: 1 | 2;
  /** Local rear taillight mount (longitudinal -X, height Y, half-track Z; 0 for moto) */
  taillightX: number;
  taillightY: number;
  taillightZ: number;
  /** Number of rear taillight emitters (2 for 4-wheel vehicles, 1 centered for motorcycles) */
  taillightCount: 1 | 2;
  /** Independent wheel hub mount points */
  wheels: ReadonlyArray<WheelLocalMount>;
}

const CHASSIS_SPECS: Record<VehicleKind, VehicleChassisSpec> = {
  taxi: {
    kind: 'taxi',
    lengthM: 4.5,
    widthM: 1.9,
    wheelRadius: 0.36,
    wheelWidth: 0.24,
    rideHeight: 0.34,
    maxCompression: 0.14,
    maxRebound: 0.14,
    minClearance: 0.18,
    headlightX: 2.26,
    headlightY: 0.64,
    headlightZ: 0.63,
    headlightCount: 2,
    taillightX: -2.26,
    taillightY: 0.66,
    taillightZ: 0.64,
    taillightCount: 2,
    wheels: [
      { x: 1.38, z: -0.92, steers: true, radius: 0.36 },
      { x: 1.38, z: 0.92, steers: true, radius: 0.36 },
      { x: -1.35, z: -0.92, steers: false, radius: 0.36 },
      { x: -1.35, z: 0.92, steers: false, radius: 0.36 },
    ],
  },
  sedan: {
    kind: 'sedan',
    lengthM: 4.5,
    widthM: 1.9,
    wheelRadius: 0.36,
    wheelWidth: 0.24,
    rideHeight: 0.34,
    maxCompression: 0.14,
    maxRebound: 0.14,
    minClearance: 0.18,
    headlightX: 2.26,
    headlightY: 0.64,
    headlightZ: 0.63,
    headlightCount: 2,
    taillightX: -2.26,
    taillightY: 0.66,
    taillightZ: 0.64,
    taillightCount: 2,
    wheels: [
      { x: 1.38, z: -0.92, steers: true, radius: 0.36 },
      { x: 1.38, z: 0.92, steers: true, radius: 0.36 },
      { x: -1.35, z: -0.92, steers: false, radius: 0.36 },
      { x: -1.35, z: 0.92, steers: false, radius: 0.36 },
    ],
  },
  police: {
    kind: 'police',
    lengthM: 4.7,
    widthM: 1.98,
    wheelRadius: 0.38,
    wheelWidth: 0.26,
    rideHeight: 0.36,
    maxCompression: 0.14,
    maxRebound: 0.14,
    minClearance: 0.2,
    headlightX: 2.36,
    headlightY: 0.65,
    headlightZ: 0.65,
    headlightCount: 2,
    taillightX: -2.36,
    taillightY: 0.68,
    taillightZ: 0.67,
    taillightCount: 2,
    wheels: [
      { x: 1.44, z: -0.96, steers: true, radius: 0.38 },
      { x: 1.44, z: 0.96, steers: true, radius: 0.38 },
      { x: -1.42, z: -0.96, steers: false, radius: 0.38 },
      { x: -1.42, z: 0.96, steers: false, radius: 0.38 },
    ],
  },
  suv: {
    kind: 'suv',
    lengthM: 4.8,
    widthM: 2.08,
    wheelRadius: 0.44,
    wheelWidth: 0.28,
    rideHeight: 0.44,
    maxCompression: 0.16,
    maxRebound: 0.16,
    minClearance: 0.24,
    headlightX: 2.41,
    headlightY: 0.78,
    headlightZ: 0.69,
    headlightCount: 2,
    taillightX: -2.41,
    taillightY: 0.82,
    taillightZ: 0.72,
    taillightCount: 2,
    wheels: [
      { x: 1.46, z: -1.0, steers: true, radius: 0.44 },
      { x: 1.46, z: 1.0, steers: true, radius: 0.44 },
      { x: -1.42, z: -1.0, steers: false, radius: 0.44 },
      { x: -1.42, z: 1.0, steers: false, radius: 0.44 },
    ],
  },
  chiva: {
    kind: 'chiva',
    lengthM: 6.8,
    widthM: 2.4,
    wheelRadius: 0.5,
    wheelWidth: 0.32,
    rideHeight: 0.52,
    maxCompression: 0.16,
    maxRebound: 0.16,
    minClearance: 0.28,
    headlightX: 3.41,
    headlightY: 0.86,
    headlightZ: 0.79,
    headlightCount: 2,
    taillightX: -3.41,
    taillightY: 0.94,
    taillightZ: 0.86,
    taillightCount: 2,
    wheels: [
      { x: 2.05, z: -1.16, steers: true, radius: 0.5 },
      { x: 2.05, z: 1.16, steers: true, radius: 0.5 },
      { x: -2.0, z: -1.16, steers: false, radius: 0.5 },
      { x: -2.0, z: 1.16, steers: false, radius: 0.5 },
    ],
  },
  moto: {
    kind: 'moto',
    lengthM: 2.15,
    widthM: 0.8,
    wheelRadius: 0.34,
    wheelWidth: 0.14,
    rideHeight: 0.34,
    maxCompression: 0.1,
    maxRebound: 0.1,
    minClearance: 0.2,
    headlightX: 0.86,
    headlightY: 0.84,
    headlightZ: 0,
    headlightCount: 1,
    taillightX: -0.96,
    taillightY: 0.72,
    taillightZ: 0,
    taillightCount: 1,
    wheels: [
      { x: 0.74, z: 0, steers: true, radius: 0.34 },
      { x: -0.74, z: 0, steers: false, radius: 0.34 },
    ],
  },
};

export function getVehicleChassisSpec(kind: VehicleKind): VehicleChassisSpec {
  return CHASSIS_SPECS[kind] ?? CHASSIS_SPECS.sedan;
}

export interface VehicleHullBounds {
  /** Half-length along local +X */
  halfL: number;
  /** Half-width along local +Z */
  halfW: number;
  /** Total roof/top height above road ground (m) */
  hullH: number;
  /** Center of mass height above road ground when upright (m) */
  cgY: number;
  /** Lateral roll threshold beyond which car enters full 3D rollover physics (rad) */
  rollTipRad: number;
  /** Longitudinal pitch threshold beyond which car enters full 3D tumble physics (rad) */
  pitchTipRad: number;
}

const HULL_BOUNDS: Record<VehicleKind, VehicleHullBounds> = {
  taxi: { halfL: 2.22, halfW: 0.94, hullH: 1.46, cgY: 0.62, rollTipRad: 0.56, pitchTipRad: 0.58 },
  sedan: { halfL: 2.22, halfW: 0.94, hullH: 1.44, cgY: 0.61, rollTipRad: 0.56, pitchTipRad: 0.58 },
  police: { halfL: 2.32, halfW: 0.98, hullH: 1.52, cgY: 0.64, rollTipRad: 0.56, pitchTipRad: 0.58 },
  suv: { halfL: 2.36, halfW: 1.03, hullH: 1.76, cgY: 0.77, rollTipRad: 0.50, pitchTipRad: 0.55 },
  chiva: { halfL: 3.35, halfW: 1.18, hullH: 2.85, cgY: 1.24, rollTipRad: 0.44, pitchTipRad: 0.52 },
  moto: { halfL: 1.05, halfW: 0.38, hullH: 1.12, cgY: 0.50, rollTipRad: 0.54, pitchTipRad: 0.58 },
};

export function getVehicleHullBounds(kind: VehicleKind): VehicleHullBounds {
  return HULL_BOUNDS[kind] ?? HULL_BOUNDS.sedan;
}

export interface WheelWorldPose {
  /** World X of wheel hub center */
  worldX: number;
  /** World Y of wheel hub center (strictly groundY + radius, never sinking) */
  worldY: number;
  /** World Z of wheel hub center */
  worldZ: number;
  /** Local X relative to vehicle root */
  localX: number;
  /** Local Y relative to vehicle root (groundY - rootBaseY + radius) */
  localY: number;
  /** Local Z relative to vehicle root */
  localZ: number;
  /** Exact surface height sampled directly under this wheel contact patch */
  groundY: number;
  /** Contact patch bottom Y (always === groundY) */
  tireBottomY: number;
  /** Wheel steering yaw in radians (front wheels only) */
  steerYaw: number;
}

export interface IndependentVehiclePose {
  /** Reference root ground elevation (mean of wheel contact patches) */
  baseY: number;
  /** Independent chassis vertical heave offset relative to baseY (clamped safely above tires) */
  chassisY: number;
  /** Total chassis pitch (terrain pitch + spring pitch impulse) in radians */
  chassisPitch: number;
  /** Total chassis roll (terrain roll + suspension lateral roll) in radians */
  chassisRoll: number;
  /** Individual ground-clamped wheel hub poses */
  wheels: WheelWorldPose[];
  /** Active wheel count (2 for moto, 4 for 4-wheelers) */
  wheelCount: number;
}

export function createIndependentVehiclePoseScratch(): IndependentVehiclePose {
  const wheels: WheelWorldPose[] = [];
  for (let i = 0; i < 4; i++) {
    wheels.push({
      worldX: 0,
      worldY: 0,
      worldZ: 0,
      localX: 0,
      localY: 0,
      localZ: 0,
      groundY: 0,
      tireBottomY: 0,
      steerYaw: 0,
    });
  }
  return {
    baseY: 0,
    chassisY: 0,
    chassisPitch: 0,
    chassisRoll: 0,
    wheels,
    wheelCount: 0,
  };
}

/**
 * Zero-GC computation of the 2-part independent vehicle rig pose:
 * 1. Each wheel samples exact `surfaceHeightFn(wx, wz)` and sits strictly flush on the ground
 *    (`tireBottomY === groundY`, `worldY === groundY + radius`). Wheels NEVER inherit chassis pitch/roll/heave.
 * 2. The chassis floats independently on suspension heave (`suspOffset`), longitudinal dive/squat (`pitchImpulse`),
 *    and lateral body roll (`rollAngle`) around the wheel-plane slope, clamped so the body never penetrates the ground.
 */
export function computeIndependentWheelAndChassisPoseInPlace(
  kind: VehicleKind,
  vx: number,
  vz: number,
  heading: number,
  steerAngle: number,
  pitchImpulse: number,
  rollAngle: number,
  suspOffset: number,
  surfaceHeightFn: (x: number, z: number) => number,
  out: IndependentVehiclePose
): IndependentVehiclePose {
  const spec = getVehicleChassisSpec(kind);
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  // Right vector in world XZ: forward = (cosH, sinH), right = (-sinH, cosH)
  const rightX = -sinH;
  const rightZ = cosH;

  const wCount = spec.wheels.length;
  out.wheelCount = wCount;

  let groundSum = 0;
  let frontGroundSum = 0;
  let frontCount = 0;
  let rearGroundSum = 0;
  let rearCount = 0;
  let leftGroundSum = 0;
  let leftCount = 0;
  let rightGroundSum = 0;
  let rightCount = 0;
  let maxWheelGround = -Infinity;

  for (let i = 0; i < wCount; i++) {
    const w = spec.wheels[i];
    const wx = vx + cosH * w.x + rightX * w.z;
    const wz = vz + sinH * w.x + rightZ * w.z;
    const gy = surfaceHeightFn(wx, wz);

    groundSum += gy;
    if (gy > maxWheelGround) maxWheelGround = gy;
    if (w.x > 0) {
      frontGroundSum += gy;
      frontCount++;
    } else {
      rearGroundSum += gy;
      rearCount++;
    }
    if (w.z < -0.05) {
      leftGroundSum += gy;
      leftCount++;
    } else if (w.z > 0.05) {
      rightGroundSum += gy;
      rightCount++;
    }

    const slot = out.wheels[i];
    slot.worldX = wx;
    slot.worldY = gy + w.radius;
    slot.worldZ = wz;
    slot.localX = w.x;
    slot.localY = 0; // populated once baseY is known
    slot.localZ = w.z;
    slot.groundY = gy;
    slot.tireBottomY = gy;
    slot.steerYaw = w.steers ? -steerAngle : 0;
  }

  const baseY = wCount > 0 ? groundSum / wCount : surfaceHeightFn(vx, vz);
  for (let i = 0; i < wCount; i++) {
    const slot = out.wheels[i];
    slot.localY = slot.groundY - baseY + spec.wheels[i].radius;
  }

  // Exact wheel-plane terrain pitch & roll derived from contact patches
  let terrainPitch = 0;
  if (frontCount > 0 && rearCount > 0) {
    const frontAvg = frontGroundSum / frontCount;
    const rearAvg = rearGroundSum / rearCount;
    const wheelbase = Math.max(0.8, spec.wheels[0].x - spec.wheels[wCount - 1].x);
    terrainPitch = Math.atan2(frontAvg - rearAvg, wheelbase);
  }

  let terrainRoll = 0;
  if (leftCount > 0 && rightCount > 0) {
    const leftAvg = leftGroundSum / leftCount;
    const rightAvg = rightGroundSum / rightCount;
    const trackWidth = Math.max(0.6, Math.abs(spec.wheels[0].z) * 2);
    terrainRoll = Math.atan2(leftAvg - rightAvg, trackWidth);
  }

  const clampedSusp = Math.max(-spec.maxCompression, Math.min(spec.maxRebound, suspOffset));
  const chassisPitch =
    kind === 'moto'
      ? Math.max(-0.68, Math.min(0.68, terrainPitch + pitchImpulse))
      : Math.max(-0.28, Math.min(0.28, terrainPitch + pitchImpulse));
  const chassisRoll =
    kind === 'moto'
      ? Math.max(-0.78, Math.min(0.78, terrainRoll + rollAngle))
      : Math.max(-0.24, Math.min(0.24, terrainRoll + rollAngle));

  // Prevent chassis bumpers/sills from penetrating ground under simultaneous dive + roll + bump
  const halfL = spec.lengthM * 0.5;
  const halfW = spec.widthM * 0.5;
  const lowestCornerDrop =
    Math.abs(Math.sin(chassisPitch)) * halfL * 0.72 +
    Math.abs(Math.sin(chassisRoll)) * halfW * 0.72;
  const highWheelDelta = Math.max(0, maxWheelGround - baseY);
  const minSafeChassisY = Math.max(
    -spec.maxCompression,
    highWheelDelta * 0.5 + lowestCornerDrop - (spec.rideHeight - spec.minClearance)
  );
  const chassisY = Math.max(minSafeChassisY, Math.min(spec.maxRebound + 0.08, clampedSusp));

  out.baseY = baseY;
  out.chassisY = chassisY;
  out.chassisPitch = chassisPitch;
  out.chassisRoll = chassisRoll;
  return out;
}

export function computeIndependentWheelAndChassisPose(
  kind: VehicleKind,
  vx: number,
  vz: number,
  heading: number,
  steerAngle: number,
  pitchImpulse: number,
  rollAngle: number,
  suspOffset: number,
  surfaceHeightFn: (x: number, z: number) => number
): IndependentVehiclePose {
  const scratch = createIndependentVehiclePoseScratch();
  computeIndependentWheelAndChassisPoseInPlace(
    kind,
    vx,
    vz,
    heading,
    steerAngle,
    pitchImpulse,
    rollAngle,
    suspOffset,
    surfaceHeightFn,
    scratch
  );
  return {
    baseY: scratch.baseY,
    chassisY: scratch.chassisY,
    chassisPitch: scratch.chassisPitch,
    chassisRoll: scratch.chassisRoll,
    wheelCount: scratch.wheelCount,
    wheels: scratch.wheels.slice(0, scratch.wheelCount),
  };
}

/**
 * Computes the visual wheel hub Y offset relative to vehicle root:
 * - While driving normally on the ground (`droop <= 0.002` and `!isCrashingOrAirborne`),
 *   tires maintain full road grip (`exactLocalY`) so cornering/braking/accelerating
 *   never lifts grounded tires into the air.
 * - While airborne (`droop > 0.002`) or undergoing heavy crash shudder/impact,
 *   wheels stay tightly tethered to the chassis wheel-arch mount (`archMountY ± maxCrashTravel`).
 */
export function computeWheelVisualHubY(params: {
  wheelRadius: number;
  wheelX: number;
  wheelZ: number;
  exactLocalY: number;
  droop: number;
  chassisY: number;
  chassisPitch: number;
  chassisRoll: number;
  isMoto: boolean;
  isCrashingOrAirborne: boolean;
}): number {
  const archMountY =
    params.chassisY +
    params.wheelRadius +
    params.wheelX * Math.sin(params.chassisPitch) -
    params.wheelZ * Math.sin(params.chassisRoll);
  const maxCrashTravel = params.isMoto ? 0.065 : 0.105;

  if (params.droop > 0.002) {
    return archMountY - Math.min(maxCrashTravel, params.droop);
  }
  if (params.isCrashingOrAirborne) {
    return Math.max(
      archMountY - maxCrashTravel,
      Math.min(archMountY + maxCrashTravel, params.exactLocalY)
    );
  }
  return Math.min(archMountY + (params.isMoto ? 0.10 : 0.15), params.exactLocalY);
}

export interface CombinedHeadlightPose {
  /** Unified coaxial beam origin in world space */
  sourceX: number;
  sourceY: number;
  sourceZ: number;
  /** Primary far-field aim target in world space */
  mainTargetX: number;
  mainTargetY: number;
  mainTargetZ: number;
  /** Secondary wide near-field road fill target in world space */
  fillTargetX: number;
  fillTargetY: number;
  fillTargetZ: number;
}

export function createCombinedHeadlightPoseScratch(): CombinedHeadlightPose {
  return {
    sourceX: 0,
    sourceY: 0,
    sourceZ: 0,
    mainTargetX: 0,
    mainTargetY: 0,
    mainTargetZ: 0,
    fillTargetX: 0,
    fillTargetY: 0,
    fillTargetZ: 0,
  };
}

/**
 * Computes a unified, combined coaxial forward headlight lighting field (NO split twin cones).
 * Both the main long beam and wide near-field road fill originate on the vehicle's centerline
 * (or on the motorcycle's steered front fork/handlebars when `kind === 'moto'`)
 * and dynamically follow chassis suspension pitch and terrain elevation ahead.
 */
export function computeCombinedHeadlightPoseInPlace(
  kind: VehicleKind,
  vx: number,
  vz: number,
  baseY: number,
  chassisY: number,
  heading: number,
  chassisPitch: number,
  surfaceHeightFn: (x: number, z: number) => number,
  out: CombinedHeadlightPose,
  steerAngle = 0
): CombinedHeadlightPose {
  const spec = getVehicleChassisSpec(kind);
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const isMoto = kind === 'moto';
  const beamYaw = isMoto ? heading + steerAngle : heading;
  const beamCos = Math.cos(beamYaw);
  const beamSin = Math.sin(beamYaw);

  // Origin slightly in front of nose grille (or rotated around moto steering fork), following chassis pitch & heave
  const noseX = spec.headlightX + 0.14;
  const pitchLift = Math.sin(chassisPitch) * spec.headlightX;
  let sourceX: number;
  let sourceZ: number;
  if (isMoto) {
    const forkPivotX = spec.wheels[0].x;
    const localHeadOffsetX = noseX - forkPivotX;
    sourceX = vx + cosH * forkPivotX + beamCos * localHeadOffsetX;
    sourceZ = vz + sinH * forkPivotX + beamSin * localHeadOffsetX;
  } else {
    sourceX = vx + cosH * noseX;
    sourceZ = vz + sinH * noseX;
  }
  const sourceY = Math.max(
    baseY + 0.42,
    baseY + chassisY + spec.headlightY + pitchLift
  );

  // Compact, focused primary forward beam: illuminates road & obstacles ahead, tracking steering, pitch + slope
  const mainDist = isMoto ? 19 : 23;
  const mainSpan = isMoto ? mainDist - spec.wheels[0].x : mainDist;
  const mainAnchorX = isMoto ? vx + cosH * spec.wheels[0].x : vx;
  const mainAnchorZ = isMoto ? vz + sinH * spec.wheels[0].x : vz;
  const mainTargetX = mainAnchorX + beamCos * mainSpan;
  const mainTargetZ = mainAnchorZ + beamSin * mainSpan;
  const aheadGroundMain = surfaceHeightFn(mainTargetX, mainTargetZ);
  const mainPitchDrop = Math.sin(chassisPitch) * (mainDist * 0.38);
  const mainTargetY = aheadGroundMain + 0.42 + mainPitchDrop;

  // Compact near-field road wash: illuminates immediate road surface ahead seamlessly
  const fillDist = isMoto ? 7.0 : 8.5;
  const fillSpan = isMoto ? fillDist - spec.wheels[0].x : fillDist;
  const fillTargetX = mainAnchorX + beamCos * fillSpan;
  const fillTargetZ = mainAnchorZ + beamSin * fillSpan;
  const aheadGroundFill = surfaceHeightFn(fillTargetX, fillTargetZ);
  const fillPitchDrop = Math.sin(chassisPitch) * (fillDist * 0.36);
  const fillTargetY = aheadGroundFill + 0.1 + fillPitchDrop;

  out.sourceX = sourceX;
  out.sourceY = sourceY;
  out.sourceZ = sourceZ;
  out.mainTargetX = mainTargetX;
  out.mainTargetY = mainTargetY;
  out.mainTargetZ = mainTargetZ;
  out.fillTargetX = fillTargetX;
  out.fillTargetY = fillTargetY;
  out.fillTargetZ = fillTargetZ;
  return out;
}

export function computeCombinedHeadlightPose(
  kind: VehicleKind,
  vx: number,
  vz: number,
  baseY: number,
  chassisY: number,
  heading: number,
  chassisPitch: number,
  surfaceHeightFn: (x: number, z: number) => number,
  steerAngle = 0
): CombinedHeadlightPose {
  const out = createCombinedHeadlightPoseScratch();
  return computeCombinedHeadlightPoseInPlace(
    kind,
    vx,
    vz,
    baseY,
    chassisY,
    heading,
    chassisPitch,
    surfaceHeightFn,
    out,
    steerAngle
  );
}

export interface DualHeadlightEmitterPose {
  /** -1 = left farola, +1 = right farola, 0 = centered (moto) */
  side: -1 | 0 | 1;
  sourceX: number;
  sourceY: number;
  sourceZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export interface DualHeadlightEmitterSet {
  count: 1 | 2;
  emitters: [DualHeadlightEmitterPose, DualHeadlightEmitterPose];
}

export function createDualHeadlightEmitterSetScratch(): DualHeadlightEmitterSet {
  return {
    count: 2,
    emitters: [
      { side: -1, sourceX: 0, sourceY: 0, sourceZ: 0, targetX: 0, targetY: 0, targetZ: 0 },
      { side: 1, sourceX: 0, sourceY: 0, sourceZ: 0, targetX: 0, targetY: 0, targetZ: 0 },
    ],
  };
}

/**
 * Computes dual physical farola headlight poses (originating directly at the left and right
 * front headlight lenses on 4-wheeled vehicles) so the real SpotLights emit from 2 points
 * instead of 1 central point and illuminate the road ahead naturally without oversized beams.
 */
export function computeDualHeadlightPosesInPlace(
  kind: VehicleKind,
  vx: number,
  vz: number,
  baseY: number,
  chassisY: number,
  heading: number,
  chassisPitch: number,
  chassisRoll: number,
  surfaceHeightFn: (x: number, z: number) => number,
  out: DualHeadlightEmitterSet,
  steerAngle = 0,
  speedMps = 0
): DualHeadlightEmitterSet {
  const spec = getVehicleChassisSpec(kind);
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const rightX = -sinH;
  const rightZ = cosH;
  const isMoto = spec.headlightCount === 1;
  const speed01 = Math.max(0, Math.min(1, Math.abs(speedMps) / 28));

  if (isMoto) {
    out.count = 1;
    const beamYaw = heading + steerAngle;
    const beamCos = Math.cos(beamYaw);
    const beamSin = Math.sin(beamYaw);
    const forkPivotX = spec.wheels[0].x;
    const localHeadOffsetX = spec.headlightX + 0.12 - forkPivotX;
    const sourceX = vx + cosH * forkPivotX + beamCos * localHeadOffsetX;
    const sourceZ = vz + sinH * forkPivotX + beamSin * localHeadOffsetX;
    const sourceY = Math.max(
      baseY + 0.42,
      baseY + chassisY + spec.headlightY + Math.sin(chassisPitch) * spec.headlightX
    );
    const mainSpan = 10.5 - forkPivotX;
    const anchorX = vx + cosH * forkPivotX;
    const anchorZ = vz + sinH * forkPivotX;
    const targetX = anchorX + beamCos * mainSpan;
    const targetZ = anchorZ + beamSin * mainSpan;
    const aheadGround = surfaceHeightFn(targetX, targetZ);
    const targetY = Math.max(aheadGround - 0.06, baseY + 0.04 + Math.sin(chassisPitch) * 4.5);

    const e0 = out.emitters[0];
    e0.side = 0;
    e0.sourceX = sourceX;
    e0.sourceY = sourceY;
    e0.sourceZ = sourceZ;
    e0.targetX = targetX;
    e0.targetY = targetY;
    e0.targetZ = targetZ;
    return out;
  }

  out.count = 2;
  const lampLocalX = spec.headlightX + 0.08;
  const pitchLift = Math.sin(chassisPitch) * lampLocalX;
  const mergeReach = 7.2 + speed01 * 3.4;
  const targetSpreadZ = spec.headlightZ * (1.05 - speed01 * 0.22);
  const targetPitchDrop = Math.sin(chassisPitch) * (mergeReach * 0.36);

  for (let i = 0; i < 2; i++) {
    const side: -1 | 1 = i === 0 ? -1 : 1;
    const localZ = side * spec.headlightZ;
    const rollLift = -Math.sin(chassisRoll) * localZ;
    const sourceX = vx + cosH * lampLocalX + rightX * localZ;
    const sourceZ = vz + sinH * lampLocalX + rightZ * localZ;
    const sourceY = Math.max(
      baseY + 0.42,
      baseY + chassisY + spec.headlightY + pitchLift + rollLift
    );

    const targetLocalZ = side * targetSpreadZ;
    const targetX = vx + cosH * mergeReach + rightX * targetLocalZ;
    const targetZ = vz + sinH * mergeReach + rightZ * targetLocalZ;
    const aheadGround = surfaceHeightFn(targetX, targetZ);
    const targetY = aheadGround - 0.16 + targetPitchDrop;

    const e = out.emitters[i];
    e.side = side;
    e.sourceX = sourceX;
    e.sourceY = sourceY;
    e.sourceZ = sourceZ;
    e.targetX = targetX;
    e.targetY = targetY;
    e.targetZ = targetZ;
  }
  return out;
}

export interface TaillightEmitterPose {
  /** Side identifier: -1 = left, +1 = right, 0 = centered (moto) */
  side: -1 | 0 | 1;
  /** World position of the rearward SpotLight mounted flush on the exterior taillight lens */
  lightX: number;
  lightY: number;
  lightZ: number;
  /** World aim target strictly behind & below the taillight so light never enters the car interior */
  targetX: number;
  targetY: number;
  targetZ: number;
  /** World position of the grounded asphalt reflection pool strictly behind the rear bumper */
  groundX: number;
  groundY: number;
  groundZ: number;
}

export interface TaillightEmitterSet {
  count: 1 | 2;
  emitters: [TaillightEmitterPose, TaillightEmitterPose];
}

export function createTaillightEmitterSetScratch(): TaillightEmitterSet {
  return {
    count: 2,
    emitters: [
      {
        side: -1,
        lightX: 0,
        lightY: 0,
        lightZ: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        groundX: 0,
        groundY: 0,
        groundZ: 0,
      },
      {
        side: 1,
        lightX: 0,
        lightY: 0,
        lightZ: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        groundX: 0,
        groundY: 0,
        groundZ: 0,
      },
    ],
  };
}

/**
 * Zero-GC computation of left & right rear taillight dynamic emitters and ground reflection pools.
 * - 4-wheel vehicles emit from BOTH left (-taillightZ) and right (+taillightZ) rear taillights.
 * - Motorcycles emit from 1 centered rear taillight (z = 0).
 * - Emitters sit flush on the exterior rear lens face and aim strictly rearward & downward so
 *   zero light ever leaks inside the cabin or trunk, and ground pools start strictly behind the bumper.
 */
export function computeTaillightEmitterPosesInPlace(
  kind: VehicleKind,
  vx: number,
  vz: number,
  baseY: number,
  chassisY: number,
  heading: number,
  chassisPitch: number,
  chassisRoll: number,
  surfaceHeightFn: (x: number, z: number) => number,
  out: TaillightEmitterSet
): TaillightEmitterSet {
  const spec = getVehicleChassisSpec(kind);
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const rightX = -sinH;
  const rightZ = cosH;

  // Flush at exterior taillight lens (strictly outside rear hull, never inside trunk)
  const lampBackX = spec.taillightX - 0.08;
  // Aim target 3.6m strictly behind the bumper down onto the asphalt
  const targetBackX = spec.taillightX - 3.6;
  // Asymmetric rearward ground glow center (front edge sits strictly behind the rear bumper)
  const groundBackX = spec.taillightX - (spec.taillightCount === 1 ? 0.78 : 0.88);
  const rearPitchY = Math.sin(chassisPitch) * spec.taillightX;

  if (spec.taillightCount === 1) {
    out.count = 1;
    const e0 = out.emitters[0];
    const lx = vx + cosH * lampBackX;
    const lz = vz + sinH * lampBackX;
    const tx = vx + cosH * targetBackX;
    const tz = vz + sinH * targetBackX;
    const gx = vx + cosH * groundBackX;
    const gz = vz + sinH * groundBackX;
    e0.side = 0;
    e0.lightX = lx;
    e0.lightY = Math.max(baseY + 0.34, baseY + chassisY + spec.taillightY + rearPitchY);
    e0.lightZ = lz;
    e0.targetX = tx;
    e0.targetY = surfaceHeightFn(tx, tz) + 0.06;
    e0.targetZ = tz;
    e0.groundX = gx;
    e0.groundY = surfaceHeightFn(gx, gz) + 0.07;
    e0.groundZ = gz;
    return out;
  }

  out.count = 2;
  for (let i = 0; i < 2; i++) {
    const side: -1 | 1 = i === 0 ? -1 : 1;
    const latZ = side * spec.taillightZ;
    const rollLiftY = -Math.sin(chassisRoll) * latZ;

    const lx = vx + cosH * lampBackX + rightX * latZ;
    const lz = vz + sinH * lampBackX + rightZ * latZ;
    const tx = vx + cosH * targetBackX + rightX * (latZ * 1.12);
    const tz = vz + sinH * targetBackX + rightZ * (latZ * 1.12);
    const gx = vx + cosH * groundBackX + rightX * latZ;
    const gz = vz + sinH * groundBackX + rightZ * latZ;

    const slot = out.emitters[i];
    slot.side = side;
    slot.lightX = lx;
    slot.lightY = Math.max(
      baseY + 0.34,
      baseY + chassisY + spec.taillightY + rearPitchY + rollLiftY
    );
    slot.lightZ = lz;
    slot.targetX = tx;
    slot.targetY = surfaceHeightFn(tx, tz) + 0.06;
    slot.targetZ = tz;
    slot.groundX = gx;
    slot.groundY = surfaceHeightFn(gx, gz) + 0.07;
    slot.groundZ = gz;
  }
  return out;
}

export function computeTaillightEmitterPoses(
  kind: VehicleKind,
  vx: number,
  vz: number,
  baseY: number,
  chassisY: number,
  heading: number,
  chassisPitch: number,
  chassisRoll: number,
  surfaceHeightFn: (x: number, z: number) => number
): TaillightEmitterPose[] {
  const scratch = createTaillightEmitterSetScratch();
  computeTaillightEmitterPosesInPlace(
    kind,
    vx,
    vz,
    baseY,
    chassisY,
    heading,
    chassisPitch,
    chassisRoll,
    surfaceHeightFn,
    scratch
  );
  return scratch.count === 1
    ? [{ ...scratch.emitters[0] }]
    : [{ ...scratch.emitters[0] }, { ...scratch.emitters[1] }];
}

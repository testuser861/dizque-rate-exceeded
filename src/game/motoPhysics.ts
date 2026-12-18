import {
  createWaterSample,
  getSurfaceAtXZ,
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZInPlace,
  latToZ,
  lngToX,
  queryStaticCollidersNear,
  surfaceHeightAtXZ,
  xToLng,
  zToLat,
} from './geo';
import type { Pedestrian, PlayerState, UrbanBounds, Vehicle } from './types';
import {
  createObbCollisionResult,
  resolveObbVsStaticColliderInPlace,
} from './vehicleCollision';
import {
  MOTO_EJECT_DV_THRESHOLD,
  shouldEjectMotoRider,
  stepWheelDrivenVehiclePhysics,
  triggerMotoCrashEjection,
} from './vehicleImpactPhysics';

const _motoSlopeScratch = { pitch: 0, roll: 0 };
const _motoWaterScratch = createWaterSample();
const _motoObbRes = createObbCollisionResult();
const _motoPushRes = { x: 0, z: 0, hit: false, normalX: 0, normalZ: 0, contactX: 0, contactZ: 0 };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function normAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  if (angle > -Math.PI && angle <= Math.PI) return angle;
  const twoPi = Math.PI * 2;
  let a = ((angle + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (a <= -Math.PI) a += twoPi;
  return a;
}

export const MOTO_GAMEPAD_WHEELIE_MIN_Y = 0.72;
export const MOTO_GAMEPAD_WHEELIE_MAX_SLOPE = 0.42;

/**
 * Maps gamepad left-stick (moveX, moveY) into motorcycle pitch input [-1..+1].
 * Wheelie (negative) requires pulling straight down past MOTO_GAMEPAD_WHEELIE_MIN_Y
 * inside a narrow bottom cone so normal left/right steering never triggers accidental wheelies.
 */
export function computeGamepadMotoPitchInput(moveX: number, moveY: number): number {
  if (!Number.isFinite(moveX) || !Number.isFinite(moveY)) return 0;

  if (moveY >= MOTO_GAMEPAD_WHEELIE_MIN_Y) {
    if (Math.abs(moveX) > moveY * MOTO_GAMEPAD_WHEELIE_MAX_SLOPE) {
      return 0;
    }
    const t = clamp(
      (moveY - MOTO_GAMEPAD_WHEELIE_MIN_Y) / (1 - MOTO_GAMEPAD_WHEELIE_MIN_Y),
      0,
      1
    );
    return -(0.28 + 0.72 * t);
  }

  if (moveY <= -0.35) {
    const up = -moveY;
    if (Math.abs(moveX) > up * 0.82) {
      return 0;
    }
    const t = clamp((up - 0.35) / 0.65, 0, 1);
    return 0.25 + 0.75 * t;
  }

  return 0;
}

function pushMotoOutOfWorldInPlace(
  x: number,
  z: number,
  heading: number,
  lengthM: number,
  widthM: number
): void {
  let outX = x;
  let outZ = z;
  let hit = false;
  let totalNx = 0;
  let totalNz = 0;
  let contactSumX = 0;
  let contactSumZ = 0;
  let contactCount = 0;

  const halfL = lengthM * 0.5;
  const halfW = widthM * 0.5;
  const boundR = Math.hypot(halfL, halfW);

  const nearby = queryStaticCollidersNear(outX, outZ, boundR + 1.8);
  const len = nearby.length;
  if (len > 0) {
    for (let pass = 0; pass < 3; pass++) {
      let any = false;
      for (let i = 0; i < len; i++) {
        if (resolveObbVsStaticColliderInPlace(outX, outZ, heading, halfL, halfW, nearby[i], _motoObbRes)) {
          const pushX = _motoObbRes.nx * _motoObbRes.overlap;
          const pushZ = _motoObbRes.nz * _motoObbRes.overlap;
          outX += pushX;
          outZ += pushZ;
          totalNx += pushX;
          totalNz += pushZ;
          contactSumX += _motoObbRes.contactX;
          contactSumZ += _motoObbRes.contactZ;
          contactCount++;
          hit = true;
          any = true;
        }
      }
      if (!any) break;
    }
  }

  const nLen = Math.hypot(totalNx, totalNz);
  _motoPushRes.x = outX;
  _motoPushRes.z = outZ;
  _motoPushRes.hit = hit;
  _motoPushRes.normalX = nLen > 0.0001 ? totalNx / nLen : 0;
  _motoPushRes.normalZ = nLen > 0.0001 ? totalNz / nLen : 0;
  _motoPushRes.contactX = contactCount > 0 ? contactSumX / contactCount : outX;
  _motoPushRes.contactZ = contactCount > 0 ? contactSumZ / contactCount : outZ;
}

export interface MotoCrashContext {
  player: PlayerState;
  peds: Pedestrian[];
  onMotoEject?: (moto: Vehicle, isPlayer: boolean, impactDv: number) => void;
}

/**
 * Arcade-responsive GTA San Andreas style motorcycle dynamics:
 * - Lean-coupled cornering: steering leans the bike via a 2nd-order spring-damper (fast S-curve flicks)
 *   and high-speed carving turns proportionally to body lean rather than car-style front-axle yaw.
 * - Nimble low-speed handlebar steering (< 5 m/s) with wide fork travel and tight turning radius.
 * - Slow foot-paddling reverse (capped ~4.4 m/s) instead of full-speed car reverse.
 * - Forward aero tuck (pitchInput > 0 + throttle) reducing drag and unlocking +13.5% extra top speed.
 * - Expressive controllable wheelies (pitchInput < 0 + throttle) and stoppies (pitchInput > 0 + brake).
 * - Handbrake rear-wheel flat-track slide with centered rear skid trail and clean exit stabilization.
 */
export function stepMotoPhysics(
  v: Vehicle,
  throttle: number,
  steer: number,
  handbrake: boolean,
  pitchInput: number,
  gripMultiplier: number,
  dt: number,
  bounds: UrbanBounds,
  onSkid?: (lat: number, lng: number) => void,
  onCrash?: (lat: number, lng: number, severity: number) => void,
  motoCrashCtx?: MotoCrashContext
): void {
  if (v.hitFlash > 0) v.hitFlash = Math.max(0, v.hitFlash - dt * 4);
  if ((v.impactStunTimer ?? 0) > 0) {
    v.impactStunTimer = Math.max(0, (v.impactStunTimer ?? 0) - dt);
  }

  const curX = lngToX(v.lng);
  const curZ = latToZ(v.lat);
  getWaterStateAtXZInPlace(curX, curZ, _motoWaterScratch);
  const submergeRefY = v.bodyY ?? surfaceHeightAtXZ(curX, curZ);
  const waterDepth = _motoWaterScratch.inWater
    ? Math.max(0, _motoWaterScratch.waterSurfaceY - submergeRefY)
    : 0;
  const inWaterNow = _motoWaterScratch.inWater && waterDepth > 0.22;
  v.inWater = inWaterNow;

  if (inWaterNow && waterDepth > 0.34) {
    v.waterSubmergeTime = (v.waterSubmergeTime ?? 0) + dt * Math.min(1.6, 0.8 + waterDepth * 0.75);
    if ((v.waterSubmergeTime ?? 0) >= 2.15) {
      v.waterDamaged = true;
    }
  } else if (!v.waterDamaged) {
    v.waterSubmergeTime = Math.max(0, (v.waterSubmergeTime ?? 0) - dt * 0.7);
  }
  const engineFlooded = Boolean(v.waterDamaged || v.onFire || v.exploded);
  if (inWaterNow && v.onFire) {
    v.onFire = false;
    v.fireTimer = 0;
    v.waterDamaged = true;
  }

  const vertY = v.verticalY ?? 0;
  const groundedWheels = v.groundedWheelCount;
  const airborne =
    groundedWheels !== undefined ? groundedWheels === 0 && vertY > 0.12 : vertY > 0.14;
  const tireContactScale =
    groundedWheels !== undefined
      ? groundedWheels <= 0
        ? vertY > 0.12
          ? 0
          : 0.45
        : Math.max(0.65, groundedWheels / 2)
      : vertY > 0.14
      ? 0
      : 1;

  const surface = getSurfaceAtXZ(curX, curZ);
  const surfaceGrip =
    surface === 'asphalt_smooth'
      ? 1.04
      : surface === 'asphalt_urban'
      ? 1.0
      : surface === 'asphalt_rough'
      ? 0.95
      : surface === 'cobblestone'
      ? 0.86
      : surface === 'grass'
      ? 0.76
      : 0.72;
  const waterGripScale = inWaterNow ? Math.max(0.28, 1 - waterDepth * 0.58) : 1.0;
  const effGrip = gripMultiplier * surfaceGrip * waterGripScale;

  const clampedSteer = clamp(steer, -1, 1);
  const clampedThrottle = engineFlooded ? 0 : clamp(throttle, -1, 1);
  const clampedPitchIn = engineFlooded ? 0 : clamp(pitchInput, -1, 1);

  const prevSpeed = v.speed;
  const absSpeed = Math.abs(v.speed);

  // Aero tuck: lean forward over tank while accelerating forward -> lower drag + higher top speed
  const wantsTuck = !airborne && !handbrake && !inWaterNow && v.speed > 5.5 && clampedThrottle > 0.12 && clampedPitchIn > 0.15;
  const targetTuck = wantsTuck ? clamp((clampedPitchIn - 0.1) / 0.9, 0, 1) : 0;
  const curTuck = v.motoTuck ?? 0;
  const tuckRate = wantsTuck ? 6.5 : 8.5;
  const nextTuck = curTuck + (targetTuck - curTuck) * Math.min(1, dt * tuckRate);
  v.motoTuck = nextTuck < 0.005 && !wantsTuck ? 0 : nextTuck;

  const effMaxSpeed = v.maxSpeed * (1 + 0.135 * v.motoTuck);
  const speedNorm = Math.min(1, absSpeed / Math.max(12, v.maxSpeed));

  // Longitudinal dynamics: slightly sharper launch, aero tuck boost, responsive brakes, slow foot-paddle reverse
  getTerrainSlopeXZInPlace(curX, curZ, v.heading, _motoSlopeScratch);
  const slopeAccel = -Math.sin(_motoSlopeScratch.pitch) * 6.5;

  v.braking = false;
  v.reversing = false;
  v.handbraking = handbrake;

  const fwdNorm = Math.max(0, v.speed / Math.max(1, effMaxSpeed));
  const launchRamp = 0.70 + 0.30 * Math.min(1, fwdNorm / 0.14);
  const torqueCurve = (1.12 - 0.32 * fwdNorm * fwdNorm) * launchRamp;
  const dragCoeff = 0.00044 * (1 - 0.30 * v.motoTuck);
  const aeroDrag = dragCoeff * v.speed * absSpeed;

  const motoPeakMu = 1.54;
  const driveTraction = airborne || engineFlooded ? 0 : (0.35 + 0.65 * tireContactScale) * Math.min(1.04, effGrip);
  const maxTireLongAccel = motoPeakMu * 9.81 * Math.max(0.18, effGrip) * (airborne ? 0 : tireContactScale);
  let brakeHeat = v.brakeHeat ?? 0;
  const speedBrakeFactor = 1.0 - 0.42 * Math.pow(speedNorm, 0.95);
  const thermalFade = 1 - 0.16 * brakeHeat;

  const maxReverseSpeed = -4.4; // ~15.8 km/h foot-paddling backward

  let hbHold = v.handbrakeHoldTime ?? 0;
  if (handbrake && absSpeed > 1.2) {
    hbHold = Math.min(2.0, hbHold + dt);
  } else {
    hbHold = Math.max(0, hbHold - dt * 4.5);
  }
  v.handbrakeHoldTime = hbHold;

  const planarSpeed = Math.hypot(v.speed, v.lateralSpeed);
  const activeMotoDrift =
    handbrake && planarSpeed > 3.8 && (Math.abs(clampedSteer) > 0.08 || Math.abs(v.lateralSpeed) > 1.2);

  let motoDriftLongAccel = 0;
  if (handbrake) {
    v.braking = true;
    const hbSpeedFactor = 1.0 - 0.32 * Math.pow(speedNorm, 0.95);
    const rearLockBase = Math.max(4.8, motoPeakMu * 9.81 * 1.38 * hbSpeedFactor * thermalFade * effGrip * tireContactScale);
    if (activeMotoDrift && clampedThrottle > 0.05 && !airborne && !engineFlooded) {
      // Sustained controllable flat-track drift: rear tire spins/slides cleanly as long as player maintains throttle & steer control
      const targetDriftSpeed = effMaxSpeed * (0.50 + 0.14 * clampedThrottle);
      const rawDrive = v.accel * torqueCurve * clampedThrottle * driveTraction * 0.80;
      const driftDrag =
        0.92 +
        0.032 * absSpeed +
        (v.speed > targetDriftSpeed ? (v.speed - targetDriftSpeed) * 0.65 : 0);
      motoDriftLongAccel = rawDrive - driftDrag - aeroDrag + slopeAccel;
      v.speed += motoDriftLongAccel * dt;
    } else if (activeMotoDrift && !airborne) {
      const coastDriftDecel = Math.max(2.8, 4.0 + absSpeed * 0.065);
      if (absSpeed <= coastDriftDecel * dt) {
        v.speed = 0;
      } else {
        v.speed -= Math.sign(v.speed) * coastDriftDecel * dt;
      }
    } else {
      const throttleFight =
        clampedThrottle > 0 ? Math.min(rearLockBase * 0.32, v.accel * 0.28 * clampedThrottle * driveTraction) : 0;
      const hbDecel = Math.max(3.6, rearLockBase - throttleFight);
      if (absSpeed > 12) {
        brakeHeat = Math.min(1, brakeHeat + speedNorm * 0.52 * dt);
      }
      if (absSpeed <= hbDecel * dt) {
        v.speed = 0;
      } else {
        v.speed -= Math.sign(v.speed) * hbDecel * dt;
      }
    }
  } else if (clampedThrottle > 0) {
    brakeHeat *= Math.exp(-0.95 * dt);
    if (v.speed < -0.35) {
      v.braking = true;
      v.speed += Math.max(4.0, maxTireLongAccel * clampedThrottle) * dt;
    } else {
      const wheelieAccelPenalty = 1 - 0.10 * (v.motoWheelie ?? 0);
      const rawDrive = v.accel * torqueCurve * wheelieAccelPenalty * clampedThrottle * driveTraction;
      const limitedDrive = Math.min(rawDrive, maxTireLongAccel);
      v.speed += (limitedDrive - aeroDrag + slopeAccel) * dt;
    }
  } else if (clampedThrottle < 0) {
    if (v.speed > 0.55) {
      // Tire-friction & speed-dependent front+rear motorcycle service braking
      v.braking = true;
      if (absSpeed > 12) {
        brakeHeat = Math.min(1, brakeHeat + speedNorm * Math.abs(clampedThrottle) * 0.58 * dt);
      }
      const serviceBrakeDecel =
        motoPeakMu * 9.81 * 1.06 * speedBrakeFactor * thermalFade * effGrip * (airborne ? 0 : tireContactScale);
      v.speed += (serviceBrakeDecel * clampedThrottle - aeroDrag + slopeAccel) * dt;
      if (v.speed < 0) v.speed = 0;
    } else {
      brakeHeat *= Math.exp(-0.95 * dt);
      // Slow GTA SA foot-paddle reverse
      v.reversing = true;
      if (v.speed > maxReverseSpeed) {
        v.speed += (6.8 * effGrip * clampedThrottle + slopeAccel * 0.4) * dt;
        if (v.speed < maxReverseSpeed) v.speed = maxReverseSpeed;
      } else {
        v.speed += (maxReverseSpeed - v.speed) * Math.min(1, dt * 8.0);
      }
    }
  } else {
    brakeHeat *= Math.exp(-0.95 * dt);
    const rollResist = inWaterNow ? 2.6 + waterDepth * 1.8 : surface === 'offroad' ? 2.3 : surface === 'grass' ? 2.05 : 1.5;
    v.speed += (slopeAccel - aeroDrag) * dt;
    v.speed *= Math.exp(-rollResist * dt);
    if (Math.abs(v.speed) < 0.08 && Math.abs(v.lateralSpeed) < 0.08 && Math.abs(slopeAccel) < 0.25) {
      v.speed = 0;
    }
  }
  v.brakeHeat = brakeHeat < 0.005 ? 0 : brakeHeat;

  if (inWaterNow) {
    const waterDrag = 1.9 + waterDepth * 1.55;
    v.speed *= Math.exp(-waterDrag * dt);
    v.lateralSpeed *= Math.exp(-waterDrag * dt);
  }

  v.speed = clamp(v.speed, maxReverseSpeed, effMaxSpeed);

  // Reverse foot-paddle phase
  if (v.reversing && v.speed < -0.25) {
    v.motoReversePaddlePhase = ((v.motoReversePaddlePhase ?? 0) + Math.abs(v.speed) * dt * 3.8) % (Math.PI * 2);
  } else if (v.motoReversePaddlePhase) {
    v.motoReversePaddlePhase = 0;
  }

  // Simulated 5-speed sequential motorcycle gearbox & snappy RPM feedback
  const wheelieRevBoost = (v.motoWheelie ?? 0) * 0.14;
  if (engineFlooded) {
    v.gear = 1;
    v.rpmNorm = 0;
  } else if (v.speed < -0.2) {
    v.gear = 0;
    v.rpmNorm = Math.min(1, 0.24 + (Math.abs(v.speed) / Math.abs(maxReverseSpeed)) * 0.45);
  } else {
    const ratio = Math.max(0, Math.min(0.999, v.speed / Math.max(1, effMaxSpeed)));
    const gear = Math.min(5, Math.floor(ratio * 4.99) + 1);
    const gearLow = (gear - 1) / 5;
    const gearSpan = 1 / 5;
    const inGearRatio = Math.max(0, Math.min(1, (ratio - gearLow) / gearSpan));
    v.gear = gear;
    v.rpmNorm = Math.min(
      1,
      0.22 + inGearRatio * 0.74 + (clampedThrottle > 0 ? 0.10 : 0) + wheelieRevBoost
    );
  }

  // ---------------------------------------------------------------------------
  // Progressive Speed-Dependent Lean & Smooth 2nd-Order Lean Spring
  // ---------------------------------------------------------------------------
  const isSlidingRear = handbrake && planarSpeed > 3.8 && (Math.abs(clampedSteer) > 0.08 || Math.abs(v.lateralSpeed) > 1.2);
  let driftSlideBlend = v.driftSlideBlend ?? 0;
  if (isSlidingRear) {
    driftSlideBlend = 1.0;
  } else if (driftSlideBlend > 0) {
    const sustainingSlide =
      !handbrake && clampedThrottle > 0.12 && Math.abs(clampedSteer) > 0.14 && Math.abs(v.lateralSpeed) > 1.2 && absSpeed > 5.0;
    driftSlideBlend *= Math.exp(-(sustainingSlide ? 3.8 : 11.0) * dt);
    if (driftSlideBlend < 0.01) driftSlideBlend = 0;
  }
  v.driftSlideBlend = driftSlideBlend;

  const maxLeanRad = (surface === 'asphalt_smooth' || surface === 'asphalt_urban' || surface === 'asphalt_rough' || surface === 'cobblestone' ? 0.50 : 0.42) * (isSlidingRear ? 0.90 : 1.0);
  // Gradual speed curve: upright handlebar steering below ~8 km/h, rolling smoothly toward full ~28.6 deg lean at highway speed
  const speedT = v.speed >= -0.2 ? clamp((absSpeed - 2.2) / 21.8, 0, 1) : 0;
  const leanSpeedScale = speedT * speedT * (3 - 2 * speedT);
  // Slightly less max lean at extreme wheelie angles so stunts remain steady
  const wheelieLeanCap = 1 - 0.28 * (v.motoWheelie ?? 0);
  const targetLean = airborne
    ? clampedSteer * 0.30
    : clampedSteer * maxLeanRad * leanSpeedScale * wheelieLeanCap;

  let lean = v.rollAngle ?? 0;
  let leanVel = v.motoLeanVel ?? 0;
  const isReversingLean = clampedSteer * lean < -0.02;
  const isReturningUpright = Math.abs(clampedSteer) < 0.05;
  const leanK = airborne ? 28 : isReversingLean ? 74 : isReturningUpright ? 60 : 46;
  const leanC = airborne ? 8.5 : isReversingLean ? 15.8 : isReturningUpright ? 14.8 : 13.0;
  const leanAccel = leanK * (targetLean - lean) - leanC * leanVel;
  leanVel += leanAccel * dt;
  lean = clamp(lean + leanVel * dt, -0.54, 0.54);
  if (isReturningUpright && Math.abs(lean) < 0.004 && Math.abs(leanVel) < 0.03) {
    lean = 0;
    leanVel = 0;
  }
  v.rollAngle = lean;
  v.motoLeanVel = leanVel;

  // Front fork visual steer angle: wide agile handlebar lock at low speed, subtle counter-steer flick at high speed
  const barSpeedTaper = 1 - 0.74 * leanSpeedScale;
  const counterSteerFlick =
    leanSpeedScale > 0.25 && !airborne
      ? clamp(-leanVel * 0.036 * leanSpeedScale, -0.12, 0.12)
      : 0;
  const targetForkSteer =
    clampedSteer * (0.64 * barSpeedTaper + 0.14 * (1 - barSpeedTaper)) + counterSteerFlick;
  const forkLerpRate = isReturningUpright ? 22.0 : 18.5 - 3.5 * speedNorm;
  v.steerAngle += (targetForkSteer - v.steerAngle) * Math.min(1, dt * forkLerpRate);

  // Lean-coupled carving at speed + grounded physical front-wheel Ackermann rolling at low speed
  const maxTargetLean = Math.max(0.12, maxLeanRad * Math.max(0.32, leanSpeedScale) * wheelieLeanCap);
  const leanSteerNorm = clamp(lean / maxTargetLean, -1, 1);
  const yawLeanBlend = clamp((absSpeed - 3.6) / 13.0, 0, 0.82);
  const blendedTurnInput = clampedSteer * (1 - yawLeanBlend) + leanSteerNorm * yawLeanBlend;

  const lowSpeedFactor = Math.min(1, planarSpeed / 3.0);
  const reverseSign = v.speed >= -0.15 ? 1 : -1;
  const handbrakeYawMult = isSlidingRear ? 1.18 : 1.0 + 0.10 * driftSlideBlend;
  const counterSteerBoost =
    Math.abs(v.lateralSpeed) > 1.8 && clampedSteer * v.lateralSpeed > 0 ? 1.16 : 1.0;
  // Grounded high-speed taper keeps highway bends planted without 7g arcade snapping
  const highSpeedCarveScale = 1 - 0.50 * speedNorm * speedNorm;
  const wheelieSteerAuthority = 1 - 0.62 * (v.motoWheelie ?? 0);
  const lossT = Math.min(1, (v.tractionLossTimer ?? 0) / 0.55);
  const steerShockScale = lossT > 0 ? 1 - 0.3 * lossT : 1.0;

  let carveYaw =
    blendedTurnInput *
    v.turnRate *
    1.04 *
    lowSpeedFactor *
    reverseSign *
    handbrakeYawMult *
    counterSteerBoost *
    highSpeedCarveScale *
    wheelieSteerAuthority *
    tireContactScale *
    steerShockScale *
    (0.72 + 0.28 * effGrip);

  // Physical front-wheel rolling Ackermann yaw over 1.48m motorcycle wheelbase:
  // when parked (|speed| < 0.20 m/s), handlebars turn without spinning the bike on its own axis
  const motoWheelbase = 1.48;
  const rollingSpeed = absSpeed < 0.20 ? 0 : v.speed;
  const kinYaw =
    ((rollingSpeed * Math.tan(v.steerAngle)) / motoWheelbase) *
    tireContactScale *
    wheelieSteerAuthority *
    steerShockScale *
    (0.84 + 0.16 * effGrip);
  const highSpeedYawBlend = clamp((planarSpeed - 4.0) / 6.0, 0, 1);
  const baseYawRate = airborne ? 0 : kinYaw * (1 - highSpeedYawBlend) + carveYaw * highSpeedYawBlend;

  const impactYawVel = v.yawVel ?? 0;

  // Sub-step velocity rotation + high-grip asphalt tire tracking + smooth flat-track slide recovery
  const motoSteps = dt > 0.014 ? 4 : 2;
  const mdt = dt / motoSteps;
  const impactGripFactor = lossT > 0 ? 1 - 0.62 * lossT : 1.0;
  const latEffGrip = effGrip * impactGripFactor * tireContactScale;

  let u = v.speed;
  let vLat = v.lateralSpeed;
  let heading = v.heading;

  for (let ms = 0; ms < motoSteps; ms++) {
    let stepYaw = baseYawRate;
    if (!airborne && activeMotoDrift && Math.abs(vLat) > 1.0 && u > 0.5 && stepYaw * vLat < 0) {
      const slideBlendEff = isSlidingRear ? 1.0 : 0.72;
      const driftLatGrip = Math.max(13.5, Math.hypot(u, vLat) * 0.76);
      const maxLatAccel = driftLatGrip * latEffGrip;
      const latDamp = 4.6;
      const estLatDrop = vLat * (1 - Math.exp(-latDamp * latEffGrip * mdt));
      const clampedEstDrop = clamp(estLatDrop, -maxLatAccel * mdt, maxLatAccel * mdt);
      const ayMoto = -clampedEstDrop / mdt;
      const axEff = Math.max(0, motoDriftLongAccel);
      const velTurnRate = (u * ayMoto - vLat * axEff) / Math.max(16.0, u * u + vLat * vLat);
      const turnSign = vLat < 0 ? 1 : -1;
      const curBeta = Math.atan2(-vLat, Math.max(1.0, u)) * turnSign;
      const counterSteer = clampedSteer * vLat > 0.12;
      const baseTargetBeta = 0.24 + 0.24 * Math.abs(clampedSteer);
      const targetBeta = counterSteer
        ? Math.max(0.05, baseTargetBeta * (1 - 1.15 * Math.abs(clampedSteer)))
        : baseTargetBeta;
      const betaErr = curBeta - targetBeta;
      if (betaErr > -0.025) {
        const restoreYaw = Math.min(0.85, Math.max(0, betaErr) * 3.8);
        const absVelTurn = Math.abs(velTurnRate);
        stepYaw = Math.max(0.18 * absVelTurn, velTurnRate * turnSign - restoreYaw) * turnSign;
      }
    }

    const oldFwdX = Math.cos(heading);
    const oldFwdZ = Math.sin(heading);
    const oldRightX = -oldFwdZ;
    const oldRightZ = oldFwdX;
    const worldVx = oldFwdX * u + oldRightX * vLat;
    const worldVz = oldFwdZ * u + oldRightZ * vLat;

    heading = normAngle(heading + (stepYaw + impactYawVel) * mdt);
    const newFwdX = Math.cos(heading);
    const newFwdZ = Math.sin(heading);
    const newRightX = -newFwdZ;
    const newRightZ = newFwdX;

    u = worldVx * newFwdX + worldVz * newFwdZ;
    vLat = worldVx * newRightX + worldVz * newRightZ;

    if (!airborne && latEffGrip > 0.01) {
      if (Math.hypot(u, vLat) < 0.22 && Math.abs(clampedThrottle) < 0.05 && Math.abs(impactYawVel) < 0.15 && lossT === 0) {
        u *= Math.exp(-9 * mdt);
        vLat = 0;
      } else {
        const carveLatCap = Math.max(58, Math.abs(u) * 4.8);
        const slideBlendEff = isSlidingRear ? 1.0 : handbrake ? 0.72 : driftSlideBlend * 0.7;
        const driftLatGrip = Math.max(13.5, Math.hypot(u, vLat) * 0.76);
        const maxLatAccel =
          (slideBlendEff > 0.05 ? driftLatGrip + (carveLatCap - driftLatGrip) * (1 - slideBlendEff) : carveLatCap) * latEffGrip;
        const latDamp =
          slideBlendEff > 0.05 ? 4.6 + (94.0 - 4.6) * Math.pow(1 - slideBlendEff, 1.5) : 94.0;
        const desiredLatDrop = vLat * (1 - Math.exp(-latDamp * latEffGrip * mdt));
        const clampedLatDrop = clamp(desiredLatDrop, -maxLatAccel * mdt, maxLatAccel * mdt);
        vLat -= clampedLatDrop;

        const slipScrub = Math.min(
          isSlidingRear ? 0.58 : 0.65,
          Math.abs(vLat) * (isSlidingRear ? 0.026 : 0.025)
        );
        u *= Math.exp(-slipScrub * mdt);
      }
    }
  }

  v.heading = heading;
  v.speed = clamp(u, maxReverseSpeed, effMaxSpeed);
  v.lateralSpeed = vLat;
  if (impactYawVel !== 0) {
    const yawDamp = airborne ? 0.65 : 6.2 * effGrip * (1 - 0.68 * lossT);
    const nextYawVel = impactYawVel * Math.exp(-yawDamp * dt);
    v.yawVel = Math.abs(nextYawVel) < 0.02 ? 0 : nextYawVel;
  }

  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  // ---------------------------------------------------------------------------
  // Wheelie, Stoppie, Aero Tuck Pitch, Weight Transfer & Airborne Pitch Control
  // Positive motoPitchAngle = nose UP (wheelie / accel squat)
  // Negative motoPitchAngle = nose DOWN (stoppie / brake dive / aero tuck)
  // ---------------------------------------------------------------------------
  let pitchAngle = v.motoPitchAngle ?? 0;
  let pitchVel = v.motoPitchVel ?? 0;

  const longAccel = (v.speed - prevSpeed) / Math.max(0.005, dt);
  v.longAccel = (v.longAccel ?? 0) + (longAccel - (v.longAccel ?? 0)) * Math.min(1, dt * 12.0);
  if (airborne) {
    // GTA SA mid-air pitch control: pulling back raises nose, pushing forward dips nose
    if (Math.abs(clampedPitchIn) > 0.08) {
      pitchVel += -clampedPitchIn * 3.6 * dt;
    } else {
      pitchVel *= Math.exp(-2.8 * dt);
    }
    pitchVel = clamp(pitchVel, -2.8, 2.8);
    pitchAngle = clamp(pitchAngle + pitchVel * dt, -0.66, 0.66);
  } else {
    const wantsWheelie =
      !handbrake &&
      !v.reversing &&
      v.speed > 1.2 &&
      clampedThrottle > 0.08 &&
      clampedPitchIn < -0.12;
    const wantsStoppie =
      !v.reversing &&
      v.speed > 4.2 &&
      (clampedThrottle < -0.1 || handbrake) &&
      clampedPitchIn > 0.12;

    let targetPitch: number;
    let pitchK: number;
    let pitchC: number;

    if (wantsWheelie) {
      const pullStrength = clamp((-clampedPitchIn - 0.1) / 0.9, 0, 1);
      const speedFactor = clamp((v.speed - 1.0) / 8.0, 0.48, 1.0);
      targetPitch = (0.40 + 0.18 * pullStrength) * speedFactor * clamp(clampedThrottle + 0.25, 0.5, 1);
      pitchK = 96;
      pitchC = 14.0;
    } else if (wantsStoppie) {
      const pushStrength = clamp((clampedPitchIn - 0.1) / 0.9, 0, 1);
      const stoppieSpeedScale = clamp((v.speed - 2.2) / 10.0, 0, 1);
      targetPitch = -(0.26 + 0.18 * pushStrength) * stoppieSpeedScale;
      pitchK = 98;
      pitchC = 14.5;
    } else {
      // Natural weight transfer squat/dive + slight aero tuck crouch
      const baseTransfer = clamp(longAccel * 0.0046, -0.11, 0.075);
      const tuckDip = -0.055 * (v.motoTuck ?? 0);
      targetPitch = baseTransfer + tuckDip;
      pitchK = 105;
      pitchC = 17.0;
    }

    const pitchAccel = pitchK * (targetPitch - pitchAngle) - pitchC * pitchVel;
    pitchVel += pitchAccel * dt;
    pitchAngle = clamp(pitchAngle + pitchVel * dt, -0.52, 0.62);
    if (!wantsWheelie && !wantsStoppie && Math.abs(targetPitch) < 0.01 && Math.abs(pitchAngle) < 0.004 && Math.abs(pitchVel) < 0.03) {
      pitchAngle = 0;
      pitchVel = 0;
    }
  }

  v.motoPitchAngle = pitchAngle;
  v.motoPitchVel = pitchVel;
  v.pitchImpulse = pitchAngle;
  v.motoWheelie = clamp((pitchAngle - 0.12) / 0.40, 0, 1);
  v.motoStoppie = clamp((-pitchAngle - 0.12) / 0.28, 0, 1);

  // Suspension bump spring
  let suspOffset = v.suspOffset ?? 0;
  let suspVel = v.suspVel ?? 0;
  if (absSpeed > 3.2) {
    if (surface === 'offroad') {
      suspVel += Math.sin(curX * 1.9 + curZ * 2.3) * 0.36 * dt * 13;
    } else if (surface === 'grass') {
      suspVel += Math.sin(curX * 1.5 + curZ * 1.8) * 0.24 * dt * 11;
    } else if (surface === 'cobblestone') {
      suspVel += Math.sin(curX * 3.4 + curZ * 3.4) * 0.1 * dt * 12;
    }
  }
  const springForce = -145 * suspOffset - 16 * suspVel;
  suspVel += springForce * dt;
  suspOffset = clamp(suspOffset + suspVel * dt, -0.12, 0.12);
  v.suspOffset = suspOffset;
  v.suspVel = suspVel;

  // Single centered rear tire skid trail during handbrake slide, high lateral slip, or hard high-speed braking
  const hardMotoBraking =
    v.braking && !v.reversing && absSpeed > 15.0 && (speedNorm > 0.42 || effGrip < 0.88);
  if (onSkid && absSpeed > 5.2 && (isSlidingRear || Math.abs(v.lateralSpeed) > 2.6 || hardMotoBraking)) {
    if (Math.random() < (hardMotoBraking && !isSlidingRear ? 0.45 : 0.78)) {
      const rearOffset = -v.lengthM * 0.34;
      const skX = curX + fwdX * rearOffset;
      const skZ = curZ + fwdZ * rearOffset;
      onSkid(zToLat(skZ), xToLng(skX));
    }
  }

  const riverDriftScale = inWaterNow ? Math.min(1.5, 0.45 + waterDepth * 0.9) * 1.4 : 0;
  const rawX = curX + (fwdX * v.speed + rightX * v.lateralSpeed + _motoWaterScratch.flowX * riverDriftScale) * dt;
  const rawZ = curZ + (fwdZ * v.speed + rightZ * v.lateralSpeed + _motoWaterScratch.flowZ * riverDriftScale) * dt;

  pushMotoOutOfWorldInPlace(rawX, rawZ, v.heading, v.lengthM, v.widthM);

  if (_motoPushRes.hit) {
    const velX = fwdX * v.speed + rightX * v.lateralSpeed;
    const velZ = fwdZ * v.speed + rightZ * v.lateralSpeed;
    let nx = _motoPushRes.normalX;
    let nz = _motoPushRes.normalZ;
    if (Math.hypot(nx, nz) < 1e-4) {
      nx = -fwdX;
      nz = -fwdZ;
    }
    const intoWallSpeed = Math.max(0, -(velX * nx + velZ * nz));
    const totalWallSpeed = Math.hypot(velX, velZ);
    const impactRatio = totalWallSpeed > 0.5 ? Math.min(1, intoWallSpeed / totalWallSpeed) : 1;
    const leverX = _motoPushRes.contactX - _motoPushRes.x;
    const leverZ = _motoPushRes.contactZ - _motoPushRes.z;
    const bikeInertia = Math.max(40, (v.mass * (v.lengthM * v.lengthM + v.widthM * v.widthM)) / 12);

    if (intoWallSpeed > 6.5) {
      const sev = Math.min(1, intoWallSpeed / v.maxSpeed);
      v.hp = Math.max(0, v.hp - sev * 10);
      v.frontDamage = Math.min(1, v.frontDamage + sev * 0.35);
      v.hitFlash = 1;
      v.suspVel = (v.suspVel ?? 0) + 0.9 * sev;
      const tangVx = velX + intoWallSpeed * nx;
      const tangVz = velZ + intoWallSpeed * nz;
      const tangRetain = Math.max(0.60, 0.90 - 0.30 * impactRatio);
      const postVx = tangVx * tangRetain + nx * intoWallSpeed * 0.12;
      const postVz = tangVz * tangRetain + nz * intoWallSpeed * 0.12;
      const dvWallX = postVx - velX;
      const dvWallZ = postVz - velZ;
      v.speed = postVx * fwdX + postVz * fwdZ;
      v.lateralSpeed = postVx * rightX + postVz * rightZ;
      const leverTorque = (leverX * dvWallZ - leverZ * dvWallX) * (v.mass / bikeInertia) * 0.34;
      const tangDot = tangVx * -nz + tangVz * nx;
      const scrapeAlignTorque = Math.sign(tangDot) * Math.min(2.4, intoWallSpeed * 0.13) * (1 - 0.32 * impactRatio);
      v.yawVel = clamp((v.yawVel ?? 0) + leverTorque + scrapeAlignTorque, -7.5, 7.5);
      v.pitchVel = clamp((v.pitchVel ?? 0) + (dvWallX * fwdX + dvWallZ * fwdZ) * 0.28, -9.5, 9.5);
      v.rollVel = clamp((v.rollVel ?? 0) - (dvWallX * rightX + dvWallZ * rightZ) * 0.30, -10.0, 10.0);
      v.impactShudder = Math.max(v.impactShudder ?? 0, Math.min(1.0, intoWallSpeed / 12.0));
      v.tractionLossTimer = Math.max(v.tractionLossTimer ?? 0, Math.min(0.65, intoWallSpeed * 0.04));
      if (intoWallSpeed > 18.5) {
        const wallHop = Math.min(0.95, (intoWallSpeed - 18.5) * 0.06);
        v.verticalVel = Math.max(v.verticalVel ?? 0, wallHop);
      }
      onCrash?.(v.lat, v.lng, sev);

      if (
        intoWallSpeed >= MOTO_EJECT_DV_THRESHOLD &&
        motoCrashCtx &&
        shouldEjectMotoRider(v, velX, velZ, intoWallSpeed)
      ) {
        triggerMotoCrashEjection(
          v,
          nx,
          nz,
          intoWallSpeed,
          motoCrashCtx.player,
          motoCrashCtx.peds,
          {
            onMotoEject: motoCrashCtx.onMotoEject,
            preVx: velX,
            preVz: velZ,
          }
        );
      }
    } else {
      // Smooth wall slide preserving tangential momentum cleanly with gentle corner deflection
      const tangVx = velX + intoWallSpeed * nx;
      const tangVz = velZ + intoWallSpeed * nz;
      const tangRetain = Math.max(0.86, 0.97 - 0.11 * impactRatio);
      const postVx = tangVx * tangRetain + nx * Math.min(0.48, intoWallSpeed * 0.08);
      const postVz = tangVz * tangRetain + nz * Math.min(0.48, intoWallSpeed * 0.08);
      const dvWallX = postVx - velX;
      const dvWallZ = postVz - velZ;
      v.speed = postVx * fwdX + postVz * fwdZ;
      v.lateralSpeed = (postVx * rightX + postVz * rightZ) * 0.58;
      if (intoWallSpeed > 1.2) {
        const leverTorque = (leverX * dvWallZ - leverZ * dvWallX) * (v.mass / bikeInertia) * 0.28;
        v.yawVel = clamp((v.yawVel ?? 0) + leverTorque, -4.5, 4.5);
      }
      if (intoWallSpeed > 2.2) {
        v.impactShudder = Math.max(v.impactShudder ?? 0, Math.min(0.42, intoWallSpeed * 0.065));
      }
    }
  }

  // 2-wheel spring-damper vertical & ramp grounding
  stepWheelDrivenVehiclePhysics(v, _motoPushRes.x, _motoPushRes.z, dt, surfaceHeightAtXZ);

  // If landing steeply inverted/flipped from a launch or blast while rider is still seated, crash & eject
  if (
    !v.fallen &&
    motoCrashCtx &&
    (v.groundedWheelCount ?? 0) > 0 &&
    Math.abs(normAngle(v.bodyPitch ?? 0)) > 1.15
  ) {
    const velX = fwdX * v.speed + rightX * v.lateralSpeed;
    const velZ = fwdZ * v.speed + rightZ * v.lateralSpeed;
    triggerMotoCrashEjection(
      v,
      fwdX,
      fwdZ,
      Math.max(MOTO_EJECT_DV_THRESHOLD + 2.0, Math.hypot(velX, velZ)),
      motoCrashCtx.player,
      motoCrashCtx.peds,
      {
        onMotoEject: motoCrashCtx.onMotoEject,
        preVx: velX,
        preVz: velZ,
        forceDynamicCrash: true,
      }
    );
  }

  const rawLat = zToLat(_motoPushRes.z);
  const rawLng = xToLng(_motoPushRes.x);
  const clampedLat = rawLat < bounds.south ? bounds.south : rawLat > bounds.north ? bounds.north : rawLat;
  const clampedLng = rawLng < bounds.west ? bounds.west : rawLng > bounds.east ? bounds.east : rawLng;
  if (
    clampedLat === bounds.north ||
    clampedLat === bounds.south ||
    clampedLng === bounds.west ||
    clampedLng === bounds.east
  ) {
    v.speed *= 0.5;
  }
  v.lat = clampedLat;
  v.lng = clampedLng;
}

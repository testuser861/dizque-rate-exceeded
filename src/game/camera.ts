import { queryStaticCollidersNear } from './geo';
import { normalizeAngle } from './physics';
import type { CameraPreset, DrivingSurface, StaticCollider } from './types';

export interface ChaseCameraState {
  yaw: number;
  dist: number;
  height: number;
  lookAhead: number;
  lookY: number;
  fov: number;
  smoothTargetY: number;
  lateralOffset: number;
  shoulderOffset: number;
  springDist: number;
  smoothSlopePitch: number;
  aimBlend: number;
  accelLag: number;
  reverseTime: number;
  initialized: boolean;
}

export interface ExplosionCameraFeedbackState {
  fovKick: number;
  pitchKick: number;
  pushX: number;
  pushY: number;
  pushZ: number;
  shake: number;
  lastIntensity: number;
}

export function createExplosionCameraFeedback(): ExplosionCameraFeedbackState {
  return {
    fovKick: 0,
    pitchKick: 0,
    pushX: 0,
    pushY: 0,
    pushZ: 0,
    shake: 0,
    lastIntensity: 0,
  };
}

/**
 * Triggers camera concussion feedback scaled smoothly by player distance to the blast.
 * Beyond `maxDistM`, zero feedback is applied.
 */
export function triggerExplosionCameraFeedback(
  state: ExplosionCameraFeedbackState,
  expX: number,
  expZ: number,
  playerX: number,
  playerZ: number,
  maxDistM = 58,
  strength = 1.0
): number {
  const dx = playerX - expX;
  const dz = playerZ - expZ;
  const dist = Math.hypot(dx, dz);
  if (!Number.isFinite(dist) || dist >= maxDistM || maxDistM <= 0) {
    state.lastIntensity = 0;
    return 0;
  }

  const intensity = Math.pow(1 - dist / maxDistM, 1.55) * Math.max(0, strength);
  state.lastIntensity = intensity;

  const invD = dist > 0.15 ? 1 / dist : 0;
  const outX = dist > 0.15 ? dx * invD : 0;
  const outZ = dist > 0.15 ? dz * invD : 1;

  state.fovKick = Math.min(9.5, state.fovKick + 8.0 * intensity);
  state.pitchKick = Math.min(0.068, state.pitchKick + 0.055 * intensity);
  state.pushX = Math.max(-0.9, Math.min(0.9, state.pushX + outX * 0.68 * intensity));
  state.pushY = Math.max(-0.5, Math.min(0.65, state.pushY + 0.42 * intensity));
  state.pushZ = Math.max(-0.9, Math.min(0.9, state.pushZ + outZ * 0.68 * intensity));
  state.shake = Math.min(1.0, state.shake + 0.92 * intensity);
  return intensity;
}

export function stepExplosionCameraFeedback(
  state: ExplosionCameraFeedbackState,
  dt: number
): void {
  if (dt <= 0) return;
  const fovDecay = Math.exp(-5.4 * dt);
  const kickDecay = Math.exp(-7.2 * dt);
  const shakeDecay = Math.exp(-4.2 * dt);

  state.fovKick *= fovDecay;
  state.pitchKick *= kickDecay;
  state.pushX *= kickDecay;
  state.pushY *= kickDecay;
  state.pushZ *= kickDecay;
  state.shake *= shakeDecay;

  if (Math.abs(state.fovKick) < 0.01) state.fovKick = 0;
  if (Math.abs(state.pitchKick) < 0.0002) state.pitchKick = 0;
  if (Math.abs(state.pushX) < 0.001) state.pushX = 0;
  if (Math.abs(state.pushY) < 0.001) state.pushY = 0;
  if (Math.abs(state.pushZ) < 0.001) state.pushZ = 0;
  if (state.shake < 0.002) state.shake = 0;
}

export interface ChaseCameraInput {
  targetX: number;
  targetY: number;
  targetZ: number;
  heading: number;
  speed: number;
  signedSpeed?: number;
  lateralSpeed: number;
  longAccel?: number;
  handbraking?: boolean;
  surface?: DrivingSurface;
  inVehicle: boolean;
  isMoto: boolean;
  preset: CameraPreset;
  userOrbitOffset: number;
  cameraPitch: number;
  zoomOffset?: number;
  lookBehind?: boolean;
  orbitIdleTime?: number;
  slopePitch?: number;
  draggingLook: boolean;
  trauma: number;
  explosionFeedback?: ExplosionCameraFeedbackState;
  timeSec: number;
  dt: number;
  groundHeightFn: (x: number, z: number) => number;
  disableWallCollision?: boolean;
  isAiming?: boolean;
  motoLeanRad?: number;
  motoWheelie01?: number;
  motoTuck01?: number;
}

export interface ChaseCameraOutput {
  camX: number;
  camY: number;
  camZ: number;
  lookX: number;
  lookY: number;
  lookZ: number;
  fov: number;
  rollRad: number;
  effectiveYaw: number;
  nextUserOrbitOffset: number;
}

function expDamp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function createChaseCameraState(initialYaw: number): ChaseCameraState {
  return {
    yaw: initialYaw,
    dist: 5.8,
    height: 2.55,
    lookAhead: 2.2,
    lookY: 1.55,
    fov: 55,
    smoothTargetY: 0,
    lateralOffset: 0,
    shoulderOffset: 0.5,
    springDist: 5.8,
    smoothSlopePitch: 0,
    aimBlend: 0,
    accelLag: 0,
    reverseTime: 0,
    initialized: false,
  };
}

function intersectSegmentCircle(
  ax: number,
  az: number,
  dx: number,
  dz: number,
  cx: number,
  cz: number,
  r: number
): number {
  const fx = ax - cx;
  const fz = az - cz;
  const a = dx * dx + dz * dz;
  if (a < 1e-6) return 1;
  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - r * r;
  if (c <= 0) return 1; // Origin inside collider: don't collapse to zero
  const disc = b * b - 4 * a * c;
  if (disc < 0) return 1;
  const sqrtD = Math.sqrt(disc);
  const t = (-b - sqrtD) / (2 * a);
  return t >= 0.05 && t <= 1 ? t : 1;
}

function intersectSegmentBox(
  ax: number,
  az: number,
  dx: number,
  dz: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): number {
  // Ignore if origin already inside box
  if (ax >= minX && ax <= maxX && az >= minZ && az <= maxZ) return 1;

  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-6) {
    if (ax < minX || ax > maxX) return 1;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ax) * inv;
    let t2 = (maxX - ax) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return 1;
  }

  if (Math.abs(dz) < 1e-6) {
    if (az < minZ || az > maxZ) return 1;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - az) * inv;
    let t2 = (maxZ - az) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return 1;
  }

  return tMin >= 0.05 && tMin <= 1 ? tMin : 1;
}

function intersectSegmentPoly(
  ax: number,
  az: number,
  dx: number,
  dz: number,
  pts: ReadonlyArray<readonly [number, number]>
): number {
  let bestT = 1;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const p1x = pts[j][0];
    const p1z = pts[j][1];
    const p2x = pts[i][0];
    const p2z = pts[i][1];
    const ex = p2x - p1x;
    const ez = p2z - p1z;
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-6) continue;
    const qpx = p1x - ax;
    const qpz = p1z - az;
    const t = (qpx * ez - qpz * ex) / denom;
    const u = (qpx * dz - qpz * dx) / denom;
    if (t >= 0.05 && t <= bestT && u >= 0 && u <= 1) {
      bestT = t;
    }
  }
  return bestT;
}

function computeColliderHitT(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  rayMinY: number,
  col: StaticCollider,
  groundHeightFn: (x: number, z: number) => number
): number {
  const colHeight = col.height ?? 6.0;
  const colTop = groundHeightFn(col.x, col.z) + colHeight;
  if (rayMinY > colTop) return 1;

  const dx = bx - ax;
  const dz = bz - az;
  const pad = 0.55;

  if (col.kind === 'circle') {
    return intersectSegmentCircle(ax, az, dx, dz, col.x, col.z, col.radius + pad);
  }
  if (col.kind === 'box') {
    return intersectSegmentBox(
      ax,
      az,
      dx,
      dz,
      col.x - col.halfW - pad,
      col.x + col.halfW + pad,
      col.z - col.halfD - pad,
      col.z + col.halfD + pad
    );
  }
  // Quick bounding circle reject for polygon buildings
  const maxR = col.radius + pad + 1.0;
  const segMidX = ax + dx * 0.5;
  const segMidZ = az + dz * 0.5;
  const segHalf = Math.hypot(dx, dz) * 0.5;
  if (Math.hypot(col.x - segMidX, col.z - segMidZ) > maxR + segHalf) {
    return 1;
  }
  return intersectSegmentPoly(ax, az, dx, dz, col.pts);
}

/**
 * Modern PC Caldasrotten-style 3rd-person spring-arm chase camera:
 * - Target-anchored polar damping (zero high-speed lag/snap pulses)
 * - Velocity-vector blended follow yaw during drifts
 * - Orbit grace period so manual mouse-look never fights the player immediately
 * - Over-the-shoulder framing on foot, Look-Behind support, wheel zoom, and terrain-slope pitch
 * - Static collider spring-arm pull-in so buildings never block the camera view
 */
export function stepChaseCamera(
  state: ChaseCameraState,
  input: ChaseCameraInput
): ChaseCameraOutput {
  const {
    targetX,
    targetY,
    targetZ,
    heading,
    speed,
    signedSpeed = speed,
    lateralSpeed,
    longAccel = 0,
    handbraking = false,
    surface = 'asphalt_urban',
    inVehicle,
    isMoto,
    preset,
    cameraPitch,
    zoomOffset = 0,
    lookBehind = false,
    orbitIdleTime = 2.0,
    slopePitch = 0,
    draggingLook,
    trauma,
    explosionFeedback,
    timeSec,
    dt,
    groundHeightFn,
    disableWallCollision = false,
    isAiming = false,
    motoLeanRad = 0,
    motoWheelie01 = 0,
    motoTuck01 = 0,
  } = input;

  let nextUserOrbitOffset = input.userOrbitOffset;

  if (!state.initialized) {
    state.yaw = heading;
    state.smoothTargetY = targetY;
    state.springDist = inVehicle ? (isMoto ? 4.8 : 6.9) : 4.6;
    state.shoulderOffset = inVehicle ? 0 : 0.52;
    state.accelLag = 0;
    state.reverseTime = 0;
    state.initialized = true;
  }

  // Smooth follow yaw: showcase vehicle drift angle cleanly, then snap smoothly behind tail on exit
  if (inVehicle) {
    const isDrifting = Math.abs(lateralSpeed) > 2.2 || handbraking;
    const driftRatio = Math.min(1, Math.max(0, (speed - 3.0) / 13));
    const slipLead =
      signedSpeed >= -1.0
        ? Math.atan2(lateralSpeed, Math.max(2.0, signedSpeed)) * (isMoto ? 0.56 : 0.68) * driftRatio
        : 0;
    const desiredFollowYaw = normalizeAngle(heading + slipLead);
    const headingDiff = normalizeAngle(desiredFollowYaw - state.yaw);
    const followRate =
      signedSpeed < -1.0
        ? 3.1
        : isDrifting
        ? isMoto
          ? 6.8
          : 5.4
        : isMoto
        ? 8.8
        : 7.0;
    state.yaw = normalizeAngle(state.yaw + headingDiff * (1 - Math.exp(-followRate * dt)));

    // Only auto-recenter manual orbit after player stops moving the mouse/stick and isn't aiming
    if (!draggingLook && !lookBehind && !isAiming && speed > 1.8 && orbitIdleTime > 1.35) {
      nextUserOrbitOffset *= Math.exp(-2.8 * dt);
    }
  } else {
    if (!draggingLook && !lookBehind && !isAiming && speed > 1.4 && orbitIdleTime > 1.8) {
      const headingDiff = normalizeAngle(heading - state.yaw);
      state.yaw = normalizeAngle(state.yaw + headingDiff * (1 - Math.exp(-1.9 * dt)));
      nextUserOrbitOffset *= Math.exp(-2.0 * dt);
    }
  }

  const clampedZoom = Math.max(-1.8, Math.min(4.2, zoomOffset));
  const speedNorm = Math.min(1, Math.max(0, speed / 44));
  const speedSmooth = speedNorm * speedNorm * (3 - 2 * speedNorm);
  const speedHigh = Math.pow(speedNorm, 1.35);

  if (inVehicle && signedSpeed < -1.0) {
    state.reverseTime = Math.min(1.5, state.reverseTime + dt);
  } else {
    state.reverseTime = Math.max(0, state.reverseTime - dt * 3.5);
  }
  const reverseElev = state.reverseTime > 0.3 ? Math.min(0.26, ((state.reverseTime - 0.3) / 0.6) * 0.26) : 0;

  const targetAccelLag =
    inVehicle && !lookBehind && preset !== 'hood'
      ? Math.max(-0.44, Math.min(0.56, (longAccel / 14) * (isMoto ? 0.36 : 0.52)))
      : 0;
  state.accelLag = expDamp(state.accelLag, targetAccelLag, 7.0, dt);
  const accelFovBoost =
    inVehicle && longAccel > 0 ? Math.min(2.2, longAccel * 0.16) : 0;

  let desiredDist = inVehicle
    ? (isMoto ? 4.65 : 6.85) + speedSmooth * (isMoto ? 1.85 : 2.55) + state.accelLag + clampedZoom
    : 4.5 + clampedZoom * 0.65;
  let desiredH = inVehicle
    ? (isMoto ? 1.50 : 1.78) - speedSmooth * (isMoto ? 0.16 : 0.30) + reverseElev
    : 1.65;
  let desiredLookAhead = inVehicle ? 8.0 + speedSmooth * 5.5 : 4.2;
  let desiredLookY = inVehicle
    ? (isMoto ? 1.24 + motoWheelie01 * 0.18 : 1.44 - speedSmooth * 0.12)
    : 1.52;
  let desiredFov = inVehicle
    ? 55 + speedHigh * 16.5 + accelFovBoost + (isMoto ? motoTuck01 * 3.5 : 0)
    : 55;
  let desiredShoulder = !inVehicle ? 0.52 : 0;

  if (preset === 'far') {
    desiredDist =
      (inVehicle ? (isMoto ? 8.6 : 11.8) + speedSmooth * 2.8 + state.accelLag * 1.15 : 8.2) +
      clampedZoom;
    desiredH = inVehicle ? 2.15 - speedSmooth * 0.24 + reverseElev : 1.85;
    desiredLookAhead = inVehicle ? 10.2 + speedSmooth * 4.5 : 5.2;
    desiredShoulder = !inVehicle ? 0.35 : 0;
  } else if (preset === 'hood') {
    desiredDist = inVehicle ? (isMoto ? -0.1 : -0.35) : 2.1;
    desiredH = inVehicle ? (isMoto ? 1.48 + motoWheelie01 * 0.12 : 1.62) : 1.78;
    desiredLookAhead = inVehicle ? 15.5 + speedSmooth * 4.5 : 6.5;
    desiredLookY = inVehicle ? (isMoto ? 1.38 + motoWheelie01 * 0.14 : 1.52) : 1.62;
    desiredFov = inVehicle ? 64 + speedHigh * 14.5 + accelFovBoost * 0.8 + (isMoto ? motoTuck01 * 3.0 : 0) : 58;
    desiredShoulder = 0;
  }

  if (isAiming && !lookBehind) {
    if (inVehicle) {
      if (preset === 'hood') {
        desiredDist = isMoto ? -0.1 : -0.35;
        desiredH = (isMoto ? 1.48 : 1.62) + 0.22;
        desiredLookAhead = 16.0;
        desiredLookY = (isMoto ? 1.38 : 1.52) + 0.22;
        desiredFov = Math.max(desiredFov, 64 + speedHigh * 13);
        desiredShoulder = 0;
      } else if (preset === 'far') {
        desiredDist += isMoto ? 1.65 : 2.0;
        desiredH += 0.82;
        desiredLookAhead = 14.5;
        desiredLookY += 0.95;
        desiredFov = Math.max(desiredFov, 60 + speedHigh * 13);
        desiredShoulder = 0;
      } else {
        // Vehicle chase aiming: pull further back & elevate over the roof/helmet for clear surroundings visibility (NO zoom-in)
        desiredDist += isMoto ? 2.1 : 2.55;
        desiredH += 1.05;
        desiredLookAhead = 14.5;
        desiredLookY += isMoto ? 1.15 : 1.22;
        desiredFov = Math.max(desiredFov, 60 + speedHigh * 13);
        desiredShoulder = 0;
      }
    } else if (preset !== 'far') {
      desiredDist = preset === 'hood' ? 1.85 : 2.55;
      desiredH = 1.68;
      desiredLookAhead = 14.0;
      desiredLookY = 1.56;
      desiredFov = 44;
      desiredShoulder = 0.72;
    }
  }

  if (lookBehind) {
    desiredLookAhead = 4.0;
    desiredShoulder = 0;
    if (preset === 'hood') {
      desiredDist = inVehicle ? 4.8 : 3.8;
      desiredH = 1.65;
    }
  }

  state.dist = expDamp(state.dist, desiredDist, 7.2, dt);
  state.height = expDamp(state.height, desiredH, 8.2, dt);
  state.lookAhead = expDamp(state.lookAhead, desiredLookAhead, 7.6, dt);
  state.lookY = expDamp(state.lookY, desiredLookY, 9.2, dt);
  state.fov = expDamp(state.fov, desiredFov, 6.2, dt);
  state.shoulderOffset = expDamp(state.shoulderOffset, desiredShoulder, 9.0, dt);
  state.smoothSlopePitch = expDamp(state.smoothSlopePitch, slopePitch, 5.5, dt);
  const targetAimBlend = isAiming && inVehicle && !lookBehind && preset !== 'hood' ? 1 : 0;
  state.aimBlend = expDamp(state.aimBlend, targetAimBlend, 9.0, dt);

  // Gentle vertical terrain smoothing bounded within 0.75m of ground
  state.smoothTargetY = expDamp(state.smoothTargetY, targetY, 14.0, dt);
  if (Math.abs(state.smoothTargetY - targetY) > 0.75) {
    state.smoothTargetY = targetY + Math.sign(state.smoothTargetY - targetY) * 0.75;
  }

  // Subtle lateral drift lag so the car slides slightly inside the frame during corners
  const desiredLat =
    inVehicle && preset !== 'hood' && !lookBehind && !isAiming
      ? Math.max(-1.1, Math.min(1.1, lateralSpeed * 0.105))
      : 0;
  state.lateralOffset = expDamp(state.lateralOffset, desiredLat, 6.5, dt);

  const effectiveYaw = normalizeAngle(
    state.yaw + nextUserOrbitOffset + (lookBehind ? Math.PI : 0)
  );
  const fwdX = Math.cos(effectiveYaw);
  const fwdZ = Math.sin(effectiveYaw);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  // True spherical orbit pitch: positive = camera elevated above pivot looking down,
  // negative = camera orbits lower behind pivot looking up toward buildings/sky.
  const slopePitchComp = inVehicle && preset !== 'hood' ? -state.smoothSlopePitch * 0.45 : 0;
  const aimPitchBoost = state.aimBlend * (preset === 'far' ? 0.035 : 0.05);
  const expPitchKick = explosionFeedback?.pitchKick ?? 0;
  const orbitPitch = Math.max(-0.72, Math.min(0.95, cameraPitch + slopePitchComp + aimPitchBoost + expPitchKick));
  const cosP = Math.cos(orbitPitch);
  const sinP = Math.sin(orbitPitch);
  const viewX = fwdX * cosP;
  const viewY = -sinP;
  const viewZ = fwdZ * cosP;

  // Deterministic trauma shake + distance-scaled explosion concussion rumble + rough-surface buzz
  const surfBuzz =
    surface === 'offroad'
      ? 0.0065
      : surface === 'grass'
      ? 0.0045
      : surface === 'cobblestone'
      ? 0.0042
      : 0;
  const speedBuzz =
    inVehicle && !isAiming && speed > 14
      ? Math.min(0.009, speedHigh * 0.0045 + surfBuzz * Math.min(1, speed / 22))
      : 0;
  const expShake = explosionFeedback ? explosionFeedback.shake * explosionFeedback.shake * 0.36 : 0;
  const shakeMag = (trauma > 0.001 ? trauma * trauma * 0.45 : 0) + expShake + speedBuzz;
  const shakeX = shakeMag > 0 ? Math.sin(timeSec * 47.3) * shakeMag : 0;
  const shakeY = shakeMag > 0 ? Math.cos(timeSec * 53.1) * shakeMag * 0.75 : 0;
  const shakeZ = shakeMag > 0 ? Math.sin(timeSec * 41.7 + 1.4) * shakeMag : 0;
  const leanBank =
    inVehicle && isMoto && preset !== 'hood' && !lookBehind
      ? Math.max(-0.045, Math.min(0.045, -motoLeanRad * 0.085))
      : 0;
  const rollRad = leanBank + (shakeMag > 0 ? Math.sin(timeSec * 39.1 + 0.7) * shakeMag * 0.16 : 0);

  const sideOffset = state.lateralOffset + state.shoulderOffset;
  const pivotY = state.smoothTargetY + state.lookY;

  // Raycast spring-arm pull-in against real Caldas building colliders
  let targetSpringDist = state.dist;
  if (!disableWallCollision && preset !== 'hood' && state.dist > 0.8) {
    const rawCamX = targetX - viewX * state.dist + rightX * sideOffset;
    const rawCamZ = targetZ - viewZ * state.dist + rightZ * sideOffset;
    const rawCamY = pivotY - viewY * state.dist;
    const rayMinY = Math.min(pivotY, rawCamY);

    const midX = (targetX + rawCamX) * 0.5;
    const midZ = (targetZ + rawCamZ) * 0.5;
    const halfSpan = Math.hypot(rawCamX - targetX, rawCamZ - targetZ) * 0.5;
    const nearbyCols = queryStaticCollidersNear(midX, midZ, halfSpan + 2.5);

    let minT = 1.0;
    for (let i = 0; i < nearbyCols.length; i++) {
      const t = computeColliderHitT(
        targetX,
        targetZ,
        rawCamX,
        rawCamZ,
        rayMinY,
        nearbyCols[i],
        groundHeightFn
      );
      if (t < minT) {
        minT = t;
      }
    }

    if (minT < 1.0) {
      const pullMargin = 0.55 / Math.max(0.5, state.dist);
      const safeT = Math.max(0.22, minT - pullMargin);
      targetSpringDist = Math.max(1.35, state.dist * safeT);
    }
  }

  // Asymmetric spring arm: fast pull-in on obstruction, smooth glide back out
  if (targetSpringDist < state.springDist) {
    state.springDist = expDamp(state.springDist, targetSpringDist, 24.0, dt);
  } else {
    state.springDist = expDamp(state.springDist, targetSpringDist, 6.5, dt);
  }

  const usedDist = preset === 'hood' ? state.dist : state.springDist;

  let baseCamX: number;
  let baseCamY: number;
  let baseCamZ: number;
  if (preset === 'hood' && inVehicle) {
    baseCamX = targetX - fwdX * usedDist + rightX * sideOffset;
    baseCamZ = targetZ - fwdZ * usedDist + rightZ * sideOffset;
    const groundUnderCam = groundHeightFn(baseCamX, baseCamZ);
    baseCamY = Math.max(groundUnderCam + 0.55, state.smoothTargetY + state.height);
  } else {
    baseCamX = targetX - viewX * usedDist + rightX * sideOffset;
    baseCamZ = targetZ - viewZ * usedDist + rightZ * sideOffset;
    const groundUnderCam = groundHeightFn(baseCamX, baseCamZ);
    baseCamY = Math.max(groundUnderCam + 0.5, pivotY - viewY * usedDist);
  }

  const camX = baseCamX + shakeX + (explosionFeedback?.pushX ?? 0);
  const camY = baseCamY + shakeY + (explosionFeedback?.pushY ?? 0);
  const camZ = baseCamZ + shakeZ + (explosionFeedback?.pushZ ?? 0);

  // Project look target directly along the spherical view ray so vertical pitch
  // rotates smoothly in 1:1 sync with mouse/stick both on foot and in vehicles.
  const lookSideOffset =
    preset === 'chase' && !lookBehind
      ? isAiming
        ? state.shoulderOffset * 0.96
        : !inVehicle
        ? state.shoulderOffset * 0.72
        : 0
      : 0;
  const lookRayLen = Math.max(4.0, Math.max(0, usedDist) + state.lookAhead);
  const lookX = baseCamX + rightX * (lookSideOffset - sideOffset) + viewX * lookRayLen;
  const lookY = baseCamY + viewY * lookRayLen;
  const lookZ = baseCamZ + rightZ * (lookSideOffset - sideOffset) + viewZ * lookRayLen;

  return {
    camX,
    camY,
    camZ,
    lookX,
    lookY,
    lookZ,
    fov: state.fov + (explosionFeedback?.fovKick ?? 0),
    rollRad,
    effectiveYaw,
    nextUserOrbitOffset,
  };
}

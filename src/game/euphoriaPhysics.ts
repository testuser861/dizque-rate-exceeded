import { latToZ, lngToX, surfaceHeightAtXZ, xToLng, zToLat } from './geo';
import {
  isPedestrianEntity,
  resolvePedWalkSpeed,
  type EuphoriaBodyState,
  type Pedestrian,
  type PlayerState,
  type UrbanBounds,
} from './types';

function capturePedWalkSpeed(entity: PlayerState | Pedestrian): void {
  if (
    isPedestrianEntity(entity) &&
    entity.walkSpeed === undefined &&
    entity.state !== 'ko' &&
    Number.isFinite(entity.speed) &&
    entity.speed > 0.1 &&
    entity.speed <= 3.5
  ) {
    entity.walkSpeed = entity.speed;
  }
}

export const EUPHORIA_GRAVITY = 25.0;
const GETUP_DURATION_SEC = 0.68;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function stepSpring(
  val: number,
  vel: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): [number, number] {
  const acc = (target - val) * stiffness - vel * damping;
  const nextVel = vel + acc * dt;
  const nextVal = val + nextVel * dt;
  return [nextVal, nextVel];
}

export function createEuphoriaState(): EuphoriaBodyState {
  return {
    phase: 'none',
    phaseTime: 0,
    holdTimer: 0,
    vx: 0,
    vz: 0,
    vertY: 0,
    vertVel: 0,
    torsoPitch: 0,
    torsoRoll: 0,
    torsoTwist: 0,
    torsoPitchVel: 0,
    torsoRollVel: 0,
    torsoTwistVel: 0,
    headPitch: 0,
    headRoll: 0,
    headYaw: 0,
    headPitchVel: 0,
    headRollVel: 0,
    headYawVel: 0,
    armLPitch: 0,
    armLRoll: 0,
    armRPitch: 0,
    armRRoll: 0,
    legLPitch: 0,
    legLRoll: 0,
    legRPitch: 0,
    legRRoll: 0,
    armLPitchVel: 0,
    armRPitchVel: 0,
    legLPitchVel: 0,
    legRPitchVel: 0,
    stumblePhase: 0,
    stumbleInstability: 0,
    braceAmount: 0,
    getupProgress: 0,
    impactSide: 1,
    fallForwardSign: 1,
  };
}

export function resetEuphoriaState(e: EuphoriaBodyState): void {
  e.phase = 'none';
  e.phaseTime = 0;
  e.holdTimer = 0;
  e.vx = 0;
  e.vz = 0;
  e.vertY = 0;
  e.vertVel = 0;
  e.torsoPitch = 0;
  e.torsoRoll = 0;
  e.torsoTwist = 0;
  e.torsoPitchVel = 0;
  e.torsoRollVel = 0;
  e.torsoTwistVel = 0;
  e.headPitch = 0;
  e.headRoll = 0;
  e.headYaw = 0;
  e.headPitchVel = 0;
  e.headRollVel = 0;
  e.headYawVel = 0;
  e.armLPitch = 0;
  e.armLRoll = 0;
  e.armRPitch = 0;
  e.armRRoll = 0;
  e.legLPitch = 0;
  e.legLRoll = 0;
  e.legRPitch = 0;
  e.legRRoll = 0;
  e.armLPitchVel = 0;
  e.armRPitchVel = 0;
  e.legLPitchVel = 0;
  e.legRPitchVel = 0;
  e.stumblePhase = 0;
  e.stumbleInstability = 0;
  e.braceAmount = 0;
  e.getupProgress = 0;
}

export function ensureEuphoriaState(entity: PlayerState | Pedestrian): EuphoriaBodyState {
  if (!entity.euphoria) {
    entity.euphoria = createEuphoriaState();
  }
  return entity.euphoria;
}

/**
 * Triggers a Euphoria-style active-balance stumble when struck with moderate force
 * (e.g. slow bumper tap or glancing shove). The character staggers, leans, windmills arms,
 * and takes hurried recovery steps — either regaining balance or collapsing into a tumble
 * if instability exceeds threshold or struck again mid-stumble!
 */
export function triggerEuphoriaStumble(
  entity: PlayerState | Pedestrian,
  impulseVx: number,
  impulseVz: number,
  severity01: number
): EuphoriaBodyState {
  capturePedWalkSpeed(entity);
  const e = ensureEuphoriaState(entity);
  const sev = clamp(severity01, 0.15, 1.35);

  const fwdX = Math.cos(entity.heading);
  const fwdZ = Math.sin(entity.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const localFwd = impulseVx * fwdX + impulseVz * fwdZ;
  const localRight = impulseVx * rightX + impulseVz * rightZ;
  const side: -1 | 1 = localRight >= 0 ? 1 : -1;
  const fwdSign: -1 | 1 = localFwd >= 0 ? 1 : -1;

  // Getting bumped while already stumbling tips the character cleanly into a full tumble
  if (e.phase === 'stumble' && (e.stumbleInstability + sev * 0.7 > 0.92)) {
    return triggerEuphoriaLaunch(
      entity,
      e.vx * 0.6 + impulseVx * 1.15,
      e.vz * 0.6 + impulseVz * 1.15,
      0.14,
      1.8 + sev * 1.5,
      side * (3.6 + sev * 2.8),
      1.6
    );
  }

  e.phase = 'stumble';
  e.phaseTime = 0;
  e.holdTimer = 0.52 + sev * 0.45;
  e.vx = impulseVx;
  e.vz = impulseVz;
  e.vertY = Math.max(e.vertY, 0);
  e.vertVel = Math.max(e.vertVel, 0);
  e.impactSide = side;
  e.fallForwardSign = fwdSign;
  e.stumbleInstability = clamp(sev * 0.85, 0.2, 1.2);
  e.stumblePhase = 0;
  e.braceAmount = 0.35 * sev;
  e.getupProgress = 0;

  // Immediate upper-body whip & neck lag opposite to impact impulse (authentic momentum transfer!)
  e.torsoPitchVel += -fwdSign * (3.2 + sev * 4.4);
  e.torsoRollVel += side * (2.6 + sev * 3.8);
  e.torsoTwistVel += -side * (2.2 + sev * 3.2);
  e.headPitchVel += fwdSign * (6.2 + sev * 5.0);
  e.headRollVel += -side * (5.0 + sev * 4.2);

  // Arms instinctively throw outward to counterbalance
  e.armLPitchVel += -fwdSign * 5.5 + 2.4;
  e.armRPitchVel += -fwdSign * 5.5 - 2.4;
  e.legLPitchVel += fwdSign * 4.0;
  e.legRPitchVel -= fwdSign * 3.5;

  return e;
}

/**
 * Triggers full Euphoria airborne & tumbling active-ragdoll physics (for motorcycle ejections,
 * high-speed vehicle impacts, or collapsed stumbles). Features spring-damper limb inertia,
 * reflexive ground bracing, neck whiplash, ground bounce splay, and natural smooth get-up.
 */
export function triggerEuphoriaLaunch(
  entity: PlayerState | Pedestrian,
  vx: number,
  vz: number,
  startVertY: number,
  startVertVel: number,
  spinRate: number,
  holdDurationSec: number
): EuphoriaBodyState {
  capturePedWalkSpeed(entity);
  const e = ensureEuphoriaState(entity);

  const fwdX = Math.cos(entity.heading);
  const fwdZ = Math.sin(entity.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const localFwd = vx * fwdX + vz * fwdZ;
  const localRight = vx * rightX + vz * rightZ;

  const side: -1 | 1 = Math.abs(localRight) > 0.25 ? (localRight >= 0 ? 1 : -1) : spinRate >= 0 ? 1 : -1;
  const fwdSign: -1 | 1 = localFwd >= -0.4 ? 1 : -1;
  const spd = Math.hypot(vx, vz);

  e.phase = startVertY > 0.05 || startVertVel > 0.6 ? 'airborne' : 'tumble';
  e.phaseTime = 0;
  e.holdTimer = Math.max(0.45, holdDurationSec);
  e.vx = vx;
  e.vz = vz;
  e.vertY = Math.max(0, startVertY);
  e.vertVel = startVertVel;
  e.impactSide = side;
  e.fallForwardSign = fwdSign;
  e.braceAmount = 0.85;
  e.getupProgress = 0;
  e.stumbleInstability = 1.0;

  // Initial angular momentum proportional to impact speed & spin
  e.torsoPitch = clamp(e.torsoPitch, -0.8, 0.8) + -fwdSign * 0.22;
  e.torsoRoll = clamp(e.torsoRoll, -0.8, 0.8) + side * 0.25;
  e.torsoPitchVel = -fwdSign * clamp(3.2 + spd * 0.34, 2.5, 9.0);
  e.torsoRollVel = side * clamp(Math.abs(spinRate) * 0.72 + spd * 0.22, 2.4, 9.5);
  e.torsoTwistVel = clamp(spinRate * 0.65, -8.5, 8.5);

  // Realistic head whiplash lag behind torso rotation
  e.headPitchVel = fwdSign * clamp(5.5 + spd * 0.45, 4.0, 12.0);
  e.headRollVel = -side * clamp(4.8 + spd * 0.38, 3.5, 11.0);
  e.headYawVel = -e.torsoTwistVel * 0.75;

  // Asynchronous limb kick so body never looks symmetrical or wooden
  e.armLPitchVel = -4.5 - spd * 0.35;
  e.armRPitchVel = 3.8 + spd * 0.28;
  e.legLPitchVel = 4.2 + spd * 0.3;
  e.legRPitchVel = -3.6 - spd * 0.25;

  entity.verticalY = e.vertY;
  entity.verticalVel = e.vertVel;
  entity.knockVx = e.vx;
  entity.knockVz = e.vz;
  entity.knockPitch = e.torsoPitch;
  entity.knockRoll = e.torsoRoll;
  entity.knockSpin = spinRate;

  return e;
}

/**
 * Advances Euphoria procedural balance, airborne bracing, tumble, bounce, slide, and smooth get-up.
 * Returns `true` while Euphoria owns the character's movement & pose, `false` once back to normal locomotion.
 */
export function stepEuphoriaBody(
  entity: PlayerState | Pedestrian,
  dt: number,
  bounds: UrbanBounds,
  pushPointOutOfWorld: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean },
  allowGetup: boolean
): boolean {
  const e = entity.euphoria;
  if (!e || e.phase === 'none') return false;

  const stepDt = Math.min(0.05, Math.max(0.0001, dt));
  e.phaseTime += stepDt;

  const curX = lngToX(entity.lng);
  const curZ = latToZ(entity.lat);
  const prevSurfY = surfaceHeightAtXZ(curX, curZ);

  // =========================================================================
  // PHASE 1: ACTIVE-BALANCE STUMBLE (Euphoria stepping & arm windmilling)
  // =========================================================================
  if (e.phase === 'stumble') {
    const rawX = curX + e.vx * stepDt;
    const rawZ = curZ + e.vz * stepDt;
    const safe = pushPointOutOfWorld(rawX, rawZ, 0.54);
    if (safe.hit) {
      // Hitting a wall while stumbling knocks the character cleanly into a fall!
      const wallSpd = Math.hypot(e.vx, e.vz);
      e.vx *= -0.35;
      e.vz *= -0.35;
      if (wallSpd > 2.2) {
        triggerEuphoriaLaunch(entity, e.vx, e.vz, 0.08, 1.4, e.impactSide * 4.2, 1.4);
        return true;
      }
    }

    const nLat = zToLat(safe.z);
    const nLng = xToLng(safe.x);
    entity.lat = clamp(nLat, bounds.south, bounds.north);
    entity.lng = clamp(nLng, bounds.west, bounds.east);

    // Friction & recovery braking from frantic footsteps
    const stumbleDrag = 3.1;
    e.vx *= Math.exp(-stumbleDrag * stepDt);
    e.vz *= Math.exp(-stumbleDrag * stepDt);
    const curSpd = Math.hypot(e.vx, e.vz);
    entity.speed = curSpd;

    // Rapid unbalanced footstep cycle & arm windmilling
    e.stumblePhase += stepDt * (10.5 + curSpd * 1.4);
    const s = Math.sin(e.stumblePhase);
    const c = Math.cos(e.stumblePhase);
    const instab = e.stumbleInstability;

    // Torso leans strongly in travel direction then tries to right itself with spring-damper
    const targetPitch = -e.fallForwardSign * clamp(0.18 + curSpd * 0.085, 0.1, 0.62) * instab;
    const targetRoll = e.impactSide * clamp(0.12 + curSpd * 0.055, 0.06, 0.42) * instab + s * 0.14 * instab;
    const targetTwist = c * 0.28 * instab;

    [e.torsoPitch, e.torsoPitchVel] = stepSpring(e.torsoPitch, e.torsoPitchVel, targetPitch, 42, 7.2, stepDt);
    [e.torsoRoll, e.torsoRollVel] = stepSpring(e.torsoRoll, e.torsoRollVel, targetRoll, 38, 6.8, stepDt);
    [e.torsoTwist, e.torsoTwistVel] = stepSpring(e.torsoTwist, e.torsoTwistVel, targetTwist, 34, 6.5, stepDt);

    // Head stabilizes slightly toward horizon while lagging behind torso jolts
    [e.headPitch, e.headPitchVel] = stepSpring(e.headPitch, e.headPitchVel, -e.torsoPitch * 0.45, 58, 8.2, stepDt);
    [e.headRoll, e.headRollVel] = stepSpring(e.headRoll, e.headRollVel, -e.torsoRoll * 0.4, 54, 7.8, stepDt);
    [e.headYaw, e.headYawVel] = stepSpring(e.headYaw, e.headYawVel, -e.torsoTwist * 0.5, 48, 7.5, stepDt);

    // Windmilling arms & hurried recovery strides
    const armTargetL = 0.72 * instab + s * 0.85 * instab;
    const armTargetR = 0.72 * instab - s * 0.85 * instab;
    [e.armLPitch, e.armLPitchVel] = stepSpring(e.armLPitch, e.armLPitchVel, armTargetL, 52, 7.5, stepDt);
    [e.armRPitch, e.armRPitchVel] = stepSpring(e.armRPitch, e.armRPitchVel, armTargetR, 52, 7.5, stepDt);
    e.armLRoll += (-(0.58 + 0.35 * Math.abs(c)) * instab - e.armLRoll) * Math.min(1, stepDt * 12);
    e.armRRoll += ((0.58 + 0.35 * Math.abs(c)) * instab - e.armRRoll) * Math.min(1, stepDt * 12);

    const legTargetL = s * (0.68 + 0.25 * instab);
    const legTargetR = -s * (0.68 + 0.25 * instab);
    [e.legLPitch, e.legLPitchVel] = stepSpring(e.legLPitch, e.legLPitchVel, legTargetL, 64, 8.5, stepDt);
    [e.legRPitch, e.legRPitchVel] = stepSpring(e.legRPitch, e.legRPitchVel, legTargetR, 64, 8.5, stepDt);
    e.legLRoll *= Math.exp(-8 * stepDt);
    e.legRRoll *= Math.exp(-8 * stepDt);

    // If instability was too high, fail balance midway and collapse organically into a tumble!
    if (e.stumbleInstability > 0.96 && e.phaseTime > 0.24) {
      e.phase = 'tumble';
      e.phaseTime = 0;
      e.holdTimer = Math.max(1.2, e.holdTimer + 0.85);
      e.torsoPitchVel += -e.fallForwardSign * 4.5;
      e.torsoRollVel += e.impactSide * 3.8;
      e.vertVel = 0.85;
      e.vertY = 0.04;
      return true;
    }

    e.holdTimer = Math.max(0, e.holdTimer - stepDt);
    e.stumbleInstability = Math.max(0, e.stumbleInstability - stepDt * 1.15);

    if (e.holdTimer <= 0 && curSpd < 0.85) {
      resetEuphoriaState(e);
      entity.speed = isPedestrianEntity(entity) ? resolvePedWalkSpeed(entity) : 0;
      entity.verticalY = 0;
      entity.verticalVel = 0;
      return false;
    }
    return true;
  }

  // =========================================================================
  // PHASE 2 & 3: AIRBORNE / TUMBLE / SETTLED (Articulated Active Ragdoll)
  // =========================================================================
  if (e.phase === 'airborne' || e.phase === 'tumble' || e.phase === 'settled') {
    const rawX = curX + e.vx * stepDt;
    const rawZ = curZ + e.vz * stepDt;
    const safe = pushPointOutOfWorld(rawX, rawZ, 0.54);
    if (safe.hit) {
      const impactSpd = Math.hypot(e.vx, e.vz);
      e.vx *= -0.32;
      e.vz *= -0.32;
      if (impactSpd > 1.8) {
        // Wall slam imparts sudden angular spin + limb recoil + head snap
        e.torsoTwistVel += e.impactSide * Math.min(7.0, impactSpd * 0.75);
        e.torsoPitchVel += -e.fallForwardSign * Math.min(5.0, impactSpd * 0.5);
        e.headPitchVel -= e.fallForwardSign * Math.min(9.0, impactSpd * 0.9);
        e.armLPitchVel += (Math.random() - 0.5) * 8;
        e.armRPitchVel += (Math.random() - 0.5) * 8;
      }
    }

    const nextSurfY = surfaceHeightAtXZ(safe.x, safe.z);
    const nLat = zToLat(safe.z);
    const nLng = xToLng(safe.x);
    entity.lat = clamp(nLat, bounds.south, bounds.north);
    entity.lng = clamp(nLng, bounds.west, bounds.east);

    const isAirborne = e.vertY > 0.02 || e.vertVel > 0;
    if (isAirborne) {
      e.phase = 'airborne';
      e.vertY += prevSurfY - nextSurfY;
      e.vertVel -= EUPHORIA_GRAVITY * stepDt;
      e.vertY += e.vertVel * stepDt;

      // Air drag on linear & rotational velocity
      e.vx *= Math.exp(-0.34 * stepDt);
      e.vz *= Math.exp(-0.34 * stepDt);
      e.torsoPitchVel *= Math.exp(-0.65 * stepDt);
      e.torsoRollVel *= Math.exp(-0.65 * stepDt);
      e.torsoTwistVel *= Math.exp(-0.85 * stepDt);

      e.torsoPitch = clamp(e.torsoPitch + e.torsoPitchVel * stepDt, -Math.PI * 0.56, Math.PI * 0.56);
      e.torsoRoll += e.torsoRollVel * stepDt;
      e.torsoTwist += e.torsoTwistVel * stepDt;

      // Euphoria airborne reflex: when descending, arms reach toward ground to brace;
      // when spinning fast, arms curl protectively near head while legs bicycle asynchronously!
      const descending = e.vertVel < -0.5;
      const spinMag = Math.abs(e.torsoRollVel) + Math.abs(e.torsoPitchVel);
      e.braceAmount = clamp(descending ? 0.92 : 0.58, 0, 1);

      const braceArmTarget = spinMag > 7.5 ? 2.15 : descending ? 1.48 : 1.05;
      const flailWave = Math.sin(e.phaseTime * 11.5);
      const legBicycle = Math.sin(e.phaseTime * 9.2);

      [e.armLPitch, e.armLPitchVel] = stepSpring(
        e.armLPitch,
        e.armLPitchVel,
        braceArmTarget + flailWave * 0.42,
        42,
        6.2,
        stepDt
      );
      [e.armRPitch, e.armRPitchVel] = stepSpring(
        e.armRPitch,
        e.armRPitchVel,
        braceArmTarget - flailWave * 0.42,
        42,
        6.2,
        stepDt
      );
      const armSpread = spinMag > 7.5 ? 0.35 : 0.72;
      e.armLRoll += (-armSpread - e.armLRoll) * Math.min(1, stepDt * 9);
      e.armRRoll += (armSpread - e.armRRoll) * Math.min(1, stepDt * 9);

      [e.legLPitch, e.legLPitchVel] = stepSpring(
        e.legLPitch,
        e.legLPitchVel,
        0.24 + legBicycle * 0.52,
        36,
        5.8,
        stepDt
      );
      [e.legRPitch, e.legRPitchVel] = stepSpring(
        e.legRPitch,
        e.legRPitchVel,
        -0.18 - legBicycle * 0.52,
        36,
        5.8,
        stepDt
      );
      e.legLRoll += (-0.18 - e.legLRoll) * Math.min(1, stepDt * 8);
      e.legRRoll += (0.18 - e.legRRoll) * Math.min(1, stepDt * 8);

      // Head tucks protectively on high-spin fall, lags behind torso acceleration
      const headTuck = spinMag > 6.0 ? 0.42 : -0.25;
      [e.headPitch, e.headPitchVel] = stepSpring(e.headPitch, e.headPitchVel, headTuck, 48, 6.8, stepDt);
      [e.headRoll, e.headRollVel] = stepSpring(e.headRoll, e.headRollVel, clamp(-e.torsoRollVel * 0.08, -0.55, 0.55), 44, 6.4, stepDt);
      [e.headYaw, e.headYawVel] = stepSpring(e.headYaw, e.headYawVel, clamp(-e.torsoTwistVel * 0.08, -0.65, 0.65), 40, 6.2, stepDt);

      // Ground impact & heavy thud (minimal rubbery bounce)
      if (e.vertY <= 0) {
        const landVy = -e.vertVel;
        e.vertY = 0;
        if (landVy > 4.6) {
          e.vertVel = landVy * 0.14;
        } else {
          e.vertVel = 0;
          e.phase = 'tumble';
        }
        // Impact shock transfers vertical landing speed into limb splay, head bounce, and roll friction
        const impactShock = clamp(landVy * 0.65, 0.8, 6.5);
        e.headPitchVel += (e.fallForwardSign > 0 ? -1 : 1) * impactShock * 1.45;
        e.headRollVel += e.impactSide * impactShock * 1.1;
        e.armLPitchVel += -impactShock * 1.25;
        e.armRPitchVel += impactShock * 1.15;
        e.legLPitchVel += impactShock * 0.95;
        e.legRPitchVel -= impactShock * 0.85;
        e.vx *= 0.68;
        e.vz *= 0.68;
        e.torsoRollVel *= 0.58;
      }
    } else {
      // Grounded tumbling / sliding / settling on asphalt
      if (e.phase === 'airborne') {
        e.phase = 'tumble';
      }
      e.vertY = 0;
      e.vertVel = 0;
      const linSpd = Math.hypot(e.vx, e.vz);
      const slideDrag = linSpd > 2.0 ? 5.6 : 7.8;
      e.vx *= Math.exp(-slideDrag * stepDt);
      e.vz *= Math.exp(-slideDrag * stepDt);
      if (linSpd < 0.14) {
        e.vx = 0;
        e.vz = 0;
      }

      // Lay torso flat onto asphalt (~ +/- PI/2 pitch) while preserving residual roll & twist from tumble
      const restPitch = -e.fallForwardSign * (Math.PI * 0.5);
      [e.torsoPitch, e.torsoPitchVel] = stepSpring(e.torsoPitch, e.torsoPitchVel, restPitch, 54, 9.8, stepDt);

      // Horizontal slide velocity induces authentic rolling along the ground before friction halts it
      if (linSpd > 0.6) {
        e.torsoRollVel += e.impactSide * linSpd * 0.38 * stepDt * 6;
      }
      e.torsoRollVel *= Math.exp(-5.4 * stepDt);
      e.torsoRoll += e.torsoRollVel * stepDt;
      // Settle roll cleanly toward nearest flat orientation (0 or +/- PI) once sliding slows
      if (linSpd < 1.2) {
        const nearestFlatRoll = Math.round(e.torsoRoll / Math.PI) * Math.PI;
        [e.torsoRoll, e.torsoRollVel] = stepSpring(e.torsoRoll, e.torsoRollVel, nearestFlatRoll, 26, 7.6, stepDt);
      }

      e.torsoTwistVel *= Math.exp(-6.2 * stepDt);
      e.torsoTwist = clamp(e.torsoTwist + e.torsoTwistVel * stepDt, -0.75, 0.75);

      // Relaxed, naturally splayed resting ragdoll limbs (asymmetric, NOT stiff straight plank!)
      const splayScale = clamp(0.55 + linSpd * 0.12, 0.55, 1.0);
      const restArmLPitch = (0.38 + 0.25 * e.impactSide) * splayScale;
      const restArmRPitch = (0.52 - 0.28 * e.impactSide) * splayScale;
      const restLegLPitch = 0.14 * e.impactSide;
      const restLegRPitch = -0.18 * e.impactSide;

      [e.armLPitch, e.armLPitchVel] = stepSpring(e.armLPitch, e.armLPitchVel, restArmLPitch, 30, 7.8, stepDt);
      [e.armRPitch, e.armRPitchVel] = stepSpring(e.armRPitch, e.armRPitchVel, restArmRPitch, 30, 7.8, stepDt);
      e.armLRoll += (-0.52 * splayScale - e.armLRoll) * Math.min(1, stepDt * 7.5);
      e.armRRoll += (0.62 * splayScale - e.armRRoll) * Math.min(1, stepDt * 7.5);

      [e.legLPitch, e.legLPitchVel] = stepSpring(e.legLPitch, e.legLPitchVel, restLegLPitch, 28, 7.4, stepDt);
      [e.legRPitch, e.legRPitchVel] = stepSpring(e.legRPitch, e.legRPitchVel, restLegRPitch, 28, 7.4, stepDt);
      e.legLRoll += (-0.22 - e.legLRoll) * Math.min(1, stepDt * 7.0);
      e.legRRoll += (0.16 - e.legRRoll) * Math.min(1, stepDt * 7.0);

      // Head settles slightly turned to side on asphalt
      [e.headPitch, e.headPitchVel] = stepSpring(e.headPitch, e.headPitchVel, 0.16 * e.fallForwardSign, 36, 8.6, stepDt);
      [e.headRoll, e.headRollVel] = stepSpring(e.headRoll, e.headRollVel, e.impactSide * 0.28, 34, 8.2, stepDt);
      [e.headYaw, e.headYawVel] = stepSpring(e.headYaw, e.headYawVel, e.impactSide * 0.34, 30, 7.8, stepDt);

      if (linSpd < 0.25 && Math.abs(e.torsoRollVel) < 0.35) {
        e.phase = 'settled';
      }

      e.holdTimer = Math.max(0, e.holdTimer - stepDt);
      if (allowGetup && e.phase === 'settled' && e.holdTimer <= 0) {
        e.phase = 'getup';
        e.phaseTime = 0;
        e.getupProgress = 0;
      }
    }

    // Mirror essential fields for legacy consumers (e.g. shadow scaling, tests, audio)
    entity.verticalY = e.vertY;
    entity.verticalVel = e.vertVel;
    entity.knockVx = e.vx;
    entity.knockVz = e.vz;
    entity.knockPitch = Math.abs(e.torsoPitch);
    entity.knockRoll = e.torsoRoll;
    entity.speed = Math.hypot(e.vx, e.vz);
    return true;
  }

  // =========================================================================
  // PHASE 4: SMOOTH NATURAL GET-UP (Lying -> Hand Brace -> Crouch -> Standing)
  // =========================================================================
  if (e.phase === 'getup') {
    e.vx = 0;
    e.vz = 0;
    e.vertY = 0;
    e.vertVel = 0;
    e.getupProgress = Math.min(1, e.phaseTime / GETUP_DURATION_SEC);
    const t = e.getupProgress;
    // Smoothstep S-curve
    const smooth = t * t * (3 - 2 * t);

    // Stage A (0..0.45): roll upright & push chest off ground with hands; Stage B (0.45..1.0): stand up cleanly
    const bracePeak = Math.sin(Math.min(1, t / 0.7) * Math.PI);
    const targetPitch = -e.fallForwardSign * (Math.PI * 0.5) * (1 - smooth) - bracePeak * 0.28;
    const targetRoll = 0;
    const targetTwist = bracePeak * e.impactSide * 0.22;

    e.torsoPitch += (targetPitch - e.torsoPitch) * Math.min(1, stepDt * 14);
    e.torsoRoll += (targetRoll - e.torsoRoll) * Math.min(1, stepDt * 12);
    e.torsoTwist += (targetTwist - e.torsoTwist) * Math.min(1, stepDt * 12);

    // Arms push down against the asphalt then relax at sides
    const armPush = bracePeak * 1.05;
    e.armLPitch += (armPush - e.armLPitch) * Math.min(1, stepDt * 14);
    e.armRPitch += (armPush * 0.85 - e.armRPitch) * Math.min(1, stepDt * 14);
    e.armLRoll += (-bracePeak * 0.28 - e.armLRoll) * Math.min(1, stepDt * 14);
    e.armRRoll += (bracePeak * 0.28 - e.armRRoll) * Math.min(1, stepDt * 14);

    // Asymmetric knee-plant leg bend during crouch lift
    e.legLPitch += (bracePeak * 0.62 - e.legLPitch) * Math.min(1, stepDt * 14);
    e.legRPitch += (-bracePeak * 0.44 - e.legRPitch) * Math.min(1, stepDt * 14);
    e.legLRoll *= Math.exp(-10 * stepDt);
    e.legRRoll *= Math.exp(-10 * stepDt);

    // Head lifts first to look forward
    e.headPitch += (bracePeak * 0.22 - e.headPitch) * Math.min(1, stepDt * 15);
    e.headRoll *= Math.exp(-12 * stepDt);
    e.headYaw *= Math.exp(-12 * stepDt);

    entity.verticalY = 0;
    entity.verticalVel = 0;
    entity.speed = 0;

    if (e.getupProgress >= 1) {
      resetEuphoriaState(e);
      entity.speed = isPedestrianEntity(entity) ? resolvePedWalkSpeed(entity) : 0;
      entity.knockVx = 0;
      entity.knockVz = 0;
      entity.knockPitch = 0;
      entity.knockRoll = 0;
      entity.knockSpin = 0;
      return false;
    }
    return true;
  }

  return false;
}

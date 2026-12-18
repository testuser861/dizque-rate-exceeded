import type { Vehicle } from './types';

export type PanelImpactZone = 'front' | 'rear' | 'side';

/**
 * Minimum impact intensity (m/s, ~21.6 km/h) before a collision contributes accumulated damage
 * to a car/bus body zone. Minor scrapes and parking bumps leave the vehicle intact.
 */
export const MIN_ZONE_ACCUM_IMPACT_MPS = 6.0;

/**
 * Moderate-strong impact reference (m/s) where zone damage begins accumulating significantly.
 */
export const STRONG_PANEL_IMPACT_MPS = 9.5;

/**
 * High-force single impact threshold (m/s, ~72 km/h): a hit at or above this force
 * immediately deforms/opens a pristine body panel in a single crash without prior accumulation.
 */
export const HEAVY_INSTANT_PANEL_IMPACT_MPS = 20.0;

/** Cumulative localized damage required in a specific zone before that panel breaks and HP drops */
export const PANEL_ACCUM_TRIGGER = 0.78;

/** Maximum per-hit zone damage (1.0 lets very strong impacts immediately wreck a pristine zone) */
export const MAX_SINGLE_HIT_PANEL_GAIN = 1.0;

export const HOOD_REST_MIN_RAD = 0.09;
export const HOOD_OPEN_MAX_RAD = 1.06;
export const TRUNK_REST_MIN_RAD = 0.10;
export const TRUNK_OPEN_MAX_RAD = 1.00;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Maps collision impact speed (m/s) to panel zone damage `[0..1]`.
 * Moderate impacts accumulate gradually across multiple hits; very strong impacts
 * (`>= HEAVY_INSTANT_PANEL_IMPACT_MPS`) cross `PANEL_ACCUM_TRIGGER` immediately.
 */
export function computeForcePanelGain(impactSpeedMps: number): number {
  if (!Number.isFinite(impactSpeedMps) || impactSpeedMps < MIN_ZONE_ACCUM_IMPACT_MPS) {
    return 0;
  }
  const span = Math.max(1, HEAVY_INSTANT_PANEL_IMPACT_MPS - MIN_ZONE_ACCUM_IMPACT_MPS);
  const norm = (impactSpeedMps - MIN_ZONE_ACCUM_IMPACT_MPS) / span;
  return clamp(
    PANEL_ACCUM_TRIGGER * Math.pow(Math.max(0, norm), 1.45),
    0,
    MAX_SINGLE_HIT_PANEL_GAIN
  );
}

function hashVehiclePhase(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return (Math.abs(h) % 628) * 0.01;
}

/**
 * Classifies an impact against a vehicle hull into ONLY the struck zone (`front` | `rear` | `side`)
 * and side (`-1` = left/driver side, `+1` = right/passenger side) using lever arm and outward
 * impact direction (pointing from vehicle center toward the struck obstacle).
 */
export function classifyVehicleContactZone(
  leverX: number,
  leverZ: number,
  outwardHitDirX: number,
  outwardHitDirZ: number,
  heading: number,
  lengthM: number,
  widthM: number
): { zone: PanelImpactZone; sideSign: -1 | 1 } {
  const fwdX = Math.cos(heading);
  const fwdZ = Math.sin(heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const halfL = Math.max(0.5, lengthM * 0.5);
  const halfW = Math.max(0.3, widthM * 0.5);

  const uF = clamp((leverX * fwdX + leverZ * fwdZ) / halfL, -1, 1);
  const uR = clamp((leverX * rightX + leverZ * rightZ) / halfW, -1, 1);

  const nF = clamp(outwardHitDirX * fwdX + outwardHitDirZ * fwdZ, -1, 1);
  const nR = clamp(outwardHitDirX * rightX + outwardHitDirZ * rightZ, -1, 1);

  const combinedF = nF * 0.62 + uF * 0.38;
  const combinedR = nR * 0.62 + uR * 0.38;

  const sideSign: -1 | 1 = combinedR < 0 ? -1 : 1;

  if (Math.abs(combinedF) >= Math.abs(combinedR) * 0.92 && Math.abs(uF) > 0.25) {
    return {
      zone: combinedF >= 0 ? 'front' : 'rear',
      sideSign,
    };
  }

  return {
    zone: 'side',
    sideSign,
  };
}

/**
 * Applies directional force-weighted zone damage to ONLY the impacted zone/side on non-moto vehicles
 * (cars, taxis, SUVs, police cars, buses/chivas).
 * - Motorcycles (`kind === 'moto'`) bypass this zone-accumulation system entirely.
 * - Moderate impacts accumulate toward `PANEL_ACCUM_TRIGGER`, while a single very strong impact
 *   (`>= HEAVY_INSTANT_PANEL_IMPACT_MPS`) immediately breaks/deforms the struck panel.
 * - Returns a structural HP damage multiplier `[0..1]`.
 */
export function applyVehiclePanelImpact(
  v: Vehicle,
  zone: PanelImpactZone,
  sideSign: -1 | 1,
  impactSpeedMps: number,
  damageDelta = 0
): number {
  // Zone-accumulation armor system applies ONLY to enclosed/multi-wheel vehicles, never motorcycles
  if (v.kind === 'moto') {
    return 1;
  }

  if (impactSpeedMps < MIN_ZONE_ACCUM_IMPACT_MPS) {
    return 0;
  }

  const speedGain = computeForcePanelGain(impactSpeedMps);
  const rawGain =
    damageDelta > 0
      ? Math.max(speedGain, clamp(damageDelta, 0, MAX_SINGLE_HIT_PANEL_GAIN))
      : speedGain;
  if (rawGain <= 0) {
    return 0;
  }

  const instantBreak = rawGain >= PANEL_ACCUM_TRIGGER;

  if (zone === 'front') {
    const prevDmg = clamp(v.frontDamage ?? 0, 0, 1);
    const nextDmg = clamp(prevDmg + rawGain, 0, 1);
    v.frontDamage = nextDmg;

    const wasDamaged = Boolean(v.hoodDamaged);
    if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
      return 0;
    }

    v.hoodDamaged = true;
    const popAngle = wasDamaged ? 0.12 : instantBreak ? 0.24 : 0.18;
    v.hoodAngle = Math.max(v.hoodAngle ?? 0, popAngle);
    const kick = 2.0 + Math.min(4.2, Math.max(0, impactSpeedMps - 6) * 0.24);
    v.hoodVel = Math.max(v.hoodVel ?? 0, wasDamaged ? kick * 0.6 : kick);

    if (wasDamaged) return 1;
    return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
  }

  if (zone === 'rear') {
    const prevDmg = clamp(v.rearDamage ?? 0, 0, 1);
    const nextDmg = clamp(prevDmg + rawGain, 0, 1);
    v.rearDamage = nextDmg;

    const wasDamaged = Boolean(v.trunkDamaged);
    if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
      return 0;
    }

    v.trunkDamaged = true;
    const popAngle = wasDamaged ? 0.12 : instantBreak ? 0.24 : 0.18;
    v.trunkAngle = Math.max(v.trunkAngle ?? 0, popAngle);
    const kick = 1.6 + Math.min(2.8, Math.max(0, impactSpeedMps - 6) * 0.18);
    v.trunkVel = Math.max(v.trunkVel ?? 0, wasDamaged ? kick * 0.6 : kick);

    if (wasDamaged) return 1;
    return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
  }

  // Side impact: strictly isolate left (-Z driver door) vs right (+Z passenger door)
  if (sideSign < 0) {
    const prevDmg = clamp(v.leftSideDamage ?? 0, 0, 1);
    const nextDmg = clamp(prevDmg + rawGain, 0, 1);
    v.leftSideDamage = nextDmg;
    v.sideDamage = Math.max(nextDmg, clamp(v.rightSideDamage ?? 0, 0, 1));

    const wasDamaged = Boolean(v.leftDoorDamaged);
    if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
      return 0;
    }
    v.leftDoorDamaged = true;
    if (wasDamaged) return 1;
    return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
  }

  const prevDmg = clamp(v.rightSideDamage ?? 0, 0, 1);
  const nextDmg = clamp(prevDmg + rawGain, 0, 1);
  v.rightSideDamage = nextDmg;
  v.sideDamage = Math.max(clamp(v.leftSideDamage ?? 0, 0, 1), nextDmg);

  const wasDamaged = Boolean(v.rightDoorDamaged);
  if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
    return 0;
  }
  v.rightDoorDamaged = true;
  if (wasDamaged) return 1;
  return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
}

/**
 * Resets all directional panel damage & hinge motion (used on vehicle spawn/recycle/respawn).
 */
export function resetVehiclePanelDamage(v: Vehicle): void {
  v.frontDamage = 0;
  v.rearDamage = 0;
  v.sideDamage = 0;
  v.leftSideDamage = 0;
  v.rightSideDamage = 0;
  v.hoodDamaged = false;
  v.trunkDamaged = false;
  v.leftDoorDamaged = false;
  v.rightDoorDamaged = false;
  v.hoodAngle = 0;
  v.hoodVel = 0;
  v.trunkAngle = 0;
  v.trunkVel = 0;
}

/**
 * Steps hinge kinematics for unlatched front hoods and rear trunks:
 * - Front hood (`hoodDamaged`): catches oncoming air when driving forward (`aeroLift` + flutter)
 *   and settles under gravity when stopped or reversing.
 * - Rear trunk (`trunkDamaged`): sits at the rear so forward airflow presses down over the deck
 *   rather than opening it with the wind; settles smoothly at rest under gravity and damping.
 */
export function stepVehicleHoodTrunkPhysics(v: Vehicle, dt: number, timeSec = 0): void {
  if (v.kind === 'moto' || dt <= 0) return;

  const stepDt = Math.min(0.05, dt);
  const fwdSpeed = v.speed;
  const longAccel = clamp(v.longAccel ?? 0, -22, 22);
  const suspJolt = clamp(v.suspVel ?? 0, -4, 4);
  const phase = hashVehiclePhase(v.id);

  if (v.hoodDamaged) {
    let angle = clamp(v.hoodAngle ?? HOOD_REST_MIN_RAD, HOOD_REST_MIN_RAD, HOOD_OPEN_MAX_RAD);
    let vel = v.hoodVel ?? 0;

    // Oncoming air pushes upward underneath the unlatched hood (~ v^2 * projected frontal opening)
    const forwardAir = fwdSpeed > 0.5 ? fwdSpeed : 0;
    const aeroLift = 0.025 * forwardAir * forwardAir * Math.cos(angle * 0.72);
    // Reversing pushes air down onto the top face of an already-raised hood
    const reverseAirPush = fwdSpeed < -1.0 ? -0.011 * fwdSpeed * fwdSpeed * Math.sin(angle) : 0;
    // Turbulent wind buffeting at speed
    const flutter =
      forwardAir > 3.5
        ? Math.sin(timeSec * (11.5 + forwardAir * 0.58) + phase) *
          Math.min(3.4, 0.0052 * forwardAir * forwardAir)
        : 0;
    // Gravity pulls the hood downward toward the deformed rest stop
    const gravityTorque = -4.5 * Math.cos(angle);
    // Hard deceleration/braking pitches the hood forward/down; hard launch or bumps jostle it
    const inertiaTorque = -longAccel * 0.14 + suspJolt * 0.55;
    const dampingTorque = -3.35 * vel;

    const totalAccel = aeroLift + reverseAirPush + flutter + gravityTorque + inertiaTorque + dampingTorque;
    vel += totalAccel * stepDt;
    angle += vel * stepDt;

    if (angle <= HOOD_REST_MIN_RAD) {
      angle = HOOD_REST_MIN_RAD;
      if (vel < 0) vel = -vel * 0.26;
      if (Math.abs(vel) < 0.06) vel = 0;
    } else if (angle >= HOOD_OPEN_MAX_RAD) {
      angle = HOOD_OPEN_MAX_RAD;
      if (vel > 0) vel = -vel * 0.20;
    }

    v.hoodAngle = angle;
    v.hoodVel = vel;
  } else if (v.hoodAngle || v.hoodVel) {
    v.hoodAngle = 0;
    v.hoodVel = 0;
  }

  if (v.trunkDamaged) {
    let angle = clamp(v.trunkAngle ?? TRUNK_REST_MIN_RAD, TRUNK_REST_MIN_RAD, TRUNK_OPEN_MAX_RAD);
    let vel = v.trunkVel ?? 0;

    // Rear trunk is sheltered behind the cabin: forward wind presses over it (never lifts it open)
    const forwardAirDownforce = fwdSpeed > 1.5 ? -0.005 * fwdSpeed * fwdSpeed * Math.sin(angle) : 0;
    const gravityTorque = -4.6 * Math.cos(angle);
    // Minor chassis suspension bumps can slightly rattle the ajar lid without flipping it open
    const inertiaTorque = clamp(longAccel, -12, 12) * 0.08 + suspJolt * 0.35;
    const dampingTorque = -3.8 * vel;

    const totalAccel = forwardAirDownforce + gravityTorque + inertiaTorque + dampingTorque;
    vel += totalAccel * stepDt;
    angle += vel * stepDt;

    if (angle <= TRUNK_REST_MIN_RAD) {
      angle = TRUNK_REST_MIN_RAD;
      if (vel < 0) vel = -vel * 0.22;
      if (Math.abs(vel) < 0.06) vel = 0;
    } else if (angle >= TRUNK_OPEN_MAX_RAD) {
      angle = TRUNK_OPEN_MAX_RAD;
      if (vel > 0) vel = -vel * 0.20;
    }

    v.trunkAngle = angle;
    v.trunkVel = vel;
  } else if (v.trunkAngle || v.trunkVel) {
    v.trunkAngle = 0;
    v.trunkVel = 0;
  }
}

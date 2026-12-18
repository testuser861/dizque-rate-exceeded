export type DynamicLightCategory =
  | 'explosion'
  | 'muzzle_flash'
  | 'molotov_impact'
  | 'vehicle_fire'
  | 'molotov_fire'
  | 'molotov_held';

export const DYNAMIC_LIGHT_POOL_SIZE = 6;
export const MUZZLE_FLASH_LIGHT_DURATION_SEC = 0.085;
export const EXPLOSION_LIGHT_DURATION_SEC = 0.9;
export const MOLOTOV_IMPACT_LIGHT_DURATION_SEC = 0.38;

export interface DynamicLightRequest {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  distance: number;
  priority: number;
}

export interface AllocatedDynamicLight {
  active: boolean;
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  distance: number;
}

export function createDynamicLightPoolScratch(capacity = DYNAMIC_LIGHT_POOL_SIZE): {
  requests: DynamicLightRequest[];
  allocated: AllocatedDynamicLight[];
  scores: Float64Array;
  pickedIndices: Int32Array;
} {
  const requests: DynamicLightRequest[] = [];
  for (let i = 0; i < 48; i++) {
    requests.push({ x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, intensity: 0, distance: 1, priority: 0 });
  }
  const allocated: AllocatedDynamicLight[] = [];
  for (let i = 0; i < capacity; i++) {
    allocated.push({ active: false, x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, intensity: 0, distance: 1 });
  }
  return {
    requests,
    allocated,
    scores: new Float64Array(48),
    pickedIndices: new Int32Array(capacity),
  };
}

/**
 * Selects the top `out.length` dynamic light requests by priority & proximity to `focusXZ`,
 * writing directly into `out` with zero heap allocations.
 */
export function allocateDynamicLightsInPlace(
  requests: ReadonlyArray<DynamicLightRequest>,
  requestCount: number,
  focusX: number,
  focusY: number,
  focusZ: number,
  out: AllocatedDynamicLight[],
  scoresScratch?: Float64Array,
  pickedScratch?: Int32Array
): number {
  const maxSlots = out.length;
  const count = Math.min(requestCount, requests.length);
  const scores =
    scoresScratch && scoresScratch.length >= count ? scoresScratch : new Float64Array(Math.max(1, count));
  const picked =
    pickedScratch && pickedScratch.length >= maxSlots ? pickedScratch : new Int32Array(maxSlots);

  for (let i = 0; i < maxSlots; i++) {
    picked[i] = -1;
    out[i].active = false;
    out[i].intensity = 0;
  }
  if (count <= 0 || maxSlots <= 0) return 0;

  for (let i = 0; i < count; i++) {
    const req = requests[i];
    if (req.intensity <= 0.01 || req.distance <= 0.1) {
      scores[i] = -1;
      continue;
    }
    const dx = req.x - focusX;
    const dy = req.y - focusY;
    const dz = req.z - focusZ;
    const distSq = dx * dx + dy * dy + dz * dz;
    // Ignore emitters completely beyond focus cull horizon
    if (distSq > (req.distance + 85) * (req.distance + 85)) {
      scores[i] = -1;
      continue;
    }
    const strengthBoost = Math.min(2.4, Math.max(0.25, req.intensity / 18));
    scores[i] = (req.priority * strengthBoost) / (distSq + 12.0);
  }

  let selectedCount = 0;
  for (let slot = 0; slot < maxSlots; slot++) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < count; i++) {
      const s = scores[i];
      if (s > bestScore) {
        bestScore = s;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    picked[slot] = bestIdx;
    scores[bestIdx] = -1;

    const src = requests[bestIdx];
    const dst = out[slot];
    dst.active = true;
    dst.x = src.x;
    dst.y = src.y;
    dst.z = src.z;
    dst.r = src.r;
    dst.g = src.g;
    dst.b = src.b;
    dst.intensity = src.intensity;
    dst.distance = src.distance;
    selectedCount++;
  }

  return selectedCount;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Computes intense short-lived muzzle flash illumination with crisp falloff.
 * Returns normalized intensity suitable for Three.js PointLight (decay ~1.7).
 */
export function computeMuzzleFlashLightIntensity(
  ageSec: number,
  durationSec = MUZZLE_FLASH_LIGHT_DURATION_SEC,
  nightAmount = 0.5,
  isPlayer = true
): number {
  if (ageSec < 0 || ageSec >= durationSec || durationSec <= 0) return 0;
  const u = clamp01(ageSec / durationSec);
  // Instant peak at t=0, rapid concave quench
  const env = Math.pow(1 - u, 1.75);
  const basePeak = isPlayer ? 28 : 21;
  const nightMult = 0.72 + clamp01(nightAmount) * 0.55;
  return basePeak * env * nightMult;
}

/**
 * Computes dramatic fireball explosion flash intensity, warm->ember color shift, and light radius.
 */
export function computeExplosionLightParams(
  ageSec: number,
  durationSec = EXPLOSION_LIGHT_DURATION_SEC,
  nightAmount = 0.5
): { intensity: number; distance: number; r: number; g: number; b: number } {
  if (ageSec < 0 || ageSec >= durationSec || durationSec <= 0) {
    return { intensity: 0, distance: 1, r: 1, g: 0.5, b: 0.1 };
  }
  const u = clamp01(ageSec / durationSec);
  // Blinding initial flash (0..0.15) then lingering glowing fireball afterglow
  const flashSpike = u < 0.12 ? 1.0 - (u / 0.12) * 0.25 : 0.75 * Math.pow(1 - (u - 0.12) / 0.88, 1.65);
  const nightMult = 0.75 + clamp01(nightAmount) * 0.58;
  const intensity = 96 * flashSpike * nightMult;
  const distance = 34 - u * 10;

  // Color shifts from hot yellow-white core (#ffd98a) -> vivid orange (#ff6b14) -> deep ember red (#d9340c)
  const coolT = clamp01(u * 1.15);
  const r = 1.0 - coolT * 0.15;
  const g = 0.86 * (1 - coolT) + 0.22 * coolT;
  const b = 0.54 * Math.pow(1 - coolT, 2) + 0.05 * coolT;

  return { intensity, distance, r, g, b };
}

/**
 * Organic multi-frequency fire flicker for burning vehicles and ground fire pools.
 */
export function computeFireLightFlicker(
  timeSec: number,
  seed: number,
  baseIntensity: number,
  fade01 = 1.0
): { intensity: number; r: number; g: number; b: number } {
  const f1 = Math.sin(timeSec * 13.7 + seed * 3.1);
  const f2 = Math.sin(timeSec * 23.3 + seed * 7.4);
  const f3 = Math.cos(timeSec * 7.9 + seed * 1.9);
  const flicker = 0.84 + (f1 * 0.5 + f2 * 0.3 + f3 * 0.2) * 0.22;
  const intensity = Math.max(0, baseIntensity * flicker * clamp01(fade01));
  const heatShift = 0.5 + 0.5 * (f1 * 0.6 + f2 * 0.4);
  return {
    intensity,
    r: 1.0,
    g: 0.42 + heatShift * 0.22,
    b: 0.07 + heatShift * 0.08,
  };
}

/**
 * Subtle warm candle/wick flicker for the lit Molotov bottle held in the player's hand.
 */
export function computeHeldMolotovFlicker(
  timeSec: number,
  nightAmount = 0.5
): { intensity: number; distance: number; r: number; g: number; b: number } {
  const wave =
    Math.sin(timeSec * 16.5) * 0.55 +
    Math.sin(timeSec * 27.1 + 1.2) * 0.3 +
    Math.cos(timeSec * 9.3 + 0.5) * 0.15;
  const nightMult = 0.65 + clamp01(nightAmount) * 0.62;
  return {
    intensity: Math.max(1.8, (4.8 + wave * 1.15) * nightMult),
    distance: 9.0,
    r: 1.0,
    g: 0.58 + wave * 0.07,
    b: 0.14 + wave * 0.03,
  };
}

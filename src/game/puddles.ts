import {
  getSurfaceAtXZ,
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZ,
  isInsideUrbanBoundsXZ,
  isPointInsideStaticColliderXZ,
  surfaceHeightAtXZ,
} from './geo';
import type { DrivingSurface, WeatherType } from './types';

export type PuddleSurfaceGroup = 'asphalt' | 'cobblestone' | 'earth';

export interface PuddleCell {
  cx: number;
  cz: number;
  active: boolean;
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  yawRad: number;
  pitchRad: number;
  rollRad: number;
  appearThreshold: number;
  depthScale: number;
  surface: DrivingSurface;
  surfaceGroup: PuddleSurfaceGroup;
  seed: number;
}

export interface PuddleSurfaceAppearance {
  tintHex: string;
  opacityScale: number;
  roughness: number;
  splashPrimaryHex: string;
  splashSecondaryHex: string;
}

export interface PuddleQueryResult {
  inPuddle: boolean;
  puddleFill01: number;
  puddleRadiusM: number;
  surfaceGroup: PuddleSurfaceGroup;
  groundY: number;
  puddleY: number;
  cell: PuddleCell | null;
}

export interface PuddleSplashParams {
  active: boolean;
  intensity01: number;
  count: number;
  particleSize: number;
  upVelocity: number;
  outVelocity: number;
  lifeSec: number;
  cooldownSec: number;
  audioIntensity: number;
  primaryColorHex: string;
  secondaryColorHex: string;
}

export const PUDDLE_CELL_SIZE_M = 8;
export const PUDDLE_MIN_RAIN_THRESHOLD = 0.08;
export const PUDDLE_WET_TRIGGER_LEVEL = 0.06;

const _slopeTmp = { pitch: 0, roll: 0 };

function hashCell2D(cx: number, cz: number, salt: number): number {
  let h = (Math.imul(cx, 374761393) + Math.imul(cz, 668265263) + Math.imul(salt, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function classifyPuddleSurface(surface: DrivingSurface): PuddleSurfaceGroup {
  if (surface === 'cobblestone') return 'cobblestone';
  if (surface === 'grass' || surface === 'offroad') return 'earth';
  return 'asphalt';
}

export function getPuddleSurfaceAppearance(group: PuddleSurfaceGroup): PuddleSurfaceAppearance {
  switch (group) {
    case 'cobblestone':
      return {
        tintHex: '#506678',
        opacityScale: 0.78,
        roughness: 0.1,
        splashPrimaryHex: '#e0f2fe',
        splashSecondaryHex: '#cbd5e1',
      };
    case 'earth':
      return {
        tintHex: '#575038',
        opacityScale: 0.86,
        roughness: 0.18,
        splashPrimaryHex: '#d6d0be',
        splashSecondaryHex: '#b8b197',
      };
    case 'asphalt':
    default:
      return {
        tintHex: '#2b4258',
        opacityScale: 0.86,
        roughness: 0.05,
        splashPrimaryHex: '#e0f2fe',
        splashSecondaryHex: '#bae6fd',
      };
  }
}

export function getInitialWetnessForWeather(weather: WeatherType): number {
  if (weather === 'storm') return 0.96;
  if (weather === 'rain') return 0.84;
  return 0;
}

export function stepPuddleWetness(
  currentWetness01: number,
  rainAmount: number,
  dtSec: number
): number {
  const safeWet = Number.isFinite(currentWetness01) ? Math.max(0, Math.min(1, currentWetness01)) : 0;
  const safeDt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
  const safeRain = Number.isFinite(rainAmount) ? Math.max(0, Math.min(1, rainAmount)) : 0;
  if (safeDt <= 0) return safeWet;

  if (safeRain > PUDDLE_MIN_RAIN_THRESHOLD) {
    const targetWet = Math.min(1, 0.45 + safeRain * 0.55);
    const fillRate = 0.24 * (0.45 + safeRain * 0.85);
    if (safeWet < targetWet) {
      return Math.min(targetWet, safeWet + fillRate * safeDt);
    }
    return Math.max(targetWet, safeWet - 0.02 * safeDt);
  }

  return Math.max(0, safeWet - 0.028 * safeDt);
}

export function computePuddleCandidateAtCell(cx: number, cz: number): PuddleCell {
  const spawnRoll = hashCell2D(cx, cz, 1);
  const emptyCell: PuddleCell = {
    cx,
    cz,
    active: false,
    x: (cx + 0.5) * PUDDLE_CELL_SIZE_M,
    y: 0,
    z: (cz + 0.5) * PUDDLE_CELL_SIZE_M,
    rx: 0,
    rz: 0,
    yawRad: 0,
    pitchRad: 0,
    rollRad: 0,
    appearThreshold: 1,
    depthScale: 0,
    surface: 'asphalt_urban',
    surfaceGroup: 'asphalt',
    seed: spawnRoll,
  };

  if (spawnRoll > 0.72) {
    return emptyCell;
  }

  const jx = (hashCell2D(cx, cz, 2) - 0.5) * (PUDDLE_CELL_SIZE_M * 0.58);
  const jz = (hashCell2D(cx, cz, 3) - 0.5) * (PUDDLE_CELL_SIZE_M * 0.58);
  const x = (cx + 0.5) * PUDDLE_CELL_SIZE_M + jx;
  const z = (cz + 0.5) * PUDDLE_CELL_SIZE_M + jz;

  if (!isInsideUrbanBoundsXZ(x, z, 6)) {
    return emptyCell;
  }

  const water = getWaterStateAtXZ(x, z);
  if (water.inChannel || water.inWater) {
    return emptyCell;
  }

  const surface = getSurfaceAtXZ(x, z);
  const surfaceGroup = classifyPuddleSurface(surface);

  let rx = 1.15 + hashCell2D(cx, cz, 4) * 1.45;
  let rz = rx * (0.76 + hashCell2D(cx, cz, 5) * 0.48);
  if (surfaceGroup === 'asphalt') {
    rx *= 1.12;
    rz *= 1.08;
  } else if (surfaceGroup === 'earth') {
    rx *= 0.96;
    rz *= 0.96;
  }

  const maxR = Math.max(rx, rz);
  if (isPointInsideStaticColliderXZ(x, z, maxR * 0.72, 0.3)) {
    return emptyCell;
  }

  const yawRad = hashCell2D(cx, cz, 6) * Math.PI;
  getTerrainSlopeXZInPlace(x, z, yawRad, _slopeTmp);
  if (Math.hypot(_slopeTmp.pitch, _slopeTmp.roll) > 0.16) {
    return emptyCell;
  }

  const baseY = surfaceHeightAtXZ(x, z);
  const fitsHeightAtRadius = (testRx: number, testRz: number): boolean => {
    const rimX = testRx * 0.72;
    const rimZ = testRz * 0.72;
    const probes: Array<[number, number]> = [
      [x + rimX, z],
      [x - rimX, z],
      [x, z + rimZ],
      [x, z - rimZ],
    ];
    for (let i = 0; i < probes.length; i++) {
      const [px, pz] = probes[i];
      if (getWaterStateAtXZ(px, pz).inChannel) return false;
      if (Math.abs(surfaceHeightAtXZ(px, pz) - baseY) > 0.045) return false;
    }
    return true;
  };

  if (!fitsHeightAtRadius(rx, rz)) {
    rx *= 0.62;
    rz *= 0.62;
    if (rx < 0.78 || rz < 0.72 || !fitsHeightAtRadius(rx, rz)) {
      return emptyCell;
    }
  }

  const appearThreshold = 0.08 + hashCell2D(cx, cz, 7) * 0.42;
  const depthScale = 0.72 + hashCell2D(cx, cz, 8) * 0.28;

  return {
    cx,
    cz,
    active: true,
    x,
    y: baseY + 0.024,
    z,
    rx,
    rz,
    yawRad,
    pitchRad: _slopeTmp.pitch,
    rollRad: _slopeTmp.roll,
    appearThreshold,
    depthScale,
    surface,
    surfaceGroup,
    seed: hashCell2D(cx, cz, 9),
  };
}

export function getPuddleFill01(cell: PuddleCell, wetness01: number): number {
  if (!cell.active) return 0;
  if (wetness01 <= cell.appearThreshold) return 0;
  const denom = Math.max(0.15, 1 - cell.appearThreshold);
  return Math.max(0, Math.min(1, (wetness01 - cell.appearThreshold) / denom));
}

export function isPointInsidePuddleCellXZ(
  cell: PuddleCell,
  x: number,
  z: number,
  wetness01: number
): { hit: boolean; fill01: number } {
  const fill01 = getPuddleFill01(cell, wetness01);
  if (fill01 <= PUDDLE_WET_TRIGGER_LEVEL) {
    return { hit: false, fill01: 0 };
  }
  const scale = 0.42 + 0.58 * Math.sqrt(fill01);
  const effRx = cell.rx * scale;
  const effRz = cell.rz * scale;
  if (effRx <= 0.1 || effRz <= 0.1) {
    return { hit: false, fill01: 0 };
  }

  const dx = x - cell.x;
  const dz = z - cell.z;
  const cosY = Math.cos(cell.yawRad);
  const sinY = Math.sin(cell.yawRad);
  const lx = dx * cosY + dz * sinY;
  const lz = -dx * sinY + dz * cosY;
  const normSq = (lx * lx) / (effRx * effRx) + (lz * lz) / (effRz * effRz);
  return {
    hit: normSq <= 1.0,
    fill01,
  };
}

export function queryPuddleAtXZ(
  x: number,
  z: number,
  wetness01: number,
  getCell: (cx: number, cz: number) => PuddleCell
): PuddleQueryResult {
  const baseCx = Math.floor(x / PUDDLE_CELL_SIZE_M);
  const baseCz = Math.floor(z / PUDDLE_CELL_SIZE_M);

  for (let oz = -1; oz <= 1; oz++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cell = getCell(baseCx + ox, baseCz + oz);
      if (!cell.active) continue;
      const { hit, fill01 } = isPointInsidePuddleCellXZ(cell, x, z, wetness01);
      if (hit) {
        const scale = 0.42 + 0.58 * Math.sqrt(fill01);
        const puddleRadiusM = Math.sqrt(cell.rx * cell.rz) * scale * cell.depthScale;
        return {
          inPuddle: true,
          puddleFill01: fill01,
          puddleRadiusM,
          surfaceGroup: cell.surfaceGroup,
          groundY: cell.y - 0.024,
          puddleY: cell.y,
          cell,
        };
      }
    }
  }

  return {
    inPuddle: false,
    puddleFill01: 0,
    puddleRadiusM: 0,
    surfaceGroup: 'asphalt',
    groundY: 0,
    puddleY: 0,
    cell: null,
  };
}

export function computePuddleSplashParams(
  speedMs: number,
  isVehicle: boolean,
  puddleFill01: number,
  surfaceGroup: PuddleSurfaceGroup,
  isMoto = false,
  puddleRadiusM = 1.65
): PuddleSplashParams {
  const absSpeed = Number.isFinite(speedMs) ? Math.abs(speedMs) : 0;
  const fill = Math.max(0, Math.min(1, puddleFill01));
  const minSpeed = isVehicle ? 1.35 : 1.05;
  const appearance = getPuddleSurfaceAppearance(surfaceGroup);

  if (absSpeed < minSpeed || fill <= PUDDLE_WET_TRIGGER_LEVEL) {
    return {
      active: false,
      intensity01: 0,
      count: 0,
      particleSize: 0,
      upVelocity: 0,
      outVelocity: 0,
      lifeSec: 0,
      cooldownSec: 0.25,
      audioIntensity: 0,
      primaryColorHex: appearance.splashPrimaryHex,
      secondaryColorHex: appearance.splashSecondaryHex,
    };
  }

  const maxRefSpeed = isVehicle ? 28.0 : 6.8;
  const speed01 = Math.max(0, Math.min(1, (absSpeed - minSpeed) / (maxRefSpeed - minSpeed)));
  const fillScale = 0.52 + 0.48 * fill;
  const clampedRadius = Number.isFinite(puddleRadiusM)
    ? Math.max(0.35, Math.min(3.5, puddleRadiusM))
    : 1.65;
  const size01 = Math.max(0, Math.min(1, (clampedRadius - 0.55) / (2.8 - 0.55)));
  const sizeScale = 0.45 + 0.75 * size01;
  const speedCurve = 0.12 + 0.88 * Math.pow(speed01, 0.82);
  const intensity01 = Math.max(0.06, Math.min(1, speedCurve * fillScale * sizeScale * 0.85));

  if (isVehicle) {
    const motoFactor = isMoto ? 0.84 : 1.0;
    const particleSize = (0.38 + intensity01 * 1.28) * motoFactor;
    const count = Math.max(1, Math.round((1.5 + intensity01 * 8.0) * motoFactor));
    const upVelocity = 1.25 + intensity01 * 4.95;
    const outVelocity = 1.0 + intensity01 * 4.65;
    const lifeSec = 0.24 + intensity01 * 0.36;
    const cooldownSec = 0.165 - intensity01 * 0.115;
    const audioIntensity = (0.2 + intensity01 * 0.78) * motoFactor;
    return {
      active: true,
      intensity01,
      count,
      particleSize,
      upVelocity,
      outVelocity,
      lifeSec,
      cooldownSec,
      audioIntensity,
      primaryColorHex: appearance.splashPrimaryHex,
      secondaryColorHex: appearance.splashSecondaryHex,
    };
  }

  const particleSize = 0.32 + intensity01 * 0.48;
  const count = Math.max(1, Math.round(1.5 + intensity01 * 3.2));
  const upVelocity = 0.85 + intensity01 * 1.5;
  const outVelocity = 0.62 + intensity01 * 1.38;
  const lifeSec = 0.22 + intensity01 * 0.18;
  const cooldownSec = 0.26 - intensity01 * 0.12;
  const audioIntensity = 0.14 + intensity01 * 0.32;

  return {
    active: true,
    intensity01,
    count,
    particleSize,
    upVelocity,
    outVelocity,
    lifeSec,
    cooldownSec,
    audioIntensity,
    primaryColorHex: appearance.splashPrimaryHex,
    secondaryColorHex: appearance.splashSecondaryHex,
  };
}

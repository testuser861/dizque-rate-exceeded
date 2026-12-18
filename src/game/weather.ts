import type { WeatherState, WeatherType } from './types';

export const WEATHER_LABELS: Record<WeatherType, string> = {
  clear: 'Despejado · Sol del Valle',
  rain: 'Lluvia · Brisa de Aburrá',
  storm: 'Tormenta Eléctrica',
  fog: 'Neblina de Montaña',
  night: 'Noche en Caldas',
};

const WEATHER_ORDER: WeatherType[] = ['clear', 'rain', 'storm', 'fog', 'night'];
const AUTO_WEATHER_ORDER: WeatherType[] = ['clear', 'rain', 'storm', 'fog'];

const AUTO_WEATHER_WEIGHTS: Record<'clear' | 'rain' | 'storm' | 'fog', number> = {
  clear: 56,
  fog: 24,
  rain: 6.5,
  storm: 3.5,
};

export function getWeatherDurationSec(
  kind: WeatherType,
  rng: () => number = Math.random
): number {
  switch (kind) {
    case 'clear':
      return 120 + rng() * 55; // Long sunny Andean days (2 - 3 min)
    case 'night':
      return 75 + rng() * 35;
    case 'fog':
      return 38 + rng() * 20;
    case 'rain':
      return 26 + rng() * 18;
    case 'storm':
      return 20 + rng() * 14;
  }
}

export function pickRandomNextWeather(
  current: WeatherType,
  rng: () => number = Math.random
): WeatherType {
  const candidates = AUTO_WEATHER_ORDER.filter((w) => w !== current) as Array<
    'clear' | 'rain' | 'storm' | 'fog'
  >;
  let totalWeight = 0;
  for (let i = 0; i < candidates.length; i++) {
    totalWeight += AUTO_WEATHER_WEIGHTS[candidates[i]];
  }
  let roll = rng() * totalWeight;
  for (let i = 0; i < candidates.length; i++) {
    roll -= AUTO_WEATHER_WEIGHTS[candidates[i]];
    if (roll <= 0) {
      return candidates[i];
    }
  }
  return candidates[0];
}

export function createInitialWeather(): WeatherState {
  return {
    current: 'clear',
    next: 'clear',
    blend: 1,
    cycleTimer: 130,
    lightningFlash: 0,
    nextLightningDelay: 6,
  };
}

export function cycleWeather(w: WeatherState): WeatherState {
  const base = w.next;
  const idx = WEATHER_ORDER.indexOf(base);
  const next = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
  return {
    ...w,
    current: base,
    next,
    blend: base === next ? 1 : 0,
    cycleTimer: getWeatherDurationSec(next),
    lightningFlash: next === 'storm' ? 0.85 : 0,
    nextLightningDelay: 4.5,
  };
}

export function stepWeather(
  w: WeatherState,
  dt: number,
  rng: () => number = Math.random
): { thunderTriggered: boolean } {
  let thunderTriggered = false;

  if (w.current !== w.next) {
    w.blend = Math.min(1, w.blend + dt * 0.85);
    if (w.blend >= 1) {
      w.current = w.next;
    }
  } else {
    w.cycleTimer -= dt;
    if (w.cycleTimer <= 0) {
      const next = pickRandomNextWeather(w.current, rng);
      w.next = next;
      w.blend = 0;
      w.cycleTimer = getWeatherDurationSec(next, rng);
    }
  }

  if (w.lightningFlash > 0) {
    w.lightningFlash = Math.max(0, w.lightningFlash - dt * 2.6);
  }

  if (w.current === 'storm' || w.next === 'storm') {
    w.nextLightningDelay -= dt;
    if (w.nextLightningDelay <= 0) {
      w.lightningFlash = 0.9 + rng() * 0.35;
      w.nextLightningDelay = 4.5 + rng() * 7.5;
      thunderTriggered = true;
    }
  }

  return { thunderTriggered };
}

export function getWeatherModifiers(w: WeatherState): {
  gripMultiplier: number;
  headlightsOn: boolean;
  visibility: number;
} {
  const active = w.blend > 0.5 ? w.next : w.current;
  switch (active) {
    case 'clear':
      return { gripMultiplier: 1.0, headlightsOn: false, visibility: 1.0 };
    case 'rain':
      return { gripMultiplier: 0.78, headlightsOn: true, visibility: 0.72 };
    case 'storm':
      return { gripMultiplier: 0.68, headlightsOn: true, visibility: 0.54 };
    case 'fog':
      return { gripMultiplier: 0.88, headlightsOn: true, visibility: 0.48 };
    case 'night':
      return { gripMultiplier: 0.96, headlightsOn: true, visibility: 0.64 };
  }
}

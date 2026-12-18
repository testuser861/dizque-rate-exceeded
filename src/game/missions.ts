import { findNearestRoadNodeXZ, findShortestRoadPath, haversineMeters } from './geo';
import type { CaldasPlace, LatLng, PlayerState, SideMission } from './types';

interface MissionTemplate {
  id: string;
  title: string;
  pickupXZ: [number, number];
  targetXZ: [number, number];
  defaultPickupName: string;
  defaultTargetName: string;
  rewardCash: number;
  timeLimitSec: number;
}

const TEMPLATES: MissionTemplate[] = [
  {
    id: 'mis-taxi-express',
    title: 'Taxi Express a La Inmaculada',
    pickupXZ: [6, -34],
    targetXZ: [-310, -490],
    defaultPickupName: 'Parque Principal · Calle 129 Sur',
    defaultTargetName: 'Parroquia La Inmaculada Concepción',
    rewardCash: 350,
    timeLimitSec: 110,
  },
  {
    id: 'mis-unidad-deportiva',
    title: 'Envío Urgente al Estadio',
    pickupXZ: [72, -12],
    targetXZ: [330, 270],
    defaultPickupName: 'Alcaldía de Caldas',
    defaultTargetName: 'Estadio Luis Fernando Montoya',
    rewardCash: 450,
    timeLimitSec: 115,
  },
  {
    id: 'mis-escuela-arte',
    title: 'Ruta a La Locería y Cristo Rey',
    pickupXZ: [-36, 12],
    targetXZ: [-315, 65],
    defaultPickupName: 'Catedral · Carrera 50',
    defaultTargetName: 'Escuela de Arte · Sector Occidental',
    rewardCash: 420,
    timeLimitSec: 95,
  },
  {
    id: 'mis-biblioteca-sur',
    title: 'Carrera hacia la Biblioteca',
    pickupXZ: [32, 38],
    targetXZ: [24, 198],
    defaultPickupName: 'Calle 130 Sur · Centro',
    defaultTargetName: 'Biblioteca Pública Municipal',
    rewardCash: 320,
    timeLimitSec: 85,
  },
  {
    id: 'mis-carrusel-ronda',
    title: 'Ronda del Carrusel',
    pickupXZ: [-36, -120],
    targetXZ: [-120, 229],
    defaultPickupName: 'Carrera 50 · Calle 128 Sur',
    defaultTargetName: 'Parque El Carrusel',
    rewardCash: 390,
    timeLimitSec: 100,
  },
];

export function buildMissionsFromAnchors(places: CaldasPlace[]): SideMission[] {
  return TEMPLATES.map((tpl) => {
    const pNode = findNearestRoadNodeXZ(tpl.pickupXZ[0], tpl.pickupXZ[1], 1);
    const tNode = findNearestRoadNodeXZ(tpl.targetXZ[0], tpl.targetXZ[1], 1);

    // Match real nearby Caldas place name if close to target
    let targetName = tpl.defaultTargetName;
    if (places.length > 0 && tNode) {
      let bestP: CaldasPlace | null = null;
      let bestD = 95;
      for (const pl of places) {
        const d = haversineMeters(tNode, pl);
        if (d < bestD) {
          bestD = d;
          bestP = pl;
        }
      }
      if (bestP) targetName = bestP.name;
    }

    const pickupLat = pNode?.lat ?? 6.09215;
    const pickupLng = pNode?.lng ?? -75.6356;
    const targetLat = tNode?.lat ?? 6.095;
    const targetLng = tNode?.lng ?? -75.635;

    return {
      id: tpl.id,
      title: tpl.title,
      pickupName: tpl.defaultPickupName,
      targetName,
      pickupLat,
      pickupLng,
      targetLat,
      targetLng,
      rewardCash: tpl.rewardCash,
      timeLimitSec: tpl.timeLimitSec,
      timeLeftSec: tpl.timeLimitSec,
      status: 'available',
      stage: 'to_target',
      routePath: [],
    };
  });
}

export function activateMission(
  mission: SideMission,
  allMissions: SideMission[],
  routePath: LatLng[]
): void {
  for (const m of allMissions) {
    if (m.status === 'active') {
      m.status = 'available';
      m.timeLeftSec = m.timeLimitSec;
      m.routePath = [];
    }
  }
  mission.status = 'active';
  mission.stage = 'to_target';
  mission.timeLeftSec = mission.timeLimitSec;
  mission.routePath = routePath;
}

export function findNearestAvailableMission(
  player: PlayerState,
  missions: SideMission[]
): SideMission | null {
  let best: SideMission | null = null;
  let bestDist = 34;
  for (const m of missions) {
    if (m.status !== 'available') continue;
    const d = haversineMeters(player, { lat: m.pickupLat, lng: m.pickupLng });
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

export function consumeRouteProgress(routePath: LatLng[], pos: LatLng): LatLng[] {
  if (routePath.length <= 2) return routePath;
  let closestIdx = 0;
  let closestDist = Infinity;
  for (let i = 0; i < routePath.length - 1; i++) {
    const d = haversineMeters(pos, routePath[i]);
    if (d < closestDist) {
      closestDist = d;
      closestIdx = i;
    }
  }
  const remaining = routePath.slice(Math.max(0, closestIdx));
  if (remaining.length >= 2) {
    remaining[0] = { lat: pos.lat, lng: pos.lng };
  }
  return remaining;
}

export function stepActiveMission(
  missions: SideMission[],
  player: PlayerState,
  dt: number
): { completedMission: SideMission | null; failedMission: SideMission | null } {
  const active = missions.find((m) => m.status === 'active');
  if (!active) return { completedMission: null, failedMission: null };

  active.timeLeftSec = Math.max(0, active.timeLeftSec - dt);
  if (active.timeLeftSec <= 0) {
    active.status = 'available';
    active.timeLeftSec = active.timeLimitSec;
    active.routePath = [];
    return { completedMission: null, failedMission: active };
  }

  const dest: LatLng =
    active.stage === 'to_pickup'
      ? { lat: active.pickupLat, lng: active.pickupLng }
      : { lat: active.targetLat, lng: active.targetLng };

  if (active.routePath.length >= 2) {
    active.routePath = consumeRouteProgress(active.routePath, player);
  } else {
    active.routePath = findShortestRoadPath(player, dest);
  }

  if (haversineMeters(player, dest) <= 24) {
    if (active.stage === 'to_pickup') {
      active.stage = 'to_target';
      active.routePath = findShortestRoadPath(player, {
        lat: active.targetLat,
        lng: active.targetLng,
      });
    } else {
      active.status = 'completed';
      active.routePath = [];
      player.cash += active.rewardCash;
      return { completedMission: active, failedMission: null };
    }
  }

  return { completedMission: null, failedMission: null };
}

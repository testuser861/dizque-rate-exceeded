import { CALDAS_ROAD_SEGMENTS, latToZ, lngToX } from './geo';
import type { CustomWaypoint, PlayerState, SideMission, Vehicle } from './types';

export function renderRadarMinimap(
  ctx: CanvasRenderingContext2D,
  size: number,
  player: PlayerState,
  vehicles: Vehicle[],
  missions: SideMission[],
  customWaypoint: CustomWaypoint | null
): void {
  const half = size * 0.5;
  const radius = half - 2;
  const radiusSq = radius * radius;
  const scale = size / 240; // ~240m radar view radius

  ctx.clearRect(0, 0, size, size);

  ctx.save();
  ctx.beginPath();
  ctx.arc(half, half, radius, 0, Math.PI * 2);
  ctx.clip();

  // Dark radar background
  ctx.fillStyle = '#0d141d';
  ctx.fillRect(0, 0, size, size);

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);

  // Batch Caldas road network into 2 single path strokes (secondary + main) instead of 90+ strokes!
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = Math.max(1.5, 11.2 * scale * 0.55);
  ctx.beginPath();
  for (let i = 0; i < CALDAS_ROAD_SEGMENTS.length; i++) {
    const seg = CALDAS_ROAD_SEGMENTS[i];
    if (seg.isMain) continue;
    ctx.moveTo(half + (seg.ax - px) * scale, half + (seg.az - pz) * scale);
    ctx.lineTo(half + (seg.bx - px) * scale, half + (seg.bz - pz) * scale);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(226, 232, 240, 0.34)';
  ctx.lineWidth = Math.max(1.5, 13.8 * scale * 0.55);
  ctx.beginPath();
  for (let i = 0; i < CALDAS_ROAD_SEGMENTS.length; i++) {
    const seg = CALDAS_ROAD_SEGMENTS[i];
    if (!seg.isMain) continue;
    ctx.moveTo(half + (seg.ax - px) * scale, half + (seg.az - pz) * scale);
    ctx.lineTo(half + (seg.bx - px) * scale, half + (seg.bz - pz) * scale);
  }
  ctx.stroke();

  // Draw active route polyline
  let activeMission: SideMission | undefined;
  for (let i = 0; i < missions.length; i++) {
    if (missions[i].status === 'active') {
      activeMission = missions[i];
      break;
    }
  }
  const routePts = activeMission ? activeMission.routePath : customWaypoint?.routePath;
  if (routePts && routePts.length >= 2) {
    ctx.strokeStyle = activeMission ? '#10b981' : '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let i = 0; i < routePts.length; i++) {
      const rx = half + (lngToX(routePts[i].lng) - px) * scale;
      const ry = half + (latToZ(routePts[i].lat) - pz) * scale;
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    }
    ctx.stroke();
  }

  // Draw mission markers
  const clampR = radius - 6;
  for (let i = 0; i < missions.length; i++) {
    const m = missions[i];
    if (m.status === 'completed') continue;
    const isTarget = m.status === 'active';
    const mx = lngToX(isTarget ? m.targetLng : m.pickupLng);
    const mz = latToZ(isTarget ? m.targetLat : m.pickupLat);
    const rx = half + (mx - px) * scale;
    const ry = half + (mz - pz) * scale;
    const dx = rx - half;
    const dy = ry - half;
    const d = Math.hypot(dx, dy);
    const drawX = d > clampR ? half + (dx / d) * clampR : rx;
    const drawY = d > clampR ? half + (dy / d) * clampR : ry;

    ctx.fillStyle = isTarget ? '#10b981' : '#f59e0b';
    ctx.beginPath();
    ctx.arc(drawX, drawY, isTarget ? 4.2 : 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Custom GPS waypoint
  if (customWaypoint) {
    const rx = half + (lngToX(customWaypoint.lng) - px) * scale;
    const ry = half + (latToZ(customWaypoint.lat) - pz) * scale;
    const dx = rx - half;
    const dy = ry - half;
    const d = Math.hypot(dx, dy);
    const drawX = d > clampR ? half + (dx / d) * clampR : rx;
    const drawY = d > clampR ? half + (dy / d) * clampR : ry;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(drawX, drawY, 4.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Vehicles on radar
  const flash = Math.floor(performance.now() / 160) % 2 === 0;
  ctx.fillStyle = 'rgba(248, 250, 252, 0.52)';
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.occupiedBy === 'player' || v.hp <= 0) continue;
    const rx = half + (lngToX(v.lng) - px) * scale;
    const ry = half + (latToZ(v.lat) - pz) * scale;
    const dx = rx - half;
    const dy = ry - half;
    if (dx * dx + dy * dy > radiusSq) continue;

    if (v.kind === 'police' && v.sirenOn) {
      ctx.fillStyle = flash ? '#ef4444' : '#3b82f6';
      ctx.beginPath();
      ctx.arc(rx, ry, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(248, 250, 252, 0.52)';
    } else {
      ctx.fillRect(rx - 1.5, ry - 1.5, 3, 3);
    }
  }

  // Player directional arrow
  ctx.save();
  ctx.translate(half, half);
  ctx.rotate(player.heading);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#0b0f14';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(6.5, 0);
  ctx.lineTo(-4.5, 4.2);
  ctx.lineTo(-2.2, 0);
  ctx.lineTo(-4.5, -4.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.restore();

  // Outer radar ring border
  ctx.strokeStyle =
    player.wantedLevel > 0
      ? flash
        ? 'rgba(239, 68, 68, 0.9)'
        : 'rgba(59, 130, 246, 0.9)'
      : 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(half, half, radius, 0, Math.PI * 2);
  ctx.stroke();
}

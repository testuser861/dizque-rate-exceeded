import React, { useEffect, useRef } from 'react';
import { latToZ, lngToX } from '../game/geo';
import {
  ATLAS_MIN_X,
  ATLAS_MIN_Z,
  ATLAS_PX_PER_M,
  getOfflineCaldasAtlas,
} from '../game/offlineMapRenderer';
import type { CustomWaypoint, LatLng, PlayerState, SideMission, Vehicle } from '../game/types';

export interface CaldasrottenMinimapLiveState {
  player: PlayerState;
  vehicles: Vehicle[];
  missions: SideMission[];
  customWaypoint: CustomWaypoint | null;
  cameraYaw: number;
  timeSec: number;
}

interface CaldasrottenMinimapProps {
  liveStateRef: React.MutableRefObject<CaldasrottenMinimapLiveState>;
  onOpenFullMap: () => void;
}

/**
 * 100% Custom Offline Caldasrotten Rectangular Tactical Minimap.
 * Renders the exact same 1:1 Caldas vector atlas as the 3D world with zero external map APIs or watermarks.
 * Optimized for zero per-frame layout reflows and zero temporary object allocations.
 */
export const CaldasrottenMinimap: React.FC<CaldasrottenMinimapProps> = ({
  liveStateRef,
  onOpenFullMap,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    let rafId = 0;
    let lastDrawMs = 0;
    const atlas = getOfflineCaldasAtlas('tactical');

    let cssW = canvas.clientWidth || 252;
    let cssH = canvas.clientHeight || 154;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncCanvasSize = () => {
      const nextW = canvas.clientWidth;
      const nextH = canvas.clientHeight;
      if (nextW >= 20 && nextH >= 20) {
        cssW = nextW;
        cssH = nextH;
      }
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };
    syncCanvasSize();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncCanvasSize);
      ro.observe(canvas);
    }

    const drawRoute = (
      path: LatLng[],
      stroke: string,
      halo: string,
      pxWorld: number,
      pzWorld: number,
      cx: number,
      cy: number,
      pxPerM: number
    ) => {
      if (path.length < 2) return;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < path.length; i++) {
        const pt = path[i];
        const rx = cx + (lngToX(pt.lng) - pxWorld) * pxPerM;
        const ry = cy + (latToZ(pt.lat) - pzWorld) * pxPerM;
        if (i === 0) ctx.moveTo(rx, ry);
        else ctx.lineTo(rx, ry);
      }
      ctx.strokeStyle = halo;
      ctx.lineWidth = 5.5;
      ctx.stroke();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.8;
      ctx.stroke();
      ctx.restore();
    };

    const drawFrame = (nowMs: number) => {
      rafId = requestAnimationFrame(drawFrame);
      if (document.hidden) return;
      if (nowMs - lastDrawMs < 33) return; // Smooth 30Hz tactical HUD refresh
      lastDrawMs = nowMs;

      if (cssW < 20 || cssH < 20) return;

      const { player, vehicles, missions, customWaypoint, timeSec } = liveStateRef.current;
      const pxWorld = lngToX(player.lng);
      const pzWorld = latToZ(player.lat);

      // Dynamic speed zoom: ~1.05 px/m on foot, zooms out gently when driving fast
      const speedRatio = Math.min(1, Math.abs(player.speed) / 34);
      const pxPerM = (cssW < 190 ? 0.78 : 1.05) * (1 - speedRatio * 0.28);

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Base dark slate background
      ctx.fillStyle = '#0f141c';
      ctx.fillRect(0, 0, cssW, cssH);

      const cx = cssW * 0.5;
      const cy = cssH * 0.54;

      // 2. Draw 1:1 Offline Caldas Vector Atlas centered on player (North-up)
      const atlasPx = (pxWorld - ATLAS_MIN_X) * ATLAS_PX_PER_M;
      const atlasPy = (pzWorld - ATLAS_MIN_Z) * ATLAS_PX_PER_M;
      const scale = pxPerM / ATLAS_PX_PER_M;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.drawImage(atlas, -atlasPx, -atlasPy);
      ctx.restore();

      let activeMission: SideMission | null = null;
      for (let i = 0; i < missions.length; i++) {
        if (missions[i].status === 'active') {
          activeMission = missions[i];
          break;
        }
      }

      // 3. Draw active GPS / mission route
      if (activeMission && activeMission.routePath.length >= 2) {
        drawRoute(
          activeMission.routePath,
          '#34d399',
          'rgba(6, 78, 59, 0.85)',
          pxWorld,
          pzWorld,
          cx,
          cy,
          pxPerM
        );
      }
      if (customWaypoint && customWaypoint.routePath.length >= 2) {
        drawRoute(
          customWaypoint.routePath,
          '#a855f7',
          'rgba(59, 7, 100, 0.85)',
          pxWorld,
          pzWorld,
          cx,
          cy,
          pxPerM
        );
      }

      // 3b. Fixed Crime Area Circle (anchored to incident coordinates, never follows player)
      const policeFlash = Math.floor(timeSec * 6) % 2 === 0;
      if (
        player.wantedLevel > 0 &&
        player.crimeLat !== null &&
        player.crimeLng !== null &&
        player.crimeRadiusM > 0
      ) {
        const crimeX = cx + (lngToX(player.crimeLng) - pxWorld) * pxPerM;
        const crimeY = cy + (latToZ(player.crimeLat) - pzWorld) * pxPerM;
        const radiusPx = Math.max(12, player.crimeRadiusM * pxPerM);
        const isPassive = player.wantedState === 'passive';

        ctx.save();
        ctx.beginPath();
        ctx.arc(crimeX, crimeY, radiusPx, 0, Math.PI * 2);
        ctx.fillStyle = isPassive
          ? 'rgba(56, 189, 248, 0.14)'
          : policeFlash
          ? 'rgba(59, 130, 246, 0.15)'
          : 'rgba(239, 68, 68, 0.15)';
        ctx.fill();

        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = isPassive
          ? 'rgba(56, 189, 248, 0.8)'
          : policeFlash
          ? 'rgba(96, 165, 250, 0.85)'
          : 'rgba(248, 113, 113, 0.85)';
        ctx.stroke();
        ctx.setLineDash([]);

        if (crimeX >= -8 && crimeX <= cssW + 8 && crimeY >= -8 && crimeY <= cssH + 8) {
          ctx.beginPath();
          ctx.arc(crimeX, crimeY, 2.8, 0, Math.PI * 2);
          ctx.fillStyle = isPassive ? '#38bdf8' : '#f87171';
          ctx.fill();
        }
        ctx.restore();
      }

      // 4. Draw vehicles & police radar cones (zero temporary allocations)
      const maxXCull = cssW + 36;
      const maxYCull = cssH + 36;
      const coneDist = Math.max(18, 44 * pxPerM);
      const isPassiveWanted = player.wantedState === 'passive';

      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i];
        if (v.occupiedBy === 'player' || v.hp <= 0) continue;
        const vx = cx + (lngToX(v.lng) - pxWorld) * pxPerM;
        if (vx < -36 || vx > maxXCull) continue;
        const vy = cy + (latToZ(v.lat) - pzWorld) * pxPerM;
        if (vy < -36 || vy > maxYCull) continue;

        if (v.kind === 'police') {
          if (player.wantedLevel > 0) {
            ctx.save();
            ctx.translate(vx, vy);
            ctx.rotate(v.heading);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, coneDist, -0.95, 0.95);
            ctx.closePath();
            ctx.fillStyle = isPassiveWanted
              ? 'rgba(56, 189, 248, 0.25)'
              : policeFlash
              ? 'rgba(59, 130, 246, 0.34)'
              : 'rgba(239, 68, 68, 0.34)';
            ctx.fill();
            ctx.restore();
          }
          ctx.beginPath();
          ctx.arc(vx, vy, 3.3, 0, Math.PI * 2);
          ctx.fillStyle =
            player.wantedLevel > 0 && isPassiveWanted
              ? '#38bdf8'
              : policeFlash
              ? '#3b82f6'
              : '#ef4444';
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = '#0a0f18';
          ctx.stroke();
        } else {
          ctx.fillStyle = v.kind === 'taxi' ? '#facc15' : 'rgba(203, 213, 225, 0.65)';
          ctx.fillRect(vx - 1.8, vy - 1.8, 3.6, 3.6);
        }
      }

      // 5. Edge-clamped mission blips & GPS target markers
      const pad = 11;
      const maxEdgeX = cssW - pad;
      const maxEdgeY = cssH - pad;

      ctx.font = '900 7.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (let i = 0; i < missions.length; i++) {
        const m = missions[i];
        if (m.status === 'completed') continue;
        const isTarget = m.status === 'active';
        const lat = isTarget && m.stage === 'to_target' ? m.targetLat : m.pickupLat;
        const lng = isTarget && m.stage === 'to_target' ? m.targetLng : m.pickupLng;
        const rawX = cx + (lngToX(lng) - pxWorld) * pxPerM;
        const rawY = cy + (latToZ(lat) - pzWorld) * pxPerM;
        const bx = rawX < pad ? pad : rawX > maxEdgeX ? maxEdgeX : rawX;
        const by = rawY < pad ? pad : rawY > maxEdgeY ? maxEdgeY : rawY;

        ctx.beginPath();
        ctx.arc(bx, by, isTarget ? 6 : 5.2, 0, Math.PI * 2);
        ctx.fillStyle = isTarget ? '#10b981' : '#f59e0b';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#090d14';
        ctx.stroke();

        ctx.fillStyle = '#090d14';
        ctx.fillText(isTarget ? '★' : 'M', bx, by + 0.4);
      }

      if (customWaypoint) {
        const rawX = cx + (lngToX(customWaypoint.lng) - pxWorld) * pxPerM;
        const rawY = cy + (latToZ(customWaypoint.lat) - pzWorld) * pxPerM;
        const bx = rawX < pad ? pad : rawX > maxEdgeX ? maxEdgeX : rawX;
        const by = rawY < pad ? pad : rawY > maxEdgeY ? maxEdgeY : rawY;
        ctx.beginPath();
        ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#a855f7';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }

      // 6. Player Caldasrotten Navigation Arrow at center
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(player.heading);
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-5.5, -5.2);
      ctx.lineTo(-2.5, 0);
      ctx.lineTo(-5.5, 5.2);
      ctx.closePath();
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#090d14';
      ctx.stroke();
      ctx.restore();

      // 7. Caldasrotten North Badge at top rim
      ctx.beginPath();
      ctx.arc(cx, 10, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = '#090d14';
      ctx.fill();
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 8.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', cx, 10.5);

      // 8. Subtle wanted-level border glow
      if (player.wantedLevel > 0) {
        ctx.strokeStyle = isPassiveWanted
          ? 'rgba(56, 189, 248, 0.68)'
          : policeFlash
          ? 'rgba(59, 130, 246, 0.72)'
          : 'rgba(239, 68, 68, 0.72)';
        ctx.lineWidth = 3;
        ctx.strokeRect(1.5, 1.5, cssW - 3, cssH - 3);
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [liveStateRef]);

  return (
    <div
      className="relative w-[252px] h-[154px] rounded-sm overflow-hidden border-2 border-[#0b1018] shadow-[0_6px_22px_rgba(0,0,0,0.72)] select-none pointer-events-auto group"
      style={{ backgroundColor: '#0f141c' }}
    >
      <canvas ref={canvasRef} className="w-full h-full block" />

      {/* Subtle corner tactical frame */}
      <div className="pointer-events-none absolute inset-0 border border-white/15" />

      {/* Clickable button to open full-screen 1:1 Offline Menu Map */}
      <button
        type="button"
        tabIndex={-1}
        onClick={(e) => {
          e.currentTarget.blur();
          onOpenFullMap();
        }}
        className="absolute inset-0 cursor-pointer bg-transparent"
        aria-label="Abrir Mapa Táctico 1:1 de Caldas"
        title="Abrir Mapa Táctico 1:1 de Caldas (G)"
      >
        <span className="sr-only">Abrir Mapa 1:1</span>
      </button>
    </div>
  );
};

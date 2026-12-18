import * as THREE from 'three';
import { latToZ, lngToX, surfaceHeightAtXZ } from '../game/geo';
import type { Vehicle } from '../game/types';

interface StaticDecalEntry {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  scale: number;
}

interface VehicleDecalEntry {
  vehicleId: string;
  localX: number;
  localY: number;
  localZ: number;
  localQx: number;
  localQy: number;
  localQz: number;
  localQw: number;
  scale: number;
}

interface TracerEntry {
  active: boolean;
  life: number;
  maxLife: number;
  sx: number;
  sy: number;
  sz: number;
  ex: number;
  ey: number;
  ez: number;
}

export interface BulletDecalPool3D {
  addWorldDecal: (x: number, y: number, z: number, nx: number, ny: number, nz: number, scale?: number) => void;
  addVehicleDecal: (
    vehicleId: string,
    localX: number,
    localY: number,
    localZ: number,
    localNx: number,
    localNy: number,
    localNz: number,
    scale?: number
  ) => void;
  spawnTracer: (sx: number, sy: number, sz: number, ex: number, ey: number, ez: number) => void;
  stepAndSync: (dt: number, vehicles: ReadonlyArray<Vehicle>) => void;
  reset: () => void;
  dispose: () => void;
}

function makeBulletHoleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);

  // Outer radial scorch & dust halo
  const halo = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  halo.addColorStop(0, 'rgba(10, 10, 12, 0.96)');
  halo.addColorStop(0.32, 'rgba(24, 24, 27, 0.85)');
  halo.addColorStop(0.6, 'rgba(63, 63, 70, 0.42)');
  halo.addColorStop(1, 'rgba(30, 30, 35, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(32, 32, 30, 0, Math.PI * 2);
  ctx.fill();

  // Sharp inner bullet crater
  ctx.fillStyle = '#050608';
  ctx.beginPath();
  ctx.arc(32, 32, 9.5, 0, Math.PI * 2);
  ctx.fill();

  // Subtle fractured rim highlights
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.45)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 + 0.25;
    ctx.beginPath();
    ctx.moveTo(32 + Math.cos(ang) * 9, 32 + Math.sin(ang) * 9);
    ctx.lineTo(32 + Math.cos(ang) * 18, 32 + Math.sin(ang) * 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const _zAxis = new THREE.Vector3(0, 0, 1);
const _upFallback = new THREE.Vector3(0, 1, 0);
const _normVec = new THREE.Vector3();
const _quatScratch = new THREE.Quaternion();
const _rollQuatScratch = new THREE.Quaternion();
const _vehQuatScratch = new THREE.Quaternion();
const _eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');
const _posScratch = new THREE.Vector3();
const _scaleScratch = new THREE.Vector3();
const _matScratch = new THREE.Matrix4();
const _midScratch = new THREE.Vector3();
const _dirScratch = new THREE.Vector3();

/**
 * Pooled InstancedMesh bullet-hole decals (world-static + moving-vehicle-attached)
 * plus pooled glowing tracer streaks for crisp zero-GC third-person gunfire feedback.
 */
export function createBulletDecalPool3D(scene: THREE.Scene): BulletDecalPool3D {
  const MAX_WORLD_DECALS = 128;
  const MAX_VEH_DECALS = 64;
  const MAX_TRACERS = 16;

  const holeTex = makeBulletHoleTexture();
  const quadGeo = new THREE.PlaneGeometry(0.24, 0.24);
  const decalMat = new THREE.MeshBasicMaterial({
    map: holeTex,
    transparent: true,
    alphaTest: 0.08,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });

  const worldInst = new THREE.InstancedMesh(quadGeo, decalMat, MAX_WORLD_DECALS);
  worldInst.frustumCulled = false;
  worldInst.count = 0;
  scene.add(worldInst);

  const vehInst = new THREE.InstancedMesh(quadGeo, decalMat, MAX_VEH_DECALS);
  vehInst.frustumCulled = false;
  vehInst.count = 0;
  scene.add(vehInst);

  const tracerGeo = new THREE.BoxGeometry(0.025, 0.025, 1);
  const tracerMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const tracerInst = new THREE.InstancedMesh(tracerGeo, tracerMat, MAX_TRACERS);
  tracerInst.frustumCulled = false;
  tracerInst.count = 0;
  scene.add(tracerInst);

  const worldDecals: StaticDecalEntry[] = [];
  let worldHead = 0;
  let worldDirty = false;

  const vehDecals: VehicleDecalEntry[] = [];
  let vehHead = 0;
  const vehMap = new Map<string, Vehicle>();

  const tracers: TracerEntry[] = Array.from({ length: MAX_TRACERS }, () => ({
    active: false,
    life: 0,
    maxLife: 0.08,
    sx: 0,
    sy: 0,
    sz: 0,
    ex: 0,
    ey: 0,
    ez: 0,
  }));
  let tracerHead = 0;
  let activeTracerSlots = 0;

  const orientToNormal = (nx: number, ny: number, nz: number, rollAngle: number): THREE.Quaternion => {
    _normVec.set(nx, ny, nz).normalize();
    if (_normVec.z < -0.999) {
      _quatScratch.setFromAxisAngle(_upFallback, Math.PI);
    } else {
      _quatScratch.setFromUnitVectors(_zAxis, _normVec);
    }
    _rollQuatScratch.setFromAxisAngle(_zAxis, rollAngle);
    _quatScratch.multiply(_rollQuatScratch);
    return _quatScratch;
  };

  const addWorldDecal = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    scale = 1.0
  ) => {
    const q = orientToNormal(nx, ny, nz, (worldHead * 1.7) % (Math.PI * 2));
    const entry: StaticDecalEntry = {
      x: x + nx * 0.015,
      y: y + ny * 0.015,
      z: z + nz * 0.015,
      qx: q.x,
      qy: q.y,
      qz: q.z,
      qw: q.w,
      scale,
    };
    if (worldDecals.length < MAX_WORLD_DECALS) {
      worldDecals.push(entry);
    } else {
      worldDecals[worldHead] = entry;
    }
    worldHead = (worldHead + 1) % MAX_WORLD_DECALS;
    worldDirty = true;
  };

  let vehDecalsDirty = false;
  let lastVehPoseMap = new Map<
    string,
    { lat: number; lng: number; h: number; r: number; p: number; s: number }
  >();

  const addVehicleDecal = (
    vehicleId: string,
    localX: number,
    localY: number,
    localZ: number,
    localNx: number,
    localNy: number,
    localNz: number,
    scale = 0.92
  ) => {
    const q = orientToNormal(localNx, localNy, localNz, (vehHead * 1.3) % (Math.PI * 2));
    const entry: VehicleDecalEntry = {
      vehicleId,
      localX: localX + localNx * 0.022,
      localY: localY + localNy * 0.022,
      localZ: localZ + localNz * 0.022,
      localQx: q.x,
      localQy: q.y,
      localQz: q.z,
      localQw: q.w,
      scale,
    };
    if (vehDecals.length < MAX_VEH_DECALS) {
      vehDecals.push(entry);
    } else {
      vehDecals[vehHead] = entry;
    }
    vehHead = (vehHead + 1) % MAX_VEH_DECALS;
    vehDecalsDirty = true;
  };

  const spawnTracer = (
    sx: number,
    sy: number,
    sz: number,
    ex: number,
    ey: number,
    ez: number
  ) => {
    const t = tracers[tracerHead];
    if (!t.active) activeTracerSlots++;
    t.active = true;
    t.life = 0.075;
    t.maxLife = 0.075;
    t.sx = sx;
    t.sy = sy;
    t.sz = sz;
    t.ex = ex;
    t.ey = ey;
    t.ez = ez;
    tracerHead = (tracerHead + 1) % MAX_TRACERS;
  };

  const stepAndSync = (dt: number, vehicles: ReadonlyArray<Vehicle>) => {
    if (worldDirty) {
      worldDirty = false;
      for (let i = 0; i < worldDecals.length; i++) {
        const d = worldDecals[i];
        _posScratch.set(d.x, d.y, d.z);
        _quatScratch.set(d.qx, d.qy, d.qz, d.qw);
        _scaleScratch.set(d.scale, d.scale, d.scale);
        _matScratch.compose(_posScratch, _quatScratch, _scaleScratch);
        worldInst.setMatrixAt(i, _matScratch);
      }
      worldInst.count = worldDecals.length;
      worldInst.instanceMatrix.needsUpdate = true;
    }

    if (vehDecals.length > 0) {
      vehMap.clear();
      for (let i = 0; i < vehicles.length; i++) {
        vehMap.set(vehicles[i].id, vehicles[i]);
      }
      let anyVehChanged = vehDecalsDirty;
      if (!anyVehChanged) {
        for (let i = 0; i < vehDecals.length; i++) {
          const id = vehDecals[i].vehicleId;
          const v = vehMap.get(id);
          const prev = lastVehPoseMap.get(id);
          if (!v) {
            if (prev) {
              anyVehChanged = true;
              break;
            }
            continue;
          }
          const r = v.rollAngle ?? 0;
          const s = v.suspOffset ?? 0;
          if (
            !prev ||
            prev.lat !== v.lat ||
            prev.lng !== v.lng ||
            prev.h !== v.heading ||
            prev.r !== r ||
            prev.p !== v.pitchImpulse ||
            prev.s !== s
          ) {
            anyVehChanged = true;
            break;
          }
        }
      }

      if (anyVehChanged) {
        vehDecalsDirty = false;
        lastVehPoseMap.clear();
        let activeVehCount = 0;
        for (let i = 0; i < vehDecals.length; i++) {
          const d = vehDecals[i];
          const v = vehMap.get(d.vehicleId);
          if (!v) continue;
          const vx = lngToX(v.lng);
          const vz = latToZ(v.lat);
          const susp = v.suspOffset ?? 0;
          const roll = v.rollAngle ?? 0;
          const vgy = surfaceHeightAtXZ(vx, vz) + susp;

          if (!lastVehPoseMap.has(v.id)) {
            lastVehPoseMap.set(v.id, {
              lat: v.lat,
              lng: v.lng,
              h: v.heading,
              r: roll,
              p: v.pitchImpulse,
              s: susp,
            });
          }

          _eulerScratch.set(roll, -v.heading, v.pitchImpulse, 'YXZ');
          _vehQuatScratch.setFromEuler(_eulerScratch);

          _posScratch.set(d.localX, d.localY, d.localZ).applyQuaternion(_vehQuatScratch);
          _posScratch.x += vx;
          _posScratch.y += vgy;
          _posScratch.z += vz;

          _quatScratch.set(d.localQx, d.localQy, d.localQz, d.localQw);
          _quatScratch.premultiply(_vehQuatScratch);

          _scaleScratch.set(d.scale, d.scale, d.scale);
          _matScratch.compose(_posScratch, _quatScratch, _scaleScratch);
          vehInst.setMatrixAt(activeVehCount++, _matScratch);
        }
        vehInst.count = activeVehCount;
        vehInst.instanceMatrix.needsUpdate = true;
      }
    } else if (vehInst.count !== 0) {
      vehInst.count = 0;
      lastVehPoseMap.clear();
    }

    if (activeTracerSlots > 0 || tracerInst.count !== 0) {
      let activeTracerCount = 0;
      for (let i = 0; i < MAX_TRACERS; i++) {
        const tr = tracers[i];
        if (!tr.active) continue;
        tr.life -= dt;
        if (tr.life <= 0) {
          tr.active = false;
          activeTracerSlots--;
          continue;
        }
        const prog = tr.life / tr.maxLife;
        _midScratch.set(
          (tr.sx + tr.ex) * 0.5,
          (tr.sy + tr.ey) * 0.5,
          (tr.sz + tr.ez) * 0.5
        );
        _dirScratch.set(tr.ex - tr.sx, tr.ey - tr.sy, tr.ez - tr.sz);
        const len = _dirScratch.length();
        if (len < 0.1) continue;
        _dirScratch.divideScalar(len);
        _quatScratch.setFromUnitVectors(_zAxis, _dirScratch);
        _scaleScratch.set(0.8 + prog * 0.6, 0.8 + prog * 0.6, len);
        _matScratch.compose(_midScratch, _quatScratch, _scaleScratch);
        tracerInst.setMatrixAt(activeTracerCount++, _matScratch);
      }
      tracerInst.count = activeTracerCount;
      if (activeTracerCount > 0) {
        tracerInst.instanceMatrix.needsUpdate = true;
      }
    }
  };

  const reset = () => {
    worldDecals.length = 0;
    worldHead = 0;
    worldInst.count = 0;
    worldDirty = false;
    vehDecals.length = 0;
    vehHead = 0;
    vehInst.count = 0;
    for (const tr of tracers) tr.active = false;
    activeTracerSlots = 0;
    tracerInst.count = 0;
  };

  const dispose = () => {
    scene.remove(worldInst, vehInst, tracerInst);
    quadGeo.dispose();
    decalMat.dispose();
    holeTex.dispose();
    tracerGeo.dispose();
    tracerMat.dispose();
  };

  return {
    addWorldDecal,
    addVehicleDecal,
    spawnTracer,
    stepAndSync,
    reset,
    dispose,
  };
}

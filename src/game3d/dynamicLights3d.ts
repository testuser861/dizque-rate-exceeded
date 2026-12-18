import * as THREE from 'three';
import {
  DYNAMIC_LIGHT_POOL_SIZE,
  EXPLOSION_LIGHT_DURATION_SEC,
  MOLOTOV_IMPACT_LIGHT_DURATION_SEC,
  MUZZLE_FLASH_LIGHT_DURATION_SEC,
  allocateDynamicLightsInPlace,
  computeExplosionLightParams,
  computeFireLightFlicker,
  computeHeldMolotovFlicker,
  computeMuzzleFlashLightIntensity,
  createDynamicLightPoolScratch,
} from '../game/dynamicLightPool';
import { groundHeightAtXZ, latToZ, lngToX, surfaceHeightAtXZ } from '../game/geo';
import type { MolotovFireZone, MolotovProjectile } from '../game/molotov';
import { VEHICLE_FIRE_DURATION_SEC } from '../game/vehicleFireExplosion';
import type { Pedestrian, Vehicle } from '../game/types';

interface TimedFlashEvent {
  active: boolean;
  kind: 'muzzle_player' | 'explosion' | 'molotov_impact';
  x: number;
  y: number;
  z: number;
  ageSec: number;
  durationSec: number;
}

const MAX_TIMED_FLASHES = 18;

/**
 * Pooled zero-allocation dynamic PointLight manager for gunfire flashes, explosions,
 * burning vehicles, Molotov fire pools, flying bottles, and the held Molotov flame.
 * Lights are added once at startup so Three.js NEVER recompiles shaders mid-gameplay.
 */
export class DynamicLightPool3D {
  private lights: THREE.PointLight[] = [];
  private timedFlashes: TimedFlashEvent[] = [];
  private scratch = createDynamicLightPoolScratch(DYNAMIC_LIGHT_POOL_SIZE);

  constructor(private scene: THREE.Scene) {
    for (let i = 0; i < DYNAMIC_LIGHT_POOL_SIZE; i++) {
      const pt = new THREE.PointLight(0xff9933, 0, 20, 1.7);
      pt.castShadow = false;
      this.scene.add(pt);
      this.lights.push(pt);
    }
    for (let i = 0; i < MAX_TIMED_FLASHES; i++) {
      this.timedFlashes.push({
        active: false,
        kind: 'muzzle_player',
        x: 0,
        y: 0,
        z: 0,
        ageSec: 0,
        durationSec: 0.1,
      });
    }
  }

  triggerMuzzleFlash(x: number, y: number, z: number): void {
    this.allocTimedFlash('muzzle_player', x, y, z, MUZZLE_FLASH_LIGHT_DURATION_SEC);
  }

  triggerExplosionFlash(x: number, y: number, z: number): void {
    this.allocTimedFlash('explosion', x, y, z, EXPLOSION_LIGHT_DURATION_SEC);
  }

  triggerMolotovImpactFlash(x: number, y: number, z: number): void {
    this.allocTimedFlash('molotov_impact', x, y, z, MOLOTOV_IMPACT_LIGHT_DURATION_SEC);
  }

  private allocTimedFlash(
    kind: TimedFlashEvent['kind'],
    x: number,
    y: number,
    z: number,
    durationSec: number
  ): void {
    let slot: TimedFlashEvent | null = null;
    for (let i = 0; i < this.timedFlashes.length; i++) {
      if (!this.timedFlashes[i].active) {
        slot = this.timedFlashes[i];
        break;
      }
    }
    if (!slot) {
      slot = this.timedFlashes[0];
      for (let i = 1; i < this.timedFlashes.length; i++) {
        if (this.timedFlashes[i].ageSec > slot.ageSec) {
          slot = this.timedFlashes[i];
        }
      }
    }
    slot.active = true;
    slot.kind = kind;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.ageSec = 0;
    slot.durationSec = durationSec;
  }

  stepAndSync(opts: {
    enabled: boolean;
    dt: number;
    timeSec: number;
    nightAmount: number;
    focusX: number;
    focusY: number;
    focusZ: number;
    vehicles: ReadonlyArray<Vehicle>;
    peds: ReadonlyArray<Pedestrian>;
    molotovZones: ReadonlyArray<MolotovFireZone>;
    molotovProjectiles: ReadonlyArray<MolotovProjectile>;
    heldMolotovFlamePos: THREE.Vector3 | null;
  }): void {
    const dt = Math.max(0, opts.dt);
    // Advance timed flash lifetimes even if dynamic lights are disabled
    for (let i = 0; i < this.timedFlashes.length; i++) {
      const f = this.timedFlashes[i];
      if (!f.active) continue;
      f.ageSec += dt;
      if (f.ageSec >= f.durationSec) {
        f.active = false;
      }
    }

    if (!opts.enabled) {
      for (let i = 0; i < this.lights.length; i++) {
        if (this.lights[i].intensity !== 0) {
          this.lights[i].intensity = 0;
        }
      }
      return;
    }

    const reqs = this.scratch.requests;
    const cap = reqs.length;
    let reqCount = 0;
    const nightBoost = 0.72 + Math.max(0, Math.min(1, opts.nightAmount)) * 0.58;

    const pushReq = (
      x: number,
      y: number,
      z: number,
      r: number,
      g: number,
      b: number,
      intensity: number,
      distance: number,
      priority: number
    ) => {
      if (reqCount >= cap || intensity <= 0.05) return;
      const dst = reqs[reqCount++];
      dst.x = x;
      dst.y = y;
      dst.z = z;
      dst.r = r;
      dst.g = g;
      dst.b = b;
      dst.intensity = intensity;
      dst.distance = distance;
      dst.priority = priority;
    };

    // 1) Timed gunfire, explosion & impact flashes
    for (let i = 0; i < this.timedFlashes.length; i++) {
      const f = this.timedFlashes[i];
      if (!f.active) continue;
      if (f.kind === 'muzzle_player') {
        const intensity = computeMuzzleFlashLightIntensity(
          f.ageSec,
          f.durationSec,
          opts.nightAmount,
          true
        );
        pushReq(f.x, f.y, f.z, 1.0, 0.84, 0.52, intensity, 16, 88);
      } else if (f.kind === 'explosion') {
        const exp = computeExplosionLightParams(f.ageSec, f.durationSec, opts.nightAmount);
        pushReq(f.x, f.y, f.z, exp.r, exp.g, exp.b, exp.intensity, exp.distance, 100);
      } else {
        const u = Math.min(1, f.ageSec / Math.max(0.05, f.durationSec));
        const intensity = 44 * Math.pow(1 - u, 1.45) * nightBoost;
        pushReq(f.x, f.y, f.z, 1.0, 0.62, 0.16, intensity, 22, 74);
      }
    }

    // 2) Active NPC / Police gunfire muzzle flashes
    for (let i = 0; i < opts.peds.length; i++) {
      const ped = opts.peds[i];
      const mf = ped.muzzleFlashTimer ?? 0;
      if (mf <= 0) continue;
      const age = Math.max(0, 0.065 - mf);
      const px = lngToX(ped.lng);
      const pz = latToZ(ped.lat);
      const py = surfaceHeightAtXZ(px, pz) + 1.48;
      const intensity = computeMuzzleFlashLightIntensity(age, 0.065, opts.nightAmount, false);
      pushReq(
        px + Math.cos(ped.heading) * 0.55,
        py,
        pz + Math.sin(ped.heading) * 0.55,
        1.0,
        0.82,
        0.48,
        intensity,
        14,
        78
      );
    }

    // 3) Burning vehicles
    for (let i = 0; i < opts.vehicles.length; i++) {
      const v = opts.vehicles[i];
      if (!v.onFire) continue;
      const vx = lngToX(v.lng);
      const vz = latToZ(v.lat);
      const vy = surfaceHeightAtXZ(vx, vz) + (v.verticalY ?? 0) + 1.15;
      const hoodOff = v.kind === 'moto' ? 0.15 : v.lengthM * 0.24;
      const fx = vx + Math.cos(v.heading) * hoodOff;
      const fz = vz + Math.sin(v.heading) * hoodOff;
      const burnProgress =
        1 - Math.max(0, Math.min(1, (v.fireTimer ?? VEHICLE_FIRE_DURATION_SEC) / VEHICLE_FIRE_DURATION_SEC));
      const baseInt = (24 + burnProgress * 12) * nightBoost;
      const flk = computeFireLightFlicker(opts.timeSec, i * 1.93 + 0.4, baseInt, 1.0);
      pushReq(fx, vy, fz, flk.r, flk.g, flk.b, flk.intensity, 23, 58);
    }

    // 4) Molotov ground fire pools
    for (let i = 0; i < opts.molotovZones.length; i++) {
      const z = opts.molotovZones[i];
      if (!z.active) continue;
      const lifeRatio = z.ageSec / Math.max(0.1, z.maxLifeSec);
      const fade01 = lifeRatio > 0.78 ? Math.max(0, (1 - lifeRatio) / 0.22) : Math.min(1, z.ageSec / 0.25);
      const flk = computeFireLightFlicker(opts.timeSec, z.seed + 2.3, 24 * nightBoost, fade01);
      pushReq(z.x, z.y + 0.95, z.z, flk.r, flk.g, flk.b, flk.intensity, 20, 50);
    }

    // 5) Flying lit Molotov bottle projectiles
    for (let i = 0; i < opts.molotovProjectiles.length; i++) {
      const p = opts.molotovProjectiles[i];
      if (!p.active || p.kind === 'grenade') continue;
      const flk = computeHeldMolotovFlicker(opts.timeSec + i * 1.1, opts.nightAmount);
      pushReq(p.x, p.y + 0.15, p.z, flk.r, flk.g, flk.b, flk.intensity * 1.25, 10, 44);
    }

    // 6) Player held Molotov bottle small cloth wick flame
    if (opts.heldMolotovFlamePos) {
      const held = computeHeldMolotovFlicker(opts.timeSec, opts.nightAmount);
      pushReq(
        opts.heldMolotovFlamePos.x,
        opts.heldMolotovFlamePos.y,
        opts.heldMolotovFlamePos.z,
        held.r,
        held.g,
        held.b,
        held.intensity,
        held.distance,
        42
      );
    }

    allocateDynamicLightsInPlace(
      reqs,
      reqCount,
      opts.focusX,
      opts.focusY,
      opts.focusZ,
      this.scratch.allocated,
      this.scratch.scores,
      this.scratch.pickedIndices
    );

    for (let i = 0; i < this.lights.length; i++) {
      const pt = this.lights[i];
      const slot = this.scratch.allocated[i];
      if (slot && slot.active) {
        pt.position.set(slot.x, slot.y, slot.z);
        pt.color.setRGB(slot.r, slot.g, slot.b);
        pt.intensity = slot.intensity;
        pt.distance = slot.distance;
      } else if (pt.intensity !== 0) {
        pt.intensity = 0;
      }
    }
  }

  reset(): void {
    for (let i = 0; i < this.timedFlashes.length; i++) {
      this.timedFlashes[i].active = false;
    }
    for (let i = 0; i < this.lights.length; i++) {
      this.lights[i].intensity = 0;
    }
  }

  dispose(): void {
    for (let i = 0; i < this.lights.length; i++) {
      this.scene.remove(this.lights[i]);
    }
    this.lights.length = 0;
  }
}

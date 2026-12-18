import * as THREE from 'three';
import { getTerrainSlopeXZInPlace, latToZ, lngToX, surfaceHeightAtXZ } from '../game/geo';
import {
  GRENADE_EXPLOSION_MAX_RADIUS_M,
  MOLOTOV_ARC_SAMPLE_COUNT,
  MOLOTOV_FIRE_RADIUS_M,
  MOLOTOV_MAX_PROJECTILES,
  type MolotovArcPreview,
  type MolotovFireZone,
  type MolotovProjectile,
} from '../game/molotov';
import { VEHICLE_FIRE_DURATION_SEC } from '../game/vehicleFireExplosion';
import type { Vehicle } from '../game/types';

const OUTER_FLAME_CAPACITY = 240;
const INNER_FLAME_CAPACITY = 240;
const GROUND_GLOW_CAPACITY = 32;
const EMBER_CAPACITY = 96;

interface EmberSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
}

function createRadialGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0.0, 'rgba(255, 218, 120, 0.95)');
    grad.addColorStop(0.35, 'rgba(255, 115, 24, 0.72)');
    grad.addColorStop(0.7, 'rgba(220, 50, 8, 0.30)');
    grad.addColorStop(1.0, 'rgba(180, 20, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createAimRingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    // Soft translucent hazard fill
    const fillGrad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    fillGrad.addColorStop(0, 'rgba(251, 146, 60, 0.18)');
    fillGrad.addColorStop(0.75, 'rgba(249, 115, 22, 0.28)');
    fillGrad.addColorStop(0.95, 'rgba(251, 191, 36, 0.68)');
    fillGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = fillGrad;
    ctx.beginPath();
    ctx.arc(64, 64, 60, 0, Math.PI * 2);
    ctx.fill();

    // Crisp outer ring border
    ctx.strokeStyle = 'rgba(254, 215, 170, 0.96)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(64, 64, 57, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface BottleMeshSlot {
  group: THREE.Group;
  molotov: THREE.Group;
  flame: THREE.Mesh;
  grenade: THREE.Group;
}

/**
 * Batched instanced fire VFX for burning vehicles, temporary Molotov fire pools,
 * flying Molotov bottles, and the aiming parabolic trajectory preview.
 */
export class FireFx3D {
  private outerFlameMesh: THREE.InstancedMesh;
  private innerFlameMesh: THREE.InstancedMesh;
  private groundGlowMesh: THREE.InstancedMesh;
  private emberMesh: THREE.InstancedMesh;

  private outerGeo: THREE.BufferGeometry;
  private innerGeo: THREE.BufferGeometry;
  private glowGeo: THREE.BufferGeometry;
  private emberGeo: THREE.BufferGeometry;
  private outerMat: THREE.MeshBasicMaterial;
  private innerMat: THREE.MeshBasicMaterial;
  private glowMat: THREE.MeshBasicMaterial;
  private emberMat: THREE.MeshBasicMaterial;
  private glowTex: THREE.CanvasTexture;

  private bottleGlassGeo: THREE.CylinderGeometry;
  private bottleNeckGeo: THREE.CylinderGeometry;
  private bottleClothGeo: THREE.BoxGeometry;
  private bottleFlameGeo: THREE.ConeGeometry;
  private bottleGlassMat: THREE.MeshStandardMaterial;
  private bottleClothMat: THREE.MeshBasicMaterial;
  private bottleFlameMat: THREE.MeshBasicMaterial;
  private grenadeBodyGeo: THREE.SphereGeometry;
  private grenadeCapGeo: THREE.CylinderGeometry;
  private grenadeSpoonGeo: THREE.BoxGeometry;
  private grenadeOliveMat: THREE.MeshStandardMaterial;
  private grenadeMetalMat: THREE.MeshStandardMaterial;
  private bottleSlots: BottleMeshSlot[] = [];

  private aimDotsMesh: THREE.InstancedMesh;
  private aimDotGeo: THREE.SphereGeometry;
  private aimDotMat: THREE.MeshBasicMaterial;
  private aimRingTex: THREE.CanvasTexture;
  private aimRingGeo: THREE.PlaneGeometry;
  private aimRingMat: THREE.MeshBasicMaterial;
  private aimRingMesh: THREE.Mesh;

  private embers: EmberSlot[] = [];
  private emberCursor = 0;
  private activeEmbers = 0;
  private emberSpawnAcc = 0;

  private dummy = new THREE.Object3D();
  private colorScratch = new THREE.Color();
  private slopeScratch = { pitch: 0, roll: 0 };
  private zeroScaleMat = new THREE.Matrix4().makeScale(0, 0, 0);

  private lastOuterCount = 0;
  private lastInnerCount = 0;
  private lastGlowCount = 0;

  constructor(private scene: THREE.Scene) {
    this.outerGeo = new THREE.ConeGeometry(0.42, 1.48, 6);
    this.outerGeo.translate(0, 0.72, 0);
    this.innerGeo = new THREE.ConeGeometry(0.24, 1.12, 5);
    this.innerGeo.translate(0, 0.56, 0);

    this.outerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.64,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.innerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.outerFlameMesh = new THREE.InstancedMesh(this.outerGeo, this.outerMat, OUTER_FLAME_CAPACITY);
    this.outerFlameMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.outerFlameMesh.frustumCulled = false;
    this.outerFlameMesh.visible = false;

    this.innerFlameMesh = new THREE.InstancedMesh(this.innerGeo, this.innerMat, INNER_FLAME_CAPACITY);
    this.innerFlameMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.innerFlameMesh.frustumCulled = false;
    this.innerFlameMesh.visible = false;

    this.glowTex = createRadialGlowTexture();
    this.glowGeo = new THREE.PlaneGeometry(1, 1);
    this.glowGeo.rotateX(-Math.PI / 2);
    this.glowMat = new THREE.MeshBasicMaterial({
      map: this.glowTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.groundGlowMesh = new THREE.InstancedMesh(this.glowGeo, this.glowMat, GROUND_GLOW_CAPACITY);
    this.groundGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.groundGlowMesh.frustumCulled = false;
    this.groundGlowMesh.visible = false;

    this.emberGeo = new THREE.BoxGeometry(0.085, 0.14, 0.085);
    this.emberMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.emberMesh = new THREE.InstancedMesh(this.emberGeo, this.emberMat, EMBER_CAPACITY);
    this.emberMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.emberMesh.frustumCulled = false;
    this.emberMesh.visible = false;

    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < OUTER_FLAME_CAPACITY; i++) {
      this.outerFlameMesh.setMatrixAt(i, this.zeroScaleMat);
      this.outerFlameMesh.setColorAt(i, white);
    }
    for (let i = 0; i < INNER_FLAME_CAPACITY; i++) {
      this.innerFlameMesh.setMatrixAt(i, this.zeroScaleMat);
      this.innerFlameMesh.setColorAt(i, white);
    }
    for (let i = 0; i < GROUND_GLOW_CAPACITY; i++) {
      this.groundGlowMesh.setMatrixAt(i, this.zeroScaleMat);
      this.groundGlowMesh.setColorAt(i, white);
    }
    for (let i = 0; i < EMBER_CAPACITY; i++) {
      this.emberMesh.setMatrixAt(i, this.zeroScaleMat);
      this.emberMesh.setColorAt(i, white);
      this.embers.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        scale: 1,
      });
    }

    this.scene.add(
      this.outerFlameMesh,
      this.innerFlameMesh,
      this.groundGlowMesh,
      this.emberMesh
    );

    // Pre-allocated flying Molotov bottles
    this.bottleGlassGeo = new THREE.CylinderGeometry(0.052, 0.056, 0.22, 8);
    this.bottleNeckGeo = new THREE.CylinderGeometry(0.022, 0.044, 0.1, 8);
    this.bottleClothGeo = new THREE.BoxGeometry(0.036, 0.085, 0.036);
    this.bottleFlameGeo = new THREE.ConeGeometry(0.048, 0.15, 6);
    this.bottleFlameGeo.translate(0, 0.075, 0);

    this.bottleGlassMat = new THREE.MeshStandardMaterial({
      color: 0x65a30d,
      roughness: 0.18,
      metalness: 0.12,
      emissive: 0x3f2108,
      emissiveIntensity: 0.35,
    });
    this.bottleClothMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
    this.bottleFlameMat = new THREE.MeshBasicMaterial({
      color: 0xffb32c,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.grenadeBodyGeo = new THREE.SphereGeometry(0.082, 10, 8);
    this.grenadeCapGeo = new THREE.CylinderGeometry(0.028, 0.032, 0.048, 8);
    this.grenadeSpoonGeo = new THREE.BoxGeometry(0.024, 0.09, 0.018);
    this.grenadeOliveMat = new THREE.MeshStandardMaterial({
      color: 0x4d6b2b,
      roughness: 0.58,
      metalness: 0.25,
    });
    this.grenadeMetalMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.32,
      metalness: 0.78,
    });

    for (let i = 0; i < MOLOTOV_MAX_PROJECTILES; i++) {
      const group = new THREE.Group();
      const molotov = new THREE.Group();
      const body = new THREE.Mesh(this.bottleGlassGeo, this.bottleGlassMat);
      const neck = new THREE.Mesh(this.bottleNeckGeo, this.bottleGlassMat);
      neck.position.set(0, 0.15, 0);
      const cloth = new THREE.Mesh(this.bottleClothGeo, this.bottleClothMat);
      cloth.position.set(0, 0.21, 0);
      cloth.rotation.z = 0.28;
      const flame = new THREE.Mesh(this.bottleFlameGeo, this.bottleFlameMat);
      flame.position.set(0, 0.24, 0);
      molotov.add(body, neck, cloth, flame);

      const grenade = new THREE.Group();
      const gBody = new THREE.Mesh(this.grenadeBodyGeo, this.grenadeOliveMat);
      gBody.scale.set(0.95, 1.18, 0.95);
      const gCap = new THREE.Mesh(this.grenadeCapGeo, this.grenadeMetalMat);
      gCap.position.set(0, 0.1, 0);
      const gSpoon = new THREE.Mesh(this.grenadeSpoonGeo, this.grenadeMetalMat);
      gSpoon.position.set(0.045, 0.06, 0);
      grenade.add(gBody, gCap, gSpoon);
      grenade.visible = false;

      group.add(molotov, grenade);
      group.visible = false;
      this.scene.add(group);
      this.bottleSlots.push({ group, molotov, flame, grenade });
    }

    // Aim trajectory preview dots + landing ring
    this.aimDotGeo = new THREE.SphereGeometry(0.095, 7, 5);
    this.aimDotMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.aimDotsMesh = new THREE.InstancedMesh(
      this.aimDotGeo,
      this.aimDotMat,
      MOLOTOV_ARC_SAMPLE_COUNT
    );
    this.aimDotsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.aimDotsMesh.frustumCulled = false;
    this.aimDotsMesh.visible = false;
    for (let i = 0; i < MOLOTOV_ARC_SAMPLE_COUNT; i++) {
      this.aimDotsMesh.setMatrixAt(i, this.zeroScaleMat);
      this.aimDotsMesh.setColorAt(i, new THREE.Color(0xffa733));
    }

    this.aimRingTex = createAimRingTexture();
    this.aimRingGeo = new THREE.PlaneGeometry(
      MOLOTOV_FIRE_RADIUS_M * 2,
      MOLOTOV_FIRE_RADIUS_M * 2
    );
    this.aimRingGeo.rotateX(-Math.PI / 2);
    this.aimRingMat = new THREE.MeshBasicMaterial({
      map: this.aimRingTex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.aimRingMesh = new THREE.Mesh(this.aimRingGeo, this.aimRingMat);
    this.aimRingMesh.visible = false;
    this.scene.add(this.aimDotsMesh, this.aimRingMesh);
  }

  private spawnEmber(x: number, y: number, z: number, speedSpread: number, upMin: number, upMax: number, scale: number): void {
    const idx = this.emberCursor;
    this.emberCursor = (this.emberCursor + 1) % EMBER_CAPACITY;
    const slot = this.embers[idx];
    if (!slot.active) this.activeEmbers++;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    const ang = Math.random() * Math.PI * 2;
    const spd = Math.random() * speedSpread;
    slot.vx = Math.cos(ang) * spd;
    slot.vz = Math.sin(ang) * spd;
    slot.vy = upMin + Math.random() * (upMax - upMin);
    slot.maxLife = 0.48 + Math.random() * 0.46;
    slot.life = slot.maxLife;
    slot.scale = scale;
    this.colorScratch.setRGB(1.0, 0.52 + Math.random() * 0.42, 0.08 + Math.random() * 0.16);
    this.emberMesh.setColorAt(idx, this.colorScratch);
    if (this.emberMesh.instanceColor) this.emberMesh.instanceColor.needsUpdate = true;
  }

  spawnExplosionFireburst(x: number, y: number, z: number): void {
    for (let i = 0; i < 24; i++) {
      this.spawnEmber(
        x + (Math.random() - 0.5) * 1.4,
        y + 0.4 + Math.random() * 0.9,
        z + (Math.random() - 0.5) * 1.4,
        8.5,
        3.2,
        10.5,
        1.45 + Math.random() * 0.9
      );
    }
  }

  update(opts: {
    dt: number;
    timeSec: number;
    vehicles: ReadonlyArray<Vehicle>;
    molotovZones: ReadonlyArray<MolotovFireZone>;
    molotovProjectiles: ReadonlyArray<MolotovProjectile>;
    aimPreview: MolotovArcPreview | null;
    playerX: number;
    playerZ: number;
  }): void {
    const dt = Math.max(0, opts.dt);
    const t = opts.timeSec;
    let outerCount = 0;
    let innerCount = 0;
    let glowCount = 0;

    const pushFlame = (
      fx: number,
      fy: number,
      fz: number,
      scaleXZ: number,
      scaleY: number,
      phase: number,
      fade01: number
    ) => {
      if (fade01 <= 0.02) return;
      const swayX = Math.sin(t * 9.8 + phase) * 0.14;
      const swayZ = Math.cos(t * 8.4 + phase * 1.3) * 0.14;
      const pulse = 0.82 + 0.28 * Math.sin(t * 16.5 + phase * 2.1) + 0.12 * Math.cos(t * 24.3 + phase);
      const effY = Math.max(0.12, scaleY * pulse * fade01);
      const effXZ = Math.max(0.12, scaleXZ * (0.9 + 0.16 * Math.cos(t * 13.1 + phase)) * Math.sqrt(fade01));

      if (outerCount < OUTER_FLAME_CAPACITY) {
        this.dummy.position.set(fx, fy, fz);
        this.dummy.rotation.set(swayX, phase + t * 1.6, swayZ);
        this.dummy.scale.set(effXZ * 1.08, effY * 1.05, effXZ * 1.08);
        this.dummy.updateMatrix();
        this.outerFlameMesh.setMatrixAt(outerCount, this.dummy.matrix);
        const orangeMix = 0.5 + 0.5 * Math.sin(t * 14 + phase);
        this.colorScratch.setRGB(0.96, 0.20 + orangeMix * 0.16, 0.02 + orangeMix * 0.03);
        this.outerFlameMesh.setColorAt(outerCount, this.colorScratch);
        outerCount++;
      }

      if (innerCount < INNER_FLAME_CAPACITY) {
        this.dummy.position.set(fx, fy + 0.04, fz);
        this.dummy.rotation.set(-swayX * 0.7, -phase - t * 2.2, -swayZ * 0.7);
        this.dummy.scale.set(effXZ * 0.62, effY * 0.72, effXZ * 0.62);
        this.dummy.updateMatrix();
        this.innerFlameMesh.setMatrixAt(innerCount, this.dummy.matrix);
        const coreMix = 0.5 + 0.5 * Math.cos(t * 19 + phase);
        this.colorScratch.setRGB(1.0, 0.62 + coreMix * 0.22, 0.10 + coreMix * 0.14);
        this.innerFlameMesh.setColorAt(innerCount, this.colorScratch);
        innerCount++;
      }
    };

    const pushGlow = (gx: number, gy: number, gz: number, radiusM: number, intensity01: number, phase: number) => {
      if (glowCount >= GROUND_GLOW_CAPACITY || intensity01 <= 0.02) return;
      getTerrainSlopeXZInPlace(gx, gz, 0, this.slopeScratch);
      this.dummy.position.set(gx, gy + 0.045, gz);
      this.dummy.rotation.set(this.slopeScratch.roll, 0, this.slopeScratch.pitch);
      const pulse = 0.92 + 0.1 * Math.sin(t * 13 + phase);
      const diameter = radiusM * 2.15 * pulse;
      this.dummy.scale.set(diameter, 1, diameter);
      this.dummy.updateMatrix();
      this.groundGlowMesh.setMatrixAt(glowCount, this.dummy.matrix);
      this.colorScratch.setRGB(intensity01, intensity01 * 0.85, intensity01 * 0.7);
      this.groundGlowMesh.setColorAt(glowCount, this.colorScratch);
      glowCount++;
    };

    this.emberSpawnAcc += dt;
    const spawnEmberTick = this.emberSpawnAcc >= 0.045;
    if (spawnEmberTick) {
      this.emberSpawnAcc = 0;
    }

    // 1) Dramatic multi-tongue vehicle fire + ember sparks + ground glow
    for (let i = 0; i < opts.vehicles.length; i++) {
      const v = opts.vehicles[i];
      if (!v.onFire) continue;
      const vx = lngToX(v.lng);
      const vz = latToZ(v.lat);
      if ((vx - opts.playerX) * (vx - opts.playerX) + (vz - opts.playerZ) * (vz - opts.playerZ) > 135 * 135) {
        continue;
      }

      const cosH = Math.cos(v.heading);
      const sinH = Math.sin(v.heading);
      const rightX = -sinH;
      const rightZ = cosH;
      const baseY = surfaceHeightAtXZ(vx, vz) + (v.verticalY ?? 0);
      const burnProgress =
        1 - Math.max(0, Math.min(1, (v.fireTimer ?? VEHICLE_FIRE_DURATION_SEC) / VEHICLE_FIRE_DURATION_SEC));
      const ramp = 0.78 + burnProgress * 0.68;

      if (v.kind === 'moto') {
        // Motorcycle flames erupting from tank, engine, and seat
        pushFlame(vx, baseY + 0.56, vz, 0.9 * ramp, 1.35 * ramp, i * 1.3, 1.0);
        pushFlame(vx + cosH * 0.36, baseY + 0.62, vz + sinH * 0.36, 0.78 * ramp, 1.2 * ramp, i * 2.1 + 1.1, 1.0);
        pushFlame(vx - cosH * 0.32, baseY + 0.68, vz - sinH * 0.32, 0.72 * ramp, 1.05 * ramp, i * 3.1 + 2.2, 1.0);
        pushGlow(vx, baseY, vz, 3.2 * ramp, 0.75, i);
        if (spawnEmberTick) {
          this.spawnEmber(vx, baseY + 0.9, vz, 2.2, 2.8, 5.4, 0.95);
        }
      } else {
        const isChiva = v.kind === 'chiva';
        const hoodX = v.lengthM * 0.33;
        const hoodY = baseY + (isChiva ? 1.32 : v.kind === 'suv' ? 0.96 : 0.82);
        const roofY = baseY + (isChiva ? 2.38 : v.kind === 'suv' ? 1.78 : 1.56);
        const cabX = isChiva ? 0.2 : -0.15;

        // Dense engine bay & hood inferno
        pushFlame(vx + cosH * hoodX, hoodY, vz + sinH * hoodX, 1.35 * ramp, 1.85 * ramp, i * 1.7, 1.0);
        pushFlame(
          vx + cosH * (hoodX * 0.84) + rightX * 0.48,
          hoodY - 0.04,
          vz + sinH * (hoodX * 0.84) + rightZ * 0.48,
          1.08 * ramp,
          1.55 * ramp,
          i * 2.3 + 0.8,
          1.0
        );
        pushFlame(
          vx + cosH * (hoodX * 0.84) - rightX * 0.48,
          hoodY - 0.04,
          vz + sinH * (hoodX * 0.84) - rightZ * 0.48,
          1.08 * ramp,
          1.55 * ramp,
          i * 3.1 + 1.9,
          1.0
        );
        pushFlame(
          vx + cosH * (hoodX * 0.48),
          hoodY + 0.14,
          vz + sinH * (hoodX * 0.48),
          1.15 * ramp,
          1.62 * ramp,
          i * 4.2 + 2.7,
          1.0
        );
        // Side wheel-well & cabin tongues as fire intensifies
        pushFlame(
          vx + cosH * cabX + rightX * 0.72,
          baseY + 0.72,
          vz + sinH * cabX + rightZ * 0.72,
          0.95 * ramp,
          1.25 * ramp,
          i * 5.1 + 0.5,
          0.65 + burnProgress * 0.35
        );
        pushFlame(
          vx + cosH * cabX - rightX * 0.72,
          baseY + 0.72,
          vz + sinH * cabX - rightZ * 0.72,
          0.95 * ramp,
          1.25 * ramp,
          i * 5.7 + 1.4,
          0.65 + burnProgress * 0.35
        );
        pushFlame(
          vx + cosH * cabX,
          roofY - 0.18,
          vz + sinH * cabX,
          1.05 * ramp,
          1.35 * ramp,
          i * 6.3 + 2.1,
          0.45 + burnProgress * 0.55
        );
        if (burnProgress > 0.35) {
          pushFlame(
            vx - cosH * (v.lengthM * 0.3),
            baseY + 0.82,
            vz - sinH * (v.lengthM * 0.3),
            0.9 * ramp,
            1.15 * ramp,
            i * 7.1,
            (burnProgress - 0.35) / 0.65
          );
        }

        pushGlow(vx + cosH * (v.lengthM * 0.14), baseY, vz + sinH * (v.lengthM * 0.14), 4.6 * ramp, 0.88, i);
        if (spawnEmberTick) {
          this.spawnEmber(
            vx + cosH * hoodX + (Math.random() - 0.5) * 0.8,
            hoodY + 0.5,
            vz + sinH * hoodX + (Math.random() - 0.5) * 0.8,
            2.6,
            3.2,
            6.5,
            1.05
          );
        }
      }
    }

    // 2) Molotov temporary ground fire pools
    for (let zi = 0; zi < opts.molotovZones.length; zi++) {
      const zone = opts.molotovZones[zi];
      if (!zone.active) continue;
      if ((zone.x - opts.playerX) * (zone.x - opts.playerX) + (zone.z - opts.playerZ) * (zone.z - opts.playerZ) > 135 * 135) {
        continue;
      }

      const lifeRatio = zone.ageSec / Math.max(0.1, zone.maxLifeSec);
      const growIn = Math.min(1, zone.ageSec / 0.22);
      const taperOut = lifeRatio > 0.78 ? Math.max(0, (1 - lifeRatio) / 0.22) : 1.0;
      const fade01 = growIn * taperOut;

      for (let fi = 0; fi < zone.flames.length; fi++) {
        const fl = zone.flames[fi];
        const fx = zone.x + fl.dx;
        const fz = zone.z + fl.dz;
        const fy = surfaceHeightAtXZ(fx, fz);
        pushFlame(fx, fy, fz, 0.86 * fl.scale, 1.18 * fl.scale, fl.phase, fade01);
      }

      pushGlow(zone.x, zone.y, zone.z, zone.radiusM * 1.15, 0.92 * fade01, zone.seed);
      if (spawnEmberTick && fade01 > 0.25) {
        const rAng = Math.random() * Math.PI * 2;
        const rDist = Math.random() * zone.radiusM * 0.75;
        const ex = zone.x + Math.cos(rAng) * rDist;
        const ez = zone.z + Math.sin(rAng) * rDist;
        this.spawnEmber(ex, surfaceHeightAtXZ(ex, ez) + 0.35, ez, 1.8, 2.2, 4.8, 0.85);
      }
    }

    // Zero out trailing instances from previous frame
    for (let i = outerCount; i < this.lastOuterCount; i++) {
      this.outerFlameMesh.setMatrixAt(i, this.zeroScaleMat);
    }
    for (let i = innerCount; i < this.lastInnerCount; i++) {
      this.innerFlameMesh.setMatrixAt(i, this.zeroScaleMat);
    }
    for (let i = glowCount; i < this.lastGlowCount; i++) {
      this.groundGlowMesh.setMatrixAt(i, this.zeroScaleMat);
    }
    this.lastOuterCount = outerCount;
    this.lastInnerCount = innerCount;
    this.lastGlowCount = glowCount;

    this.outerFlameMesh.visible = outerCount > 0;
    if (outerCount > 0 || this.lastOuterCount > 0) {
      this.outerFlameMesh.instanceMatrix.needsUpdate = true;
      if (this.outerFlameMesh.instanceColor) this.outerFlameMesh.instanceColor.needsUpdate = true;
    }

    this.innerFlameMesh.visible = innerCount > 0;
    if (innerCount > 0 || this.lastInnerCount > 0) {
      this.innerFlameMesh.instanceMatrix.needsUpdate = true;
      if (this.innerFlameMesh.instanceColor) this.innerFlameMesh.instanceColor.needsUpdate = true;
    }

    this.groundGlowMesh.visible = glowCount > 0;
    if (glowCount > 0 || this.lastGlowCount > 0) {
      this.groundGlowMesh.instanceMatrix.needsUpdate = true;
      if (this.groundGlowMesh.instanceColor) this.groundGlowMesh.instanceColor.needsUpdate = true;
    }

    // 3) Rising ember sparks
    if (this.activeEmbers > 0) {
      let dirtyEmber = false;
      for (let i = 0; i < EMBER_CAPACITY; i++) {
        const s = this.embers[i];
        if (!s.active) continue;
        dirtyEmber = true;
        s.life -= dt;
        if (s.life <= 0) {
          s.active = false;
          this.activeEmbers--;
          this.emberMesh.setMatrixAt(i, this.zeroScaleMat);
          continue;
        }
        s.x += s.vx * dt;
        s.z += s.vz * dt;
        s.y += s.vy * dt;
        s.vy += 1.2 * dt; // hot buoyant updraft
        const ratio = s.life / s.maxLife;
        this.dummy.position.set(s.x, s.y, s.z);
        this.dummy.rotation.set(0, 0, 0);
        const sc = s.scale * ratio;
        this.dummy.scale.set(sc, sc * 1.4, sc);
        this.dummy.updateMatrix();
        this.emberMesh.setMatrixAt(i, this.dummy.matrix);
      }
      if (dirtyEmber) {
        this.emberMesh.instanceMatrix.needsUpdate = true;
      }
      this.emberMesh.visible = this.activeEmbers > 0;
    } else if (this.emberMesh.visible) {
      this.emberMesh.visible = false;
    }

    // 4) Flying Molotov bottle & Grenade slots
    for (let i = 0; i < this.bottleSlots.length; i++) {
      const slot = this.bottleSlots[i];
      const p = i < opts.molotovProjectiles.length ? opts.molotovProjectiles[i] : null;
      if (p && p.active) {
        slot.group.visible = true;
        slot.group.position.set(p.x, p.y, p.z);
        slot.group.rotation.set(p.spinX, p.spinY, p.spinZ);
        const isGrenade = p.kind === 'grenade';
        slot.molotov.visible = !isGrenade;
        slot.grenade.visible = isGrenade;
        if (!isGrenade) {
          const flk = 0.85 + 0.32 * Math.sin(t * 28 + i * 2);
          slot.flame.scale.set(flk, 0.9 + 0.35 * Math.cos(t * 33 + i), flk);
        }
      } else if (slot.group.visible) {
        slot.group.visible = false;
      }
    }

    // 5) Parabolic aim trajectory preview dots + impact zone ring
    const preview = opts.aimPreview;
    if (preview && preview.count >= 2) {
      const isGrenadePreview = preview.kind === 'grenade';
      this.aimDotsMesh.visible = true;
      for (let i = 0; i < MOLOTOV_ARC_SAMPLE_COUNT; i++) {
        if (i < preview.count) {
          const pt = preview.points[i];
          const frac = i / Math.max(1, preview.count - 1);
          const pulse = 0.88 + 0.16 * Math.sin(t * 10 - i * 0.45);
          const sc = (0.75 + 0.55 * frac) * pulse;
          this.dummy.position.set(pt.x, pt.y, pt.z);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.set(sc, sc, sc);
          this.dummy.updateMatrix();
          this.aimDotsMesh.setMatrixAt(i, this.dummy.matrix);
          if (isGrenadePreview) {
            this.colorScratch.setRGB(0.54 - frac * 0.18, 0.95 - frac * 0.12, 0.32 - frac * 0.1);
          } else {
            this.colorScratch.setRGB(1.0, 0.72 - frac * 0.25, 0.22 - frac * 0.12);
          }
          this.aimDotsMesh.setColorAt(i, this.colorScratch);
        } else {
          this.aimDotsMesh.setMatrixAt(i, this.zeroScaleMat);
        }
      }
      this.aimDotsMesh.instanceMatrix.needsUpdate = true;
      if (this.aimDotsMesh.instanceColor) this.aimDotsMesh.instanceColor.needsUpdate = true;

      this.aimRingMesh.visible = true;
      const impY = surfaceHeightAtXZ(preview.impactX, preview.impactZ);
      getTerrainSlopeXZInPlace(preview.impactX, preview.impactZ, 0, this.slopeScratch);
      this.aimRingMesh.position.set(preview.impactX, Math.max(preview.impactY, impY) + 0.06, preview.impactZ);
      this.aimRingMesh.rotation.set(this.slopeScratch.roll, t * 0.45, this.slopeScratch.pitch);
      this.aimRingMat.color.setHex(isGrenadePreview ? 0x84cc16 : 0xffffff);
      const radiusRatio = isGrenadePreview
        ? (GRENADE_EXPLOSION_MAX_RADIUS_M * 0.68) / MOLOTOV_FIRE_RADIUS_M
        : 1.0;
      const rPulse = (0.96 + 0.05 * Math.sin(t * 8)) * radiusRatio;
      this.aimRingMesh.scale.set(rPulse, 1, rPulse);
    } else {
      if (this.aimDotsMesh.visible) this.aimDotsMesh.visible = false;
      if (this.aimRingMesh.visible) this.aimRingMesh.visible = false;
    }
  }

  setPrewarmVisibility(active: boolean): void {
    this.outerFlameMesh.visible = active ? true : this.lastOuterCount > 0;
    this.innerFlameMesh.visible = active ? true : this.lastInnerCount > 0;
    this.groundGlowMesh.visible = active ? true : this.lastGlowCount > 0;
    this.emberMesh.visible = active ? true : this.activeEmbers > 0;
    this.aimDotsMesh.visible = active;
    this.aimRingMesh.visible = active;
    if (this.bottleSlots.length > 0) {
      this.bottleSlots[0].group.visible = active;
    }
  }

  reset(): void {
    this.activeEmbers = 0;
    this.lastOuterCount = 0;
    this.lastInnerCount = 0;
    this.lastGlowCount = 0;
    for (let i = 0; i < EMBER_CAPACITY; i++) {
      this.embers[i].active = false;
      this.emberMesh.setMatrixAt(i, this.zeroScaleMat);
    }
    this.outerFlameMesh.visible = false;
    this.innerFlameMesh.visible = false;
    this.groundGlowMesh.visible = false;
    this.emberMesh.visible = false;
    this.aimDotsMesh.visible = false;
    this.aimRingMesh.visible = false;
    for (let i = 0; i < this.bottleSlots.length; i++) {
      this.bottleSlots[i].group.visible = false;
    }
  }

  dispose(): void {
    this.scene.remove(
      this.outerFlameMesh,
      this.innerFlameMesh,
      this.groundGlowMesh,
      this.emberMesh,
      this.aimDotsMesh,
      this.aimRingMesh
    );
    for (let i = 0; i < this.bottleSlots.length; i++) {
      this.scene.remove(this.bottleSlots[i].group);
    }
    this.outerGeo.dispose();
    this.innerGeo.dispose();
    this.glowGeo.dispose();
    this.emberGeo.dispose();
    this.outerMat.dispose();
    this.innerMat.dispose();
    this.glowMat.dispose();
    this.glowTex.dispose();
    this.emberMat.dispose();
    this.bottleGlassGeo.dispose();
    this.bottleNeckGeo.dispose();
    this.bottleClothGeo.dispose();
    this.bottleFlameGeo.dispose();
    this.bottleGlassMat.dispose();
    this.bottleClothMat.dispose();
    this.bottleFlameMat.dispose();
    this.grenadeBodyGeo.dispose();
    this.grenadeCapGeo.dispose();
    this.grenadeSpoonGeo.dispose();
    this.grenadeOliveMat.dispose();
    this.grenadeMetalMat.dispose();
    this.aimDotGeo.dispose();
    this.aimDotMat.dispose();
    this.aimRingGeo.dispose();
    this.aimRingMat.dispose();
    this.aimRingTex.dispose();
  }
}

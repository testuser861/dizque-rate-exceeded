import * as THREE from 'three';
import { groundHeightAtXZ, latToZ, lngToX } from '../game/geo';

export type ParticleKind = 'spark' | 'smoke' | 'blood' | 'skid';

interface ParticleSlot {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: THREE.Color;
}

export class ParticlePool3D {
  private mesh: THREE.InstancedMesh;
  private geo: THREE.BufferGeometry;
  private mat: THREE.MeshBasicMaterial;
  private slots: ParticleSlot[] = [];
  private cursor = 0;
  private activeCount = 0;
  private colorDirty = false;
  private dummy = new THREE.Object3D();
  private zeroScaleMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(private scene: THREE.Scene, private capacity = 280) {
    this.geo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < capacity; i++) {
      this.slots.push({
        active: false,
        kind: 'spark',
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 1,
        color: new THREE.Color(0xffffff),
      });
      this.mesh.setMatrixAt(i, this.zeroScaleMat);
      this.mesh.setColorAt(i, white);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.scene.add(this.mesh);
  }

  spawn(
    lat: number,
    lng: number,
    vx: number,
    vz: number,
    maxLife: number,
    size: number,
    hexColor: string,
    kind: ParticleKind
  ): void {
    const idx = this.cursor;
    const slot = this.slots[idx];
    this.cursor = (this.cursor + 1) % this.capacity;

    if (!slot.active) {
      this.activeCount++;
    }

    const x = lngToX(lng);
    const z = latToZ(lat);
    const gy = groundHeightAtXZ(x, z);
    slot.active = true;
    slot.kind = kind;
    slot.x = x;
    slot.z = z;
    slot.y = kind === 'skid' ? gy + 0.065 : gy + 0.55;
    slot.vx = vx;
    slot.vz = vz;
    slot.vy = kind === 'skid' ? 0 : kind === 'smoke' ? 2.1 + Math.random() * 1.4 : 2.8 + Math.random() * 4.2;
    slot.life = maxLife;
    slot.maxLife = Math.max(0.05, maxLife);
    slot.size = size * 0.45;
    slot.color.set(hexColor);
    this.mesh.setColorAt(idx, slot.color);
    this.colorDirty = true;
    this.mesh.visible = true;
  }

  spawnAtXYZ(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    size: number,
    hexColor: string,
    kind: ParticleKind
  ): void {
    const idx = this.cursor;
    const slot = this.slots[idx];
    this.cursor = (this.cursor + 1) % this.capacity;

    if (!slot.active) {
      this.activeCount++;
    }

    slot.active = true;
    slot.kind = kind;
    slot.x = x;
    slot.z = z;
    slot.y = y;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.life = maxLife;
    slot.maxLife = Math.max(0.05, maxLife);
    slot.size = size * 0.45;
    slot.color.set(hexColor);
    this.mesh.setColorAt(idx, slot.color);
    this.colorDirty = true;
    this.mesh.visible = true;
  }

  spawnGlassBurstXYZ(
    x: number,
    y: number,
    z: number,
    nx = 0,
    nz = 0,
    count = 14
  ): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.6 + Math.random() * 4.4;
      const vx = Math.cos(ang) * spd + nx * (1.5 + Math.random() * 2.2);
      const vz = Math.sin(ang) * spd + nz * (1.5 + Math.random() * 2.2);
      const vy = 0.6 + Math.random() * 3.4;
      const shade = i % 3 === 0 ? '#e0f2fe' : i % 3 === 1 ? '#bae6fd' : '#f8fafc';
      this.spawnAtXYZ(
        x + (Math.random() - 0.5) * 0.25,
        y + (Math.random() - 0.5) * 0.18,
        z + (Math.random() - 0.5) * 0.25,
        vx,
        vy,
        vz,
        0.42 + Math.random() * 0.35,
        0.85 + Math.random() * 0.65,
        shade,
        'spark'
      );
    }
  }

  spawnBurst(
    lat: number,
    lng: number,
    count: number,
    speed: number,
    hexColor: string,
    kind: ParticleKind,
    size = 1.6
  ): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.75) * speed;
      this.spawn(
        lat,
        lng,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd,
        0.35 + Math.random() * 0.35,
        size,
        hexColor,
        kind
      );
    }
  }

  stepAndSync(dt: number): void {
    if (this.activeCount === 0) return;

    const smokeDrag = Math.exp(-1.5 * dt);
    let remaining = this.activeCount;
    let dirty = false;
    for (let i = 0; i < this.capacity; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;
      remaining--;
      dirty = true;
      slot.life -= dt;
      if (slot.life <= 0) {
        slot.active = false;
        this.activeCount--;
        this.mesh.setMatrixAt(i, this.zeroScaleMat);
        if (remaining === 0) break;
        continue;
      }

      if (slot.kind !== 'skid') {
        slot.x += slot.vx * dt;
        slot.z += slot.vz * dt;
        slot.y += slot.vy * dt;
        if (slot.kind === 'smoke') {
          slot.vy += 0.6 * dt;
          slot.vx *= smokeDrag;
          slot.vz *= smokeDrag;
        } else {
          slot.vy -= 14 * dt;
          const gy = groundHeightAtXZ(slot.x, slot.z);
          if (slot.y < gy + 0.1) {
            slot.y = gy + 0.1;
            slot.vy *= -0.35;
          }
        }
      }

      const ratio = slot.life / slot.maxLife;
      const s = slot.kind === 'smoke' ? slot.size * (1.5 - ratio * 0.6) : slot.size * ratio;
      this.dummy.position.set(slot.x, slot.y, slot.z);
      if (slot.kind === 'skid') {
        this.dummy.scale.set(slot.size * 1.4, 0.08, slot.size * 1.4);
      } else {
        this.dummy.scale.set(s, s, s);
      }
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      if (remaining === 0) break;
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.colorDirty && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
      this.colorDirty = false;
    }
    if (this.activeCount === 0) {
      this.mesh.visible = false;
    }
  }

  reset(): void {
    if (this.activeCount === 0) return;
    for (let i = 0; i < this.capacity; i++) {
      this.slots[i].active = false;
      this.mesh.setMatrixAt(i, this.zeroScaleMat);
    }
    this.activeCount = 0;
    this.colorDirty = false;
    this.mesh.visible = false;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  setPrewarmVisibility(active: boolean): void {
    this.mesh.visible = active ? true : this.activeCount > 0;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
  }
}

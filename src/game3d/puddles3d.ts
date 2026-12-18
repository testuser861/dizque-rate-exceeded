import * as THREE from 'three';
import {
  computePuddleCandidateAtCell,
  getPuddleFill01,
  getPuddleSurfaceAppearance,
  PUDDLE_CELL_SIZE_M,
  PUDDLE_WET_TRIGGER_LEVEL,
  queryPuddleAtXZ,
  type PuddleCell,
  type PuddleQueryResult,
} from '../game/puddles';

function createPuddleAlphaTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const half = size * 0.5;
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x - half) / half;
        const ny = (y - half) / half;
        const ang = Math.atan2(ny, nx);
        // Organic non-circular shoreline wobble
        const wobble =
          1 +
          0.11 * Math.sin(ang * 3 + 0.6) +
          0.07 * Math.cos(ang * 5 - 1.1) +
          0.04 * Math.sin(ang * 7 + 2.1);
        const r = Math.hypot(nx, ny) / wobble;
        let alpha = 0;
        if (r < 1.0) {
          const edge = Math.max(0, Math.min(1, (1.0 - r) / 0.24));
          const ripple =
            0.08 * Math.sin(r * 22.0) * (1.0 - r) +
            0.05 * Math.cos(r * 13.0 + ang * 2.0) * (1.0 - r);
          alpha = Math.max(0, Math.min(1, (0.78 + ripple) * edge * edge * (3 - 2 * edge)));
        }
        const idx = (y * size + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class PuddleField3D {
  private mesh: THREE.InstancedMesh;
  private geo: THREE.PlaneGeometry;
  private mat: THREE.MeshStandardMaterial;
  private tex: THREE.CanvasTexture;
  private capacity: number;
  private cellCache = new Map<string, PuddleCell>();
  private dummy = new THREE.Object3D();
  private zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private colorTmp = new THREE.Color();
  private lastCenterCx = Number.NaN;
  private lastCenterCz = Number.NaN;
  private lastWetness = -1;
  private lastActiveCount = 0;

  constructor(private scene: THREE.Scene, isSoftwareGl: boolean) {
    this.capacity = isSoftwareGl ? 140 : 280;
    this.geo = new THREE.PlaneGeometry(2, 2);
    this.geo.rotateX(-Math.PI * 0.5);
    this.tex = createPuddleAlphaTexture();
    this.mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      alphaMap: this.tex,
      transparent: true,
      opacity: 0.88,
      roughness: isSoftwareGl ? 0.14 : 0.06,
      metalness: isSoftwareGl ? 0.22 : 0.36,
      envMapIntensity: isSoftwareGl ? 0.95 : 1.45,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, this.capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;

    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < this.capacity; i++) {
      this.mesh.setMatrixAt(i, this.zeroMat);
      this.mesh.setColorAt(i, white);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.scene.add(this.mesh);
  }

  getCell = (cx: number, cz: number): PuddleCell => {
    const key = `${cx},${cz}`;
    let cell = this.cellCache.get(key);
    if (!cell) {
      if (this.cellCache.size > 4800) {
        this.cellCache.clear();
      }
      cell = computePuddleCandidateAtCell(cx, cz);
      this.cellCache.set(key, cell);
    }
    return cell;
  };

  queryAtXZ(x: number, z: number, wetness01: number): PuddleQueryResult {
    return queryPuddleAtXZ(x, z, wetness01, this.getCell);
  }

  getVisiblePuddleCount(): number {
    return this.lastActiveCount;
  }

  setPrewarmVisibility(active: boolean): void {
    if (active) {
      this.dummy.position.set(0, -18, 0);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(0.5, 1, 0.5);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(0, this.dummy.matrix);
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.visible = true;
    } else {
      this.mesh.setMatrixAt(0, this.zeroMat);
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.visible = this.lastActiveCount > 0;
    }
  }

  update(
    centerX: number,
    centerZ: number,
    wetness01: number,
    rainAmount: number,
    timeSec: number
  ): void {
    if (wetness01 <= PUDDLE_WET_TRIGGER_LEVEL) {
      if (this.mesh.visible || this.lastActiveCount > 0) {
        this.mesh.visible = false;
        this.lastActiveCount = 0;
        this.lastWetness = wetness01;
      }
      return;
    }

    const centerCx = Math.floor(centerX / PUDDLE_CELL_SIZE_M);
    const centerCz = Math.floor(centerZ / PUDDLE_CELL_SIZE_M);
    const movedCell = centerCx !== this.lastCenterCx || centerCz !== this.lastCenterCz;
    const wetChanged = Math.abs(wetness01 - this.lastWetness) >= 0.015;
    if (!movedCell && !wetChanged && this.mesh.visible) {
      // Animate subtle sheen shimmer with rainfall when active
      const shimmer = rainAmount > 0.1 ? 0.04 * Math.sin(timeSec * 4.5) : 0;
      this.mat.opacity = Math.min(0.92, 0.52 + wetness01 * 0.36 + shimmer);
      return;
    }

    this.lastCenterCx = centerCx;
    this.lastCenterCz = centerCz;
    this.lastWetness = wetness01;

    const ringRadius = this.capacity >= 250 ? 10 : 7;
    let count = 0;

    for (let dz = -ringRadius; dz <= ringRadius && count < this.capacity; dz++) {
      for (let dx = -ringRadius; dx <= ringRadius && count < this.capacity; dx++) {
        if (dx * dx + dz * dz > ringRadius * ringRadius + 4) continue;
        const cell = this.getCell(centerCx + dx, centerCz + dz);
        if (!cell.active) continue;
        const fill01 = getPuddleFill01(cell, wetness01);
        if (fill01 <= PUDDLE_WET_TRIGGER_LEVEL) continue;

        const scaleFactor = (0.42 + 0.58 * Math.sqrt(fill01)) * cell.depthScale;
        this.dummy.position.set(cell.x, cell.y, cell.z);
        this.dummy.rotation.set(cell.pitchRad, cell.yawRad, cell.rollRad, 'YXZ');
        this.dummy.scale.set(cell.rx * scaleFactor, 1, cell.rz * scaleFactor);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(count, this.dummy.matrix);

        const app = getPuddleSurfaceAppearance(cell.surfaceGroup);
        this.colorTmp.set(app.tintHex);
        // Slightly deepen color as puddle fills up
        const shade = 0.85 + fill01 * 0.25;
        this.colorTmp.multiplyScalar(shade);
        this.mesh.setColorAt(count, this.colorTmp);
        count++;
      }
    }

    for (let i = count; i < this.lastActiveCount; i++) {
      this.mesh.setMatrixAt(i, this.zeroMat);
    }

    this.lastActiveCount = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    const shimmer = rainAmount > 0.1 ? 0.04 * Math.sin(timeSec * 4.5) : 0;
    this.mat.opacity = Math.min(0.92, 0.52 + wetness01 * 0.36 + shimmer);
    this.mesh.visible = count > 0;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
    this.tex.dispose();
    this.cellCache.clear();
  }
}

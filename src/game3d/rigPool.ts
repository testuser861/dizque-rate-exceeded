import * as THREE from 'three';
import type { Vehicle, VehicleKind } from '../game/types';
import {
  createCharacterGroup,
  createVehicleGroup,
  getSharedAccentMaterial,
  getSharedHairMaterial,
  resetCharacterStandingPose,
  setCharacterLodAndShadow,
  setVehicleLodAndShadow,
  updateVehicleWindowVisuals,
  type CharacterRig,
  type VehicleRig,
} from './models3d';

import { getVehicleChassisSpec } from '../game/vehicleSuspension';

const MAX_POOLED_VEHICLES_PER_KIND = 24;
const MAX_POOLED_CIVILIANS = 44;
const MAX_POOLED_POLICE = 16;

function disposeVehicleRigMaterials(rig: VehicleRig): void {
  rig.bodyMat.dispose();
  rig.glassMat.dispose();
  rig.headlightLenses.dispose();
  rig.taillightMat.dispose();
  rig.taillightGroundMat.dispose();
  rig.sirenRedMat?.dispose();
  rig.sirenBlueMat?.dispose();
}

export class VehicleRigPool {
  private readonly isSoftwareGl: boolean;
  private readonly freeByKind = new Map<VehicleKind, VehicleRig[]>();

  constructor(isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
  }

  acquire(v: Vehicle): VehicleRig {
    const list = this.freeByKind.get(v.kind);
    let rig: VehicleRig | undefined;
    if (list && list.length > 0) {
      rig = list.pop()!;
    }
    if (!rig) {
      return createVehicleGroup(v, this.isSoftwareGl);
    }

    rig.root.visible = true;
    rig.root.rotation.set(0, 0, 0);
    rig.chassisPivot.position.set(0, 0, 0);
    rig.chassisPivot.rotation.set(0, 0, 0);
    rig.wheelsGroup.visible = true;
    rig.wheelsGroup.position.set(0, 0, 0);
    rig.wheelsGroup.rotation.set(0, 0, 0);
    rig.shadowMesh.position.set(0, 0.025, 0);
    rig.shadowMesh.scale.set(v.lengthM * 1.18, 1, v.widthM * 1.35);

    rig.baseColor.set(v.kind === 'police' ? '#f8fafc' : v.color);
    rig.bodyMat.color.copy(rig.baseColor);
    rig.bodyMat.emissive.setHex(0x000000);
    rig.bodyMat.emissiveIntensity = 0;

    rig.glassMat.roughness = 0.08;
    rig.glassMat.opacity = 0.28;

    rig.headlightLenses.emissiveIntensity = 0.4;
    rig.taillightMat.color.setHex(0xdc2626);
    rig.taillightMat.emissive.setHex(0x991b1b);
    rig.taillightMat.emissiveIntensity = 0.45;
    rig.taillightGroundMat.color.setHex(0xe60000);
    rig.taillightGroundMat.opacity = 0;
    for (let i = 0; i < rig.taillightGroundGlows.length; i++) {
      rig.taillightGroundGlows[i].visible = false;
      rig.taillightGroundGlows[i].rotation.set(0, 0, 0);
    }

    if (rig.sirenRedMat) rig.sirenRedMat.emissiveIntensity = 0.2;
    if (rig.sirenBlueMat) rig.sirenBlueMat.emissiveIntensity = 0.2;

    if (rig.accentMeshes.length > 0) {
      const accentMat = getSharedAccentMaterial(
        v.accentColor,
        v.kind === 'chiva' ? 0.4 : 0.35
      );
      for (let i = 0; i < rig.accentMeshes.length; i++) {
        rig.accentMeshes[i].material = accentMat;
      }
    }

    if (rig.hoodPivot) rig.hoodPivot.rotation.z = 0;
    if (rig.trunkPivot) rig.trunkPivot.rotation.z = 0;
    if (rig.driverDoorPivot) rig.driverDoorPivot.rotation.y = 0;
    if (rig.steeringWheel) rig.steeringWheel.rotation.x = 0;
    if (rig.motoForkPivot) rig.motoForkPivot.rotation.set(0, 0, 0);

    const spec = getVehicleChassisSpec(v.kind);
    for (let i = 0; i < rig.wheelHubs.length; i++) {
      const wm = spec.wheels[i];
      if (wm) {
        rig.wheelHubs[i].position.set(wm.x, wm.radius, wm.z);
      }
      rig.wheelHubs[i].rotation.set(0, 0, 0);
    }
    for (let i = 0; i < rig.wheels.length; i++) {
      rig.wheels[i].rotation.z = 0;
    }
    for (let i = 0; i < rig.frontSteerPivots.length; i++) {
      rig.frontSteerPivots[i].rotation.y = 0;
    }

    rig.npcDriverSilhouette.visible = v.occupiedBy === 'npc';
    rig.lastDamageKey = -1;
    rig.lastBrokenWindowMask = -1;
    updateVehicleWindowVisuals(rig, v);
    if (rig.hoodIntactMesh) rig.hoodIntactMesh.visible = true;
    if (rig.hoodDamagedMesh) rig.hoodDamagedMesh.visible = false;
    if (rig.trunkIntactMesh) rig.trunkIntactMesh.visible = true;
    if (rig.trunkDamagedMesh) rig.trunkDamagedMesh.visible = false;
    if (rig.leftDoorIntactMesh) rig.leftDoorIntactMesh.visible = true;
    if (rig.leftDoorDamagedMesh) rig.leftDoorDamagedMesh.visible = false;
    if (rig.leftDoorTrimIntactMesh) rig.leftDoorTrimIntactMesh.visible = true;
    if (rig.leftDoorTrimDamagedMesh) rig.leftDoorTrimDamagedMesh.visible = false;
    if (rig.leftDoorBandIntactMesh) rig.leftDoorBandIntactMesh.visible = true;
    if (rig.leftDoorBandDamagedMesh) rig.leftDoorBandDamagedMesh.visible = false;
    if (rig.rightDoorIntactMesh) rig.rightDoorIntactMesh.visible = true;
    if (rig.rightDoorDamagedMesh) rig.rightDoorDamagedMesh.visible = false;
    if (rig.rightDoorTrimIntactMesh) rig.rightDoorTrimIntactMesh.visible = true;
    if (rig.rightDoorTrimDamagedMesh) rig.rightDoorTrimDamagedMesh.visible = false;
    if (rig.rightDoorBandIntactMesh) rig.rightDoorBandIntactMesh.visible = true;
    if (rig.rightDoorBandDamagedMesh) rig.rightDoorBandDamagedMesh.visible = false;
    rig.lastEmissiveState = -1;
    rig.lastTaillightState = -1;
    rig.tailSmoothIntensity = 0;
    rig.stoppedNpcHold = 0;
    rig.lastLightsActive = false;
    setVehicleLodAndShadow(rig, 0, !this.isSoftwareGl);

    return rig;
  }

  release(rig: VehicleRig): void {
    rig.root.removeFromParent();
    rig.root.visible = false;
    let list = this.freeByKind.get(rig.kind);
    if (!list) {
      list = [];
      this.freeByKind.set(rig.kind, list);
    }
    if (list.length >= MAX_POOLED_VEHICLES_PER_KIND) {
      disposeVehicleRigMaterials(rig);
      return;
    }
    list.push(rig);
  }

  dispose(): void {
    for (const list of this.freeByKind.values()) {
      for (let i = 0; i < list.length; i++) {
        list[i].root.removeFromParent();
        disposeVehicleRigMaterials(list[i]);
      }
    }
    this.freeByKind.clear();
  }
}

export class CharacterRigPool {
  private readonly isSoftwareGl: boolean;
  private readonly freeCivilian: CharacterRig[] = [];
  private readonly freePolice: CharacterRig[] = [];

  constructor(isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
  }

  acquire(opts: {
    shirtColor: string;
    hairColor: string;
    isPolice: boolean;
  }): CharacterRig {
    const list = opts.isPolice ? this.freePolice : this.freeCivilian;
    let rig: CharacterRig | undefined;
    if (list.length > 0) {
      rig = list.pop()!;
    }
    if (!rig) {
      return createCharacterGroup({
        shirtColor: opts.shirtColor,
        hairColor: opts.hairColor,
        isPlayer: false,
        isPolice: opts.isPolice,
        isSoftwareGl: this.isSoftwareGl,
      });
    }

    rig.root.visible = true;
    rig.root.rotation.set(0, 0, 0);
    rig.shirtMat.color.set(opts.shirtColor);
    rig.shirtMat.emissive.setHex(0x000000);
    rig.shirtMat.emissiveIntensity = 0;
    rig.lastEmissiveActive = false;

    if (rig.hairMesh) {
      rig.hairMesh.material = getSharedHairMaterial(opts.hairColor);
    }

    resetCharacterStandingPose(rig);
    setCharacterLodAndShadow(rig, 0, !this.isSoftwareGl);
    return rig;
  }

  release(rig: CharacterRig): void {
    rig.root.removeFromParent();
    rig.root.visible = false;
    const list = rig.isPolice ? this.freePolice : this.freeCivilian;
    const cap = rig.isPolice ? MAX_POOLED_POLICE : MAX_POOLED_CIVILIANS;
    if (list.length >= cap) {
      rig.shirtMat.dispose();
      return;
    }
    list.push(rig);
  }

  dispose(): void {
    for (let i = 0; i < this.freeCivilian.length; i++) {
      this.freeCivilian[i].root.removeFromParent();
      this.freeCivilian[i].shirtMat.dispose();
    }
    for (let i = 0; i < this.freePolice.length; i++) {
      this.freePolice[i].root.removeFromParent();
      this.freePolice[i].shirtMat.dispose();
    }
    this.freeCivilian.length = 0;
    this.freePolice.length = 0;
  }
}

export function disposeActiveVehicleRig(rig: VehicleRig): void {
  rig.root.removeFromParent();
  disposeVehicleRigMaterials(rig);
}

export function disposeActiveCharacterRig(rig: CharacterRig): void {
  rig.root.removeFromParent();
  rig.shirtMat.dispose();
}

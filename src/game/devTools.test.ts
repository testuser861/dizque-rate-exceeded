import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_DEV_VEHICLE_OPTIONS,
  DEV_TELEPORT_SPOTS,
  exitNoclipSafely,
  isDevMenuToggleKey,
  spawnDevPedestriansInFront,
  spawnDevVehicleInFront,
  stepNoclipMovement,
} from './devTools';
import { latToZ, lngToX, surfaceHeightAtXZ } from './geo';
import type { Pedestrian, Vehicle } from './types';
import { createInitialPlayer } from './worldInit';

test('developer menu lists all 6 game vehicles and key ñ/Ñ detection works', () => {
  assert.deepEqual(
    ALL_DEV_VEHICLE_OPTIONS.map((v) => v.kind),
    ['taxi', 'sedan', 'suv', 'police', 'chiva', 'moto']
  );
  assert.ok(DEV_TELEPORT_SPOTS.length >= 4);
  assert.equal(isDevMenuToggleKey('ñ'), true);
  assert.equal(isDevMenuToggleKey('Ñ'), true);
  assert.equal(isDevMenuToggleKey('n'), false);
  assert.equal(isDevMenuToggleKey('Escape'), false);
});

test('spawnDevVehicleInFront spawns every vehicle kind safely ahead and supports autoBoard', () => {
  const player = createInitialPlayer();
  const vehicles: Vehicle[] = [];

  for (let i = 0; i < ALL_DEV_VEHICLE_OPTIONS.length; i++) {
    const kind = ALL_DEV_VEHICLE_OPTIONS[i].kind;
    const spawned = spawnDevVehicleInFront(player, vehicles, kind, i + 1, {
      autoBoard: kind === 'chiva',
    });
    assert.equal(spawned.kind, kind);
    assert.equal(vehicles.includes(spawned), true);
    assert.equal(spawned.hp, spawned.maxHp);
    if (kind === 'chiva') {
      assert.equal(player.vehicleId, spawned.id);
      assert.equal(spawned.occupiedBy, 'player');
    }
  }
});

test('spawnDevPedestriansInFront spawns requested NPC roles cleanly without overlapping player', () => {
  const player = createInitialPlayer();
  const peds: Pedestrian[] = [];
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);

  const spawned = spawnDevPedestriansInFront(player, peds, 'police', 3, 1);
  assert.equal(spawned.length, 3);
  assert.equal(peds.length, 3);
  for (const ped of spawned) {
    assert.equal(ped.role, 'police');
    const dist = Math.hypot(lngToX(ped.lng) - px, latToZ(ped.lat) - pz);
    assert.ok(dist > 2.5, `Expected NPC to spawn in front of player, got dist=${dist.toFixed(2)}`);
  }
});

test('stepNoclipMovement flies freely through 3D space and exitNoclipSafely prevents underground clipping', () => {
  const player = createInitialPlayer();
  const startX = lngToX(player.lng);
  const startZ = latToZ(player.lat);

  stepNoclipMovement(
    player,
    null,
    {
      forward: 1,
      strafe: 0,
      ascend: 1,
      fast: true,
      camYaw: 0,
      camPitch: -0.25,
    },
    0.5
  );

  const movedX = lngToX(player.lng) - startX;
  assert.ok(movedX > 10, `Expected fast noclip forward flight along +X, got ${movedX.toFixed(2)}`);
  assert.ok((player.verticalY ?? 0) > 5, `Expected noclip vertical lift, got ${player.verticalY}`);

  // Simulate dipping below ground while noclip is active, then exiting safely
  const gx = lngToX(player.lng);
  const gz = latToZ(player.lat);
  player.verticalY = -4.5;
  player.verticalVel = -20;
  player.fallTime = 2;
  exitNoclipSafely(player, null);
  assert.equal(player.verticalY, 0);
  assert.equal(player.verticalVel, 0);
  assert.equal(player.fallTime, 0);
  assert.ok(Number.isFinite(surfaceHeightAtXZ(gx, gz)));
});

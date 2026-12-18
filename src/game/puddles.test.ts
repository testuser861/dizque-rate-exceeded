import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPuddleSurface,
  computePuddleCandidateAtCell,
  computePuddleSplashParams,
  getInitialWetnessForWeather,
  getPuddleSurfaceAppearance,
  isPointInsidePuddleCellXZ,
  PUDDLE_CELL_SIZE_M,
  queryPuddleAtXZ,
  stepPuddleWetness,
  type PuddleCell,
} from './puddles';

test('puddle wetness accumulates during rain/storm and evaporates smoothly when dry', () => {
  let wet = getInitialWetnessForWeather('clear');
  assert.equal(wet, 0);

  for (let i = 0; i < 6; i++) {
    wet = stepPuddleWetness(wet, 0.85, 1.0);
  }
  assert.ok(wet > 0.75, `Expected wetness > 0.75 after 6s rain, got ${wet}`);

  const wetPeak = wet;
  for (let i = 0; i < 10; i++) {
    wet = stepPuddleWetness(wet, 0, 1.0);
  }
  assert.ok(wet < wetPeak && wet > 0, `Expected slow evaporation, got ${wet}`);

  for (let i = 0; i < 60; i++) {
    wet = stepPuddleWetness(wet, 0, 1.0);
  }
  assert.equal(wet, 0);

  assert.ok(getInitialWetnessForWeather('rain') >= 0.8);
  assert.ok(getInitialWetnessForWeather('storm') >= 0.9);
});

test('surface classification adapts puddle appearance and splash tint to asphalt, cobblestone, and earth', () => {
  assert.equal(classifyPuddleSurface('asphalt_smooth'), 'asphalt');
  assert.equal(classifyPuddleSurface('asphalt_urban'), 'asphalt');
  assert.equal(classifyPuddleSurface('asphalt_rough'), 'asphalt');
  assert.equal(classifyPuddleSurface('cobblestone'), 'cobblestone');
  assert.equal(classifyPuddleSurface('grass'), 'earth');
  assert.equal(classifyPuddleSurface('offroad'), 'earth');

  const asphalt = getPuddleSurfaceAppearance('asphalt');
  const cobble = getPuddleSurfaceAppearance('cobblestone');
  const earth = getPuddleSurfaceAppearance('earth');
  assert.notEqual(asphalt.tintHex, earth.tintHex);
  assert.notEqual(asphalt.tintHex, cobble.tintHex);
  assert.notEqual(asphalt.splashPrimaryHex, earth.splashPrimaryHex);
});

test('urban puddle scan spawns active puddles across asphalt/cobblestone/earth while avoiding river water', () => {
  const cache = new Map<string, PuddleCell>();
  const getCell = (cx: number, cz: number): PuddleCell => {
    const key = `${cx},${cz}`;
    let c = cache.get(key);
    if (!c) {
      c = computePuddleCandidateAtCell(cx, cz);
      cache.set(key, c);
    }
    return c;
  };

  let activeCount = 0;
  const groupsSeen = new Set<string>();
  for (let cz = -16; cz <= 16; cz++) {
    for (let cx = -16; cx <= 16; cx++) {
      const cell = getCell(cx, cz);
      if (cell.active) {
        activeCount++;
        groupsSeen.add(cell.surfaceGroup);
        assert.ok(cell.rx > 0.7 && cell.rz > 0.65);
        const q = queryPuddleAtXZ(cell.x, cell.z, 1.0, getCell);
        assert.equal(q.inPuddle, true);
        assert.ok(q.puddleFill01 > 0.8);
        assert.ok(q.puddleRadiusM > 0.4, 'active puddle query must expose positive effective radius');
      }
    }
  }

  assert.ok(activeCount >= 80, `Expected plenty of urban puddles, got ${activeCount}`);
  assert.ok(groupsSeen.has('asphalt'), 'Expected puddles on asphalt streets');
  assert.ok(groupsSeen.has('cobblestone'), 'Expected puddles on cobblestone park/sidewalks');
  assert.ok(groupsSeen.has('earth'), 'Expected puddles on grass/offroad earth');

  // Verify cell center point inside active puddle is false when completely dry
  const firstActive = Array.from(cache.values()).find((c) => c.active)!;
  assert.equal(isPointInsidePuddleCellXZ(firstActive, firstActive.x, firstActive.z, 0).hit, false);
  assert.ok(PUDDLE_CELL_SIZE_M > 4);
});

test('puddle splash size, droplet count, velocity, and cooldown scale strictly with speed and puddle size', () => {
  const stopped = computePuddleSplashParams(0.4, true, 0.9, 'asphalt');
  assert.equal(stopped.active, false);

  const slowCar = computePuddleSplashParams(3.0, true, 0.9, 'asphalt');
  const medCar = computePuddleSplashParams(14.0, true, 0.9, 'asphalt');
  const fastCar = computePuddleSplashParams(28.0, true, 0.9, 'asphalt');

  assert.equal(slowCar.active, true);
  assert.ok(medCar.particleSize > slowCar.particleSize, 'Medium speed splash must be larger than slow');
  assert.ok(fastCar.particleSize > medCar.particleSize, 'Fast speed splash must be larger than medium');
  assert.ok(fastCar.count >= medCar.count && medCar.count >= slowCar.count);
  assert.ok(fastCar.upVelocity > medCar.upVelocity && medCar.upVelocity > slowCar.upVelocity);
  assert.ok(fastCar.outVelocity > medCar.outVelocity && medCar.outVelocity > slowCar.outVelocity);
  assert.ok(fastCar.cooldownSec < slowCar.cooldownSec, 'Faster speed must splash more frequently');

  // Same speed & fill: larger puddle produces a stronger, larger splash than a small puddle
  const smallPuddleSplash = computePuddleSplashParams(18.0, true, 0.9, 'asphalt', false, 0.65);
  const largePuddleSplash = computePuddleSplashParams(18.0, true, 0.9, 'asphalt', false, 2.75);
  assert.ok(largePuddleSplash.particleSize > smallPuddleSplash.particleSize);
  assert.ok(largePuddleSplash.count > smallPuddleSplash.count);
  assert.ok(largePuddleSplash.upVelocity > smallPuddleSplash.upVelocity);
  assert.ok(largePuddleSplash.outVelocity > smallPuddleSplash.outVelocity);
  assert.ok(largePuddleSplash.audioIntensity > smallPuddleSplash.audioIntensity);

  const walkFoot = computePuddleSplashParams(2.2, false, 0.9, 'earth');
  const sprintFoot = computePuddleSplashParams(6.4, false, 0.9, 'earth');
  assert.equal(walkFoot.active, true);
  assert.ok(sprintFoot.particleSize > walkFoot.particleSize);
  assert.ok(sprintFoot.upVelocity > walkFoot.upVelocity);
  assert.equal(walkFoot.primaryColorHex, getPuddleSurfaceAppearance('earth').splashPrimaryHex);
});

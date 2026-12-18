import test from 'node:test';
import assert from 'node:assert/strict';
import { groundHeightAtXZ, metersXZToLatLng } from './geo';
import { createInitialPlayer } from './worldInit';
import {
  computeSolarArc,
  computeSolarLightingState,
  SOLAR_HOURS_PER_SIM_SEC,
  stepSolarTime,
} from './solarLighting';
import type { Pedestrian, WeatherState } from './types';
import {
  HIPFIRE_MAX_RANGE_M,
  PISTOL_AIMED_BODY_DAMAGE,
  PISTOL_AIMED_HEADSHOT_DAMAGE,
  PISTOL_HIPFIRE_BODY_DAMAGE,
  PISTOL_HIPFIRE_HEADSHOT_DAMAGE,
  applyWeaponShotImpact,
  computeGameplayTimeScale,
  getWeaponShotDamage,
  resolveHipFireShot,
  type ScreenCameraBasis,
  type WeaponRayHit,
} from './weapons';
import { createInitialWeather, pickRandomNextWeather } from './weather';
import { sampleOutdoorEnvHdr } from './outdoorEnvMath';

function makeTestPed(id: string, x: number, z: number): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading: Math.PI,
    speed: 1,
    shirtColor: '#e2e8f0',
    hairColor: '#1e293b',
    role: 'citizen',
    state: 'walk',
    hp: 100,
    koTimer: 0,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: 'n-test',
    dialogueText: null,
    dialogueTimer: 0,
  };
}

test('hip-fire requires very close range (<= 7.5m) or fires strictly straight ahead along facingHeading', () => {
  assert.ok(HIPFIRE_MAX_RANGE_M <= 8, 'Hip-fire lock range must be very close');

  const sx = 0;
  const sz = 0;
  const sy = groundHeightAtXZ(sx, sz) + 1.32;

  // Camera looks East (+X) at a pedestrian 14m away in center screen,
  // while the character faces North (-Z, heading = -PI/2).
  const camLookingEast: ScreenCameraBasis = {
    camX: -3,
    camY: sy + 0.5,
    camZ: 0,
    fwdX: 1,
    fwdY: 0,
    fwdZ: 0,
    rightX: 0,
    rightY: 0,
    rightZ: 1,
    upX: 0,
    upY: 1,
    upZ: 0,
    tanHalfFovY: Math.tan((54 * Math.PI) / 360),
    aspect: 16 / 9,
  };

  const midRangePed = makeTestPed('ped-far', 14, 0);
  const resFar = resolveHipFireShot(
    sx,
    sy,
    sz,
    -Math.PI / 2, // character facing North (-Z)
    camLookingEast,
    [],
    [midRangePed]
  );

  assert.equal(resFar.usedAutoTarget, false, 'Must NOT auto-lock onto NPC beyond very close hip-fire range');
  assert.notEqual(resFar.hit.targetId, 'ped-far');
  // Shot target must lie straight ahead along -Z from origin (X near 0, Z < 0)
  assert.ok(Math.abs(resFar.targetX - sx) < 0.05, 'Straight-ahead shot must follow character facing X');
  assert.ok(resFar.targetZ < sz - 1, 'Straight-ahead shot must travel forward along -Z facing');

  // Now put an NPC within very close range (4.5m) in front of the camera -> hip-fire locks!
  const closePed = makeTestPed('ped-close', 4.5, 0.3);
  const resClose = resolveHipFireShot(
    sx,
    sy,
    sz,
    -Math.PI / 2,
    camLookingEast,
    [],
    [closePed, midRangePed]
  );
  assert.equal(resClose.usedAutoTarget, true, 'Close-range NPC (<= 7.5m) should be acquired by hip-fire');
  assert.equal(resClose.hit.kind, 'ped');
  assert.equal(resClose.hit.targetId, 'ped-close');
});

test('hip-fire requires noticeably more shots to kill than aimed shooting', () => {
  assert.ok(PISTOL_HIPFIRE_BODY_DAMAGE < PISTOL_AIMED_BODY_DAMAGE);
  assert.ok(PISTOL_HIPFIRE_HEADSHOT_DAMAGE < PISTOL_AIMED_HEADSHOT_DAMAGE);
  assert.equal(getWeaponShotDamage(false, false), PISTOL_HIPFIRE_BODY_DAMAGE);
  assert.equal(getWeaponShotDamage(true, false), PISTOL_HIPFIRE_HEADSHOT_DAMAGE);
  assert.equal(getWeaponShotDamage(false, true), PISTOL_AIMED_BODY_DAMAGE);
  assert.equal(getWeaponShotDamage(true, true), PISTOL_AIMED_HEADSHOT_DAMAGE);

  const originLL = metersXZToLatLng(0, 0);
  const runShotsUntilKill = (isAimed: boolean, isHeadshot: boolean): number => {
    const player = createInitialPlayer();
    player.lat = originLL.lat;
    player.lng = originLL.lng;
    const ped = makeTestPed('ped-target', 4, 0);
    const hit: WeaponRayHit = {
      kind: 'ped',
      distance: 4,
      x: 4,
      y: 1.4,
      z: 0,
      nx: -1,
      ny: 0,
      nz: 0,
      targetId: ped.id,
      isHeadshot,
    };

    let shots = 0;
    while (ped.state !== 'ko' && shots < 20) {
      shots++;
      applyWeaponShotImpact(hit, 0, 0, player, [], [ped], () => 0.5, { isAimed });
    }
    return shots;
  };

  const aimedBodyShots = runShotsUntilKill(true, false);
  const hipBodyShots = runShotsUntilKill(false, false);
  const aimedHeadShots = runShotsUntilKill(true, true);
  const hipHeadShots = runShotsUntilKill(false, true);

  assert.ok(
    hipBodyShots > aimedBodyShots,
    `Hip-fire body shots (${hipBodyShots}) must require more shots to kill than aimed (${aimedBodyShots})`
  );
  assert.ok(
    hipHeadShots > aimedHeadShots,
    `Hip-fire headshots (${hipHeadShots}) must require more shots to kill than aimed (${aimedHeadShots})`
  );
});

test('weapon wheel applies the same 0.16x slow-motion time scale as radio wheel', () => {
  assert.equal(computeGameplayTimeScale({ radioWheelOpen: false, weaponWheelOpen: false }), 1.0);
  assert.equal(computeGameplayTimeScale({ radioWheelOpen: true, weaponWheelOpen: false }), 0.16);
  assert.equal(computeGameplayTimeScale({ radioWheelOpen: false, weaponWheelOpen: true }), 0.16);
  assert.equal(computeGameplayTimeScale({ radioWheelOpen: true, weaponWheelOpen: true }), 0.16);
});

test('solar global lighting follows sun arc across sky and darkens buildings strongly at night', () => {
  const sunrise = computeSolarArc(6.5);
  const noon = computeSolarArc(12.0);
  const sunset = computeSolarArc(17.5);
  const midnight = computeSolarArc(0.0);

  assert.ok(sunrise.sunDir.x > 0.5, 'Morning sun rises in the East (+X)');
  assert.ok(noon.sunDir.y > 0.85, 'Noon sun is high overhead');
  assert.ok(sunset.sunDir.x < -0.5, 'Afternoon sun sets in the West (-X)');
  assert.ok(midnight.sunDir.y < -0.5, 'Midnight sun is below horizon');

  const clearWeather = createInitialWeather();
  const noonLight = computeSolarLightingState(12.0, clearWeather);
  const goldenLight = computeSolarLightingState(17.7, clearWeather);
  const nightWeather: WeatherState = { ...clearWeather, current: 'night', next: 'night', blend: 1 };
  const nightLight = computeSolarLightingState(23.0, nightWeather);

  // Sun angle shifts shadow light position meaningfully between morning and afternoon
  const morningLight = computeSolarLightingState(7.5, clearWeather);
  assert.ok(
    morningLight.keyLightDir.x > 0 && goldenLight.keyLightDir.x < 0,
    'Directional light direction moves from East to West with sun'
  );

  // Night lighting drops noticeably across directional, hemisphere, IBL, and unlit LOD2/skyline tint,
  // while soft moonlight keeps buildings readable rather than pitch black
  assert.ok(
    nightLight.keyLightIntensity >= 0.25 && nightLight.keyLightIntensity < noonLight.keyLightIntensity * 0.3,
    `Night moonlight (${nightLight.keyLightIntensity}) must be soft and dimmer than noon (${noonLight.keyLightIntensity})`
  );
  assert.ok(
    nightLight.hemiIntensity >= 0.12 && nightLight.hemiIntensity < noonLight.hemiIntensity * 0.3,
    `Night hemisphere fill (${nightLight.hemiIntensity}) must be gentle and darker than noon (${noonLight.hemiIntensity})`
  );
  assert.ok(
    nightLight.environmentIntensity < noonLight.environmentIntensity * 0.15,
    `Night IBL environment (${nightLight.environmentIntensity}) must drop sharply so car headlights stand out`
  );
  assert.ok(
    nightLight.unlitTintRgb[0] < 0.22 && nightLight.unlitTintRgb[2] < 0.38,
    'Unlit building/skyline tint must darken at night while preserving cool moonlight tone'
  );

  // Switching to/from weather 'night' transitions solarHours smoothly
  let h = 12.0;
  for (let i = 0; i < 20; i++) {
    h = stepSolarTime(h, nightWeather, 0.2);
  }
  const nightSolar = computeSolarArc(h);
  assert.ok(nightSolar.solarNight01 > 0.7, 'Switching weather to night moves solar arc into night');

  const leavingNightWeather: WeatherState = {
    ...clearWeather,
    current: 'night',
    next: 'clear',
    blend: 0.5,
  };
  for (let i = 0; i < 20; i++) {
    h = stepSolarTime(h, leavingNightWeather, 0.2);
  }
  const daySolar = computeSolarArc(h);
  assert.ok(daySolar.daylight01 > 0.7, 'Cycling out of night restores daytime solar position');
});

test('moon stays strictly opposite the sun, casts soft moonlight at night, and day-night cycle is gradual without random night jumps', () => {
  const clearWeather = createInitialWeather();

  for (const hour of [0, 5.5, 6.5, 12.0, 17.5, 18.5, 22.5, 23.8]) {
    const arc = computeSolarArc(hour);
    const dot =
      arc.sunDir.x * arc.moonDir.x +
      arc.sunDir.y * arc.moonDir.y +
      arc.sunDir.z * arc.moonDir.z;
    assert.ok(Math.abs(dot + 1) < 1e-6, `Moon must be strictly opposite sun at hour ${hour} (dot=${dot})`);
    assert.ok(
      Math.abs(arc.sunElevation + arc.moonElevation) < 1e-6,
      `Moon elevation must negate sun elevation at hour ${hour}`
    );
  }

  // Midnight moon is high overhead and visible while sun is deep below horizon
  const midnight = computeSolarLightingState(0.0, clearWeather);
  assert.equal(midnight.sunDiscVisible, false);
  assert.equal(midnight.moonDiscVisible, true);
  assert.ok(midnight.moonElevation > 0.85, 'Midnight moon should be high overhead');
  assert.ok(midnight.starVisibility > 0.5, 'Stars should appear on clear night');
  assert.ok(
    midnight.keyLightIntensity >= 0.3 && midnight.keyLightIntensity <= 0.6,
    `Moonlight intensity (${midnight.keyLightIntensity}) should provide soft readable night light`
  );

  // Gradual transition across sunset (17:00 -> 19:30) produces smooth monotonic twilight & night progression
  let prevDaylight = 1;
  for (let hour = 16.5; hour <= 20.0; hour += 0.25) {
    const state = computeSolarLightingState(hour, clearWeather);
    assert.ok(
      state.daylight01 <= prevDaylight + 1e-6,
      `Daylight should transition smoothly downward through dusk at ${hour}`
    );
    prevDaylight = state.daylight01;
  }
  assert.ok(prevDaylight < 0.05, 'By 20:00 sky should have transitioned smoothly into night');

  // Automatic weather cycling never abruptly jumps into 'night'
  for (let i = 0; i < 200; i++) {
    const nextW = pickRandomNextWeather('clear', () => i / 200);
    assert.notEqual(nextW, 'night', 'Random weather cycle must never jump abruptly to night');
  }

  // Full 24h solar day/night cycle lasts at least 15 minutes (~20 minutes at 0.02 h/s)
  const fullCycleMinutes = 24 / SOLAR_HOURS_PER_SIM_SEC / 60;
  assert.ok(
    fullCycleMinutes >= 15,
    `Full day/night cycle (${fullCycleMinutes.toFixed(1)}m) should last at least 15 minutes`
  );
});

test('daytime lighting delivers high sunlit-vs-shaded contrast and outdoor cubemap matches sky/ground physics', () => {
  const clearWeather = createInitialWeather();
  const noon = computeSolarLightingState(12.0, clearWeather);
  const midMorning = computeSolarLightingState(10.5, clearWeather);

  const noonAmbientSum = noon.hemiIntensity + noon.environmentIntensity;
  const noonContrast = noon.keyLightIntensity / noonAmbientSum;
  assert.ok(
    noonContrast >= 2.2,
    `Noon sunlit-to-ambient contrast (${noonContrast.toFixed(2)}) must stay crisp (>= 2.2)`
  );

  const morningAmbientSum = midMorning.hemiIntensity + midMorning.environmentIntensity;
  const morningContrast = midMorning.keyLightIntensity / morningAmbientSum;
  assert.ok(
    morningContrast >= 2.0,
    `Mid-morning contrast (${morningContrast.toFixed(2)}) must stay crisp (>= 2.0)`
  );

  const dayZenith = sampleOutdoorEnvHdr(0, 1, 0, 'day');
  const dayNadir = sampleOutdoorEnvHdr(0, -1, 0, 'day');
  const daySunPeak = sampleOutdoorEnvHdr(0.54, 0.68, 0.49, 'day');
  const dayHorizon = sampleOutdoorEnvHdr(-1, 0.18, 0, 'day');
  const dayMountain = sampleOutdoorEnvHdr(-1, 0.02, 0, 'day');
  const nightZenith = sampleOutdoorEnvHdr(0, 1, 0, 'night');

  assert.ok(dayZenith[2] > dayZenith[0], 'Day zenith sky must be cerulean blue-dominant');
  assert.ok(
    dayNadir[0] < 0.1 && dayNadir[1] < 0.1 && dayNadir[2] < 0.1,
    'Day ground nadir must stay dark to prevent studio-white ambient wash on vertical walls'
  );
  assert.ok(
    daySunPeak[0] > 3.0 && daySunPeak[1] > 2.5,
    'Day cubemap must emit HDR solar specular lobe for metallic car & water highlights'
  );
  assert.ok(
    dayHorizon[1] > dayMountain[1] * 2.0,
    'Horizon mountain silhouette must visibly break up reflections against the luminous sky band'
  );
  assert.ok(
    nightZenith[2] < dayZenith[2] * 0.25,
    'Night cubemap zenith must stay dark and moonlit'
  );
});

test('dusk and dawn horizon transitions never drop darker than midnight and night stays readable', () => {
  const clearWeather = createInitialWeather();
  const midnight = computeSolarLightingState(0.0, clearWeather);

  for (let i = 0; i < 240; i++) {
    const h = i * 0.1;
    const state = computeSolarLightingState(h, clearWeather);
    assert.ok(
      state.keyLightIntensity >= midnight.keyLightIntensity - 1e-4,
      `Key light at ${h.toFixed(1)}h (${state.keyLightIntensity.toFixed(3)}) must never dip below midnight (${midnight.keyLightIntensity.toFixed(3)})`
    );
    assert.ok(
      state.hemiIntensity >= midnight.hemiIntensity - 1e-4,
      `Hemisphere fill at ${h.toFixed(1)}h (${state.hemiIntensity.toFixed(3)}) must never dip below midnight (${midnight.hemiIntensity.toFixed(3)})`
    );
    assert.ok(
      state.environmentIntensity >= midnight.environmentIntensity - 1e-4,
      `IBL intensity at ${h.toFixed(1)}h (${state.environmentIntensity.toFixed(3)}) must never dip below midnight (${midnight.environmentIntensity.toFixed(3)})`
    );
  }

  const dusk = computeSolarLightingState(18.0, clearWeather);
  assert.ok(
    dusk.hemiIntensity > midnight.hemiIntensity * 1.8,
    `Sunset dusk ambient fill (${dusk.hemiIntensity.toFixed(3)}) must stay noticeably warmer/brighter than midnight`
  );
  assert.ok(
    midnight.exposure >= 1.3,
    `Night tone-mapping exposure (${midnight.exposure.toFixed(2)}) should lift visibility gently at night`
  );
  const noon = computeSolarLightingState(12.0, clearWeather);
  assert.equal(
    noon.nightBaseAmbientIntensity,
    0,
    'Daytime must keep night base ambient floor at 0 so sunlit-vs-shaded contrast stays sharp'
  );
  assert.ok(
    midnight.nightBaseAmbientIntensity >= 0.4,
    `Midnight base ambient floor (${midnight.nightBaseAmbientIntensity.toFixed(2)}) must illuminate areas blocked from moonlight`
  );

  // Verify sunset progression (16:00 -> 20:00) has zero sudden direction flips, sky jumps, or lighting steps
  let prev = computeSolarLightingState(16.0, clearWeather);
  for (let h = 16.02; h <= 20.0; h += 0.02) {
    const cur = computeSolarLightingState(h, clearWeather);
    const dirDot =
      prev.keyLightDir.x * cur.keyLightDir.x +
      prev.keyLightDir.y * cur.keyLightDir.y +
      prev.keyLightDir.z * cur.keyLightDir.z;
    assert.ok(
      dirDot >= 0.992,
      `Key light direction at ${h.toFixed(2)}h jumped too sharply (dot=${dirDot.toFixed(4)})`
    );
    for (let c = 0; c < 3; c++) {
      assert.ok(
        Math.abs(cur.skyTopRgb[c] - prev.skyTopRgb[c]) < 0.025,
        `skyTopRgb[${c}] at ${h.toFixed(2)}h changed abruptly by ${Math.abs(cur.skyTopRgb[c] - prev.skyTopRgb[c]).toFixed(4)}`
      );
      assert.ok(
        Math.abs(cur.skyHorizonRgb[c] - prev.skyHorizonRgb[c]) < 0.032,
        `skyHorizonRgb[${c}] at ${h.toFixed(2)}h changed abruptly by ${Math.abs(cur.skyHorizonRgb[c] - prev.skyHorizonRgb[c]).toFixed(4)}`
      );
    }
    assert.ok(
      Math.abs(cur.keyLightIntensity - prev.keyLightIntensity) < 0.08,
      `keyLightIntensity at ${h.toFixed(2)}h jumped by ${Math.abs(cur.keyLightIntensity - prev.keyLightIntensity).toFixed(4)}`
    );
    assert.ok(
      Math.abs(cur.nightBaseAmbientIntensity - prev.nightBaseAmbientIntensity) < 0.02,
      `nightBaseAmbientIntensity at ${h.toFixed(2)}h jumped by ${Math.abs(cur.nightBaseAmbientIntensity - prev.nightBaseAmbientIntensity).toFixed(4)}`
    );
    prev = cur;
  }
});

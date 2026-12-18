import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  clampWheelVectorRadial,
  computeRadioStaticMix,
  createRadioHoldState,
  createStationBroadcastState,
  extractTrackTitleFromFilename,
  FALLBACK_RADIO_CATALOG,
  getNextStationIndex,
  naturalCompare,
  pickRandomTrack,
  RADIO_HOLD_THRESHOLD_SEC,
  RADIO_OFF_STATION_ID,
  RADIO_OFF_STATION_NAME,
  RADIO_STATIC_INTERFERENCE_SEC,
  selectStationFromWheelVector,
  shouldTriggerRadioStatic,
  stepRadioHold,
  stepRadioWheelStationByOffset,
  stepStationBroadcastState,
  stepWheelPointerDelta,
  type RadioTrack,
} from './radio';
import { resolveRadioRoot, scanRadioDirectory } from './radioCatalog';
import { getPreloadedCoverSrc, RadioPlayer } from './radioPlayer';
import { getGamepadInputLabel, isGamepadInputHeld } from './gamepad';
import {
  formatPcBindingLabel,
  getDefaultGamepadControls,
  getDefaultPcControls,
  sanitizePcControls,
} from './settings';

function makeTrack(id: string, title = id): RadioTrack {
  return {
    id,
    folderName: id,
    title,
    audioFileName: `${title}.mp3`,
    audioUrl: `/Radio/emisora1/${id}/${title}.mp3`,
    coverUrl: `/Radio/emisora1/${id}/cover.jpeg`,
    subtitleUrl: null,
  };
}

test('extractTrackTitleFromFilename strips only the file extension', () => {
  assert.equal(
    extractTrackTitleFromFilename('Rotten Klapz - Rkviruz.mp3'),
    'Rotten Klapz - Rkviruz'
  );
  assert.equal(extractTrackTitleFromFilename('Tema 01.wav'), 'Tema 01');
});

test('naturalCompare orders emisora and cancion folders numerically', () => {
  const sorted = ['cancion10', 'cancion2', 'cancion1', 'cancion3'].sort(naturalCompare);
  assert.deepEqual(sorted, ['cancion1', 'cancion2', 'cancion3', 'cancion10']);
});

test('pickRandomTrack selects randomly without repeating the current track when multiple exist', () => {
  const tracks = [makeTrack('c1'), makeTrack('c2'), makeTrack('c3')];
  for (let r = 0; r < 10; r++) {
    const picked = pickRandomTrack(tracks, 'c2', () => r / 10);
    assert.ok(picked);
    assert.notEqual(picked.id, 'c2');
  }
  assert.equal(pickRandomTrack([], null), null);
  assert.equal(pickRandomTrack([tracks[0]], tracks[0].id)?.id, 'c1');
});

test('getNextStationIndex cycles cleanly across stations', () => {
  const stations = [{ id: 'emisora1' }, { id: 'emisora2' }, { id: 'emisora3' }];
  assert.equal(getNextStationIndex(stations, 0), 1);
  assert.equal(getNextStationIndex(stations, 1), 2);
  assert.equal(getNextStationIndex(stations, 2), 0);
});

test('selectStationFromWheelVector maps right stick directions to emisora1, emisora2, emisora3', () => {
  const stations = [{ id: 'emisora1' }, { id: 'emisora2' }, { id: 'emisora3' }];
  // Neutral / deadzone returns fallback
  assert.equal(selectStationFromWheelVector(0.05, 0.05, stations, 'emisora2', 0.2), 'emisora2');
  // Up -> emisora1 (-90 deg)
  assert.equal(selectStationFromWheelVector(0, -1, stations, 'emisora2', 0.2), 'emisora1');
  // Bottom-right -> emisora2 (+30 deg)
  assert.equal(selectStationFromWheelVector(0.86, 0.5, stations, 'emisora1', 0.2), 'emisora2');
  // Bottom-left -> emisora3 (+150 deg)
  assert.equal(selectStationFromWheelVector(-0.86, 0.5, stations, 'emisora1', 0.2), 'emisora3');
});

test('stepRadioHold distinguishes short tap (next station), rapid double tap (turn off), and 0.25s hold (radio menu)', () => {
  assert.equal(RADIO_HOLD_THRESHOLD_SEC, 0.25);
  const hold = createRadioHoldState();

  // Short press (0.10s) + release -> shortTap, no menu open
  let res = stepRadioHold(hold, true, 0.1, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.triggerSwitch, false);
  assert.equal(res.shortTap, false);
  assert.equal(res.doubleTap, false);
  assert.ok(res.progress01 > 0 && res.progress01 < 1);

  res = stepRadioHold(hold, false, 0.016, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.triggerSwitch, false);
  assert.equal(res.shortTap, true);
  assert.equal(res.doubleTap, false);
  assert.equal(res.progress01, 0);

  // Rapid second press within double-tap window -> doubleTap turns radio off
  stepRadioHold(hold, false, 0.12, RADIO_HOLD_THRESHOLD_SEC);
  res = stepRadioHold(hold, true, 0.08, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.triggerSwitch, false);
  res = stepRadioHold(hold, false, 0.016, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.triggerSwitch, false);
  assert.equal(res.shortTap, false);
  assert.equal(res.doubleTap, true);

  // Subsequent single tap after waiting past window acts as a normal short tap again
  stepRadioHold(hold, false, 0.5, RADIO_HOLD_THRESHOLD_SEC);
  stepRadioHold(hold, true, 0.08, RADIO_HOLD_THRESHOLD_SEC);
  res = stepRadioHold(hold, false, 0.016, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.shortTap, true);
  assert.equal(res.doubleTap, false);

  // Wait past window, then hold past 0.25s threshold -> triggerSwitch once, no shortTap/doubleTap on release
  stepRadioHold(hold, false, 0.5, RADIO_HOLD_THRESHOLD_SEC);
  stepRadioHold(hold, true, 0.12, RADIO_HOLD_THRESHOLD_SEC);
  res = stepRadioHold(hold, true, 0.14, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.triggerSwitch, true);
  assert.equal(res.shortTap, false);
  assert.equal(res.doubleTap, false);
  assert.equal(res.progress01, 1);

  // Continuing to hold does not re-trigger rapidly
  res = stepRadioHold(hold, true, 0.2, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.triggerSwitch, false);

  // Releasing after menu open does not fire shortTap or doubleTap
  res = stepRadioHold(hold, false, 0.016, RADIO_HOLD_THRESHOLD_SEC);
  assert.equal(res.triggerSwitch, false);
  assert.equal(res.shortTap, false);
  assert.equal(res.doubleTap, false);
});

test('scanRadioDirectory finds emisora1 (12 unique tracks), emisora2 (0), and emisora3 (5 tracks)', () => {
  const radioRoot = resolveRadioRoot(path.resolve('.'));
  const catalog = scanRadioDirectory(radioRoot);
  assert.deepEqual(
    catalog.stations.map((s) => s.name),
    ['emisora1', 'emisora2', 'emisora3']
  );

  const expectedEmisora1Tracks = [
    {
      folderName: 'cancion1',
      title: 'Rotten Klapz - Rkviruz',
      audioUrl: '/Radio/emisora1/cancion1/Rotten%20Klapz%20-%20Rkviruz.mp3',
      coverUrl: '/Radio/emisora1/cancion1/cover.jpeg',
      subtitleUrl: '/Radio/emisora1/cancion1/subtitulos.lrc',
    },
    {
      folderName: 'cancion2',
      title: 'Rotten Klapz - Bestie Bardos',
      audioUrl: '/Radio/emisora1/cancion2/Rotten%20Klapz%20-%20Bestie%20Bardos.mp3',
      coverUrl: '/Radio/emisora1/cancion2/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion3',
      title: 'Rotten Klapz - Herejes',
      audioUrl: '/Radio/emisora1/cancion3/Rotten%20Klapz%20-%20Herejes.mp3',
      coverUrl: '/Radio/emisora1/cancion3/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion4',
      title: 'Rotten Klapz - Interludiko',
      audioUrl: '/Radio/emisora1/cancion4/Rotten%20Klapz%20-%20Interludiko.mp3',
      coverUrl: '/Radio/emisora1/cancion4/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion5',
      title: 'Rotten Klapz - One Take',
      audioUrl: '/Radio/emisora1/cancion5/Rotten%20Klapz%20-%20One%20Take.mp3',
      coverUrl: '/Radio/emisora1/cancion5/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion6',
      title: 'Rotten Klapz - RKoZ',
      audioUrl: '/Radio/emisora1/cancion6/Rotten%20Klapz%20-%20RKoZ.mp3',
      coverUrl: '/Radio/emisora1/cancion6/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion7',
      title: 'Rotten Klapz - The OwnerZ',
      audioUrl: '/Radio/emisora1/cancion7/Rotten%20Klapz%20-%20The%20OwnerZ.mp3',
      coverUrl: '/Radio/emisora1/cancion7/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion8',
      title: 'Rotten Klapz - Zanalejos de Korona',
      audioUrl: '/Radio/emisora1/cancion8/Rotten%20Klapz%20-%20Zanalejos%20de%20Korona.mp3',
      coverUrl: '/Radio/emisora1/cancion8/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion9',
      title: 'Rotten Klapz - 8 30 en Fundadores',
      audioUrl: '/Radio/emisora1/cancion9/Rotten%20Klapz%20-%208%2030%20en%20Fundadores.mp3',
      coverUrl: '/Radio/emisora1/cancion9/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion10',
      title: 'Rotten Klapz - 24 de Le Mans',
      audioUrl: '/Radio/emisora1/cancion10/Rotten%20Klapz%20-%2024%20de%20Le%20Mans.mp3',
      coverUrl: '/Radio/emisora1/cancion10/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion11',
      title: 'Rotten Klapz - Deadly Medley',
      audioUrl: '/Radio/emisora1/cancion11/Rotten%20Klapz%20-%20Deadly%20Medley.mp3',
      coverUrl: '/Radio/emisora1/cancion11/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion12',
      title: 'Rotten Klapz - La Última Beba',
      audioUrl: '/Radio/emisora1/cancion12/Rotten%20Klapz%20-%20La%20%C3%9Altima%20Beba.mp3',
      coverUrl: '/Radio/emisora1/cancion12/cover.jpeg',
      subtitleUrl: null,
    },
  ];

  assert.equal(catalog.stations[0].tracks.length, expectedEmisora1Tracks.length);
  expectedEmisora1Tracks.forEach((expected, i) => {
    const actual = catalog.stations[0].tracks[i];
    assert.equal(actual.folderName, expected.folderName);
    assert.equal(actual.title, expected.title);
    assert.equal(actual.audioUrl, expected.audioUrl);
    assert.equal(actual.coverUrl, expected.coverUrl);
    assert.equal(actual.subtitleUrl, expected.subtitleUrl);
    assert.ok(!actual.title.includes('VISUALIZER'));
    assert.ok(!actual.audioFileName.includes('VISUALIZER'));
    assert.ok(!actual.title.includes('VIDEOCLIP'));
    assert.ok(!actual.audioFileName.includes('VIDEOCLIP'));
  });

  // Verify no duplicate track titles exist anywhere across all stations
  const seenTitles = new Set<string>();
  for (const station of catalog.stations) {
    for (const track of station.tracks) {
      const norm = track.title.trim().toLowerCase();
      assert.ok(!seenTitles.has(norm), `Duplicate song title detected: ${track.title}`);
      seenTitles.add(norm);
    }
  }

  assert.deepEqual(FALLBACK_RADIO_CATALOG, catalog);

  // Verify random selection across all 12 tracks never repeats the current track
  for (let r = 0; r < 24; r++) {
    const picked = pickRandomTrack(catalog.stations[0].tracks, 'emisora1/cancion12', () => r / 24);
    assert.ok(picked);
    assert.notEqual(picked.id, 'emisora1/cancion12');
  }

  assert.equal(catalog.stations[1].tracks.length, 0);
  const expectedEmisora3Tracks = [
    {
      folderName: 'cancion1',
      title: '2 Tone Brothers - Fiestas',
      audioUrl: '/Radio/emisora3/cancion1/2%20Tone%20Brothers%20-%20Fiestas.mp3',
      coverUrl: '/Radio/emisora3/cancion1/cover.jpeg',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion2',
      title: '2 Tone Brothers - De la Cabeza a los Pies',
      audioUrl: '/Radio/emisora3/cancion2/2%20Tone%20Brothers%20-%20De%20la%20Cabeza%20a%20los%20Pies.mp3',
      coverUrl: '/Radio/emisora3/cancion2/cover.png',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion3',
      title: '2 Tone Brothers - El Chico de la Esquina',
      audioUrl: '/Radio/emisora3/cancion3/2%20Tone%20Brothers%20-%20El%20Chico%20de%20la%20Esquina.mp3',
      coverUrl: '/Radio/emisora3/cancion3/cover.png',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion4',
      title: '2 Tone Brothers - Noche de Rocksteady',
      audioUrl: '/Radio/emisora3/cancion4/2%20Tone%20Brothers%20-%20Noche%20de%20Rocksteady.mp3',
      coverUrl: '/Radio/emisora3/cancion4/cover.png',
      subtitleUrl: null,
    },
    {
      folderName: 'cancion5',
      title: '2 Tone Brothers - ¡Ay Mamá!',
      audioUrl: '/Radio/emisora3/cancion5/2%20Tone%20Brothers%20-%20%C2%A1Ay%20Mam%C3%A1!.mp3',
      coverUrl: '/Radio/emisora3/cancion5/cover.png',
      subtitleUrl: null,
    },
  ];
  assert.equal(catalog.stations[2].tracks.length, expectedEmisora3Tracks.length);
  expectedEmisora3Tracks.forEach((expected, i) => {
    const actual = catalog.stations[2].tracks[i];
    assert.equal(actual.folderName, expected.folderName);
    assert.equal(actual.title, expected.title);
    assert.equal(actual.audioUrl, expected.audioUrl);
    assert.equal(actual.coverUrl, expected.coverUrl);
    assert.equal(actual.subtitleUrl, expected.subtitleUrl);
  });
});

test('global station broadcast timeline advances continuously and switches random tracks after duration + gap', () => {
  const tracks = [makeTrack('c1'), makeTrack('c2'), makeTrack('c3')];
  const durations: Record<string, number> = { c1: 10, c2: 12, c3: 15 };
  const state = createStationBroadcastState(
    { id: 'emisora1', name: 'emisora1', tracks },
    (id) => durations[id],
    () => 0
  );
  assert.equal(state.currentTrack?.id, 'c1');
  assert.equal(state.positionSec, 0);
  assert.equal(state.durationSec, 10);

  // Advances 6s while player is on foot -> song already at 6s upon entering vehicle
  let changed = stepStationBroadcastState(state, tracks, 6, (id) => durations[id], () => 0.4);
  assert.equal(changed, false);
  assert.equal(state.positionSec, 6);
  assert.equal(state.inGap, false);

  // Crosses end of 10s track into 0.65s inter-track gap
  changed = stepStationBroadcastState(state, tracks, 4.2, (id) => durations[id], () => 0.4);
  assert.equal(changed, false);
  assert.equal(state.inGap, true);
  assert.ok(Math.abs(state.gapRemainingSec - 0.45) < 1e-6);

  // Finishes gap and starts a different random track at elapsed offset 1.55s
  changed = stepStationBroadcastState(state, tracks, 2.0, (id) => durations[id], () => 0.4);
  assert.equal(changed, true);
  assert.equal(state.inGap, false);
  assert.notEqual(state.currentTrack?.id, 'c1');
  assert.ok(Math.abs(state.positionSec - 1.55) < 1e-6);
});

test('shouldTriggerRadioStatic and computeRadioStaticMix apply 1s interference strictly on station changes', () => {
  assert.equal(shouldTriggerRadioStatic('emisora1', 'emisora2', true), true);
  assert.equal(shouldTriggerRadioStatic('emisora2', 'emisora3', true), true);
  assert.equal(shouldTriggerRadioStatic('off', 'emisora1', true), true);
  assert.equal(shouldTriggerRadioStatic('emisora3', 'off', true), false);
  assert.equal(shouldTriggerRadioStatic('off', 'off', true), false);
  assert.equal(shouldTriggerRadioStatic('emisora1', 'emisora1', true), false);
  assert.equal(shouldTriggerRadioStatic('emisora1', 'emisora3', false), false);
  assert.equal(shouldTriggerRadioStatic(null, 'emisora3', true), false);

  const atStart = computeRadioStaticMix(RADIO_STATIC_INTERFERENCE_SEC);
  assert.equal(atStart.active, true);
  assert.equal(atStart.musicGainScale, 0);

  const midHold = computeRadioStaticMix(0.5);
  assert.equal(midHold.active, true);
  assert.equal(midHold.musicGainScale, 0);
  assert.equal(midHold.staticGainScale, 1);

  const fadingIn = computeRadioStaticMix(0.14);
  assert.equal(fadingIn.active, true);
  assert.ok(fadingIn.musicGainScale > 0 && fadingIn.musicGainScale < 1);
  assert.ok(fadingIn.staticGainScale > 0 && fadingIn.staticGainScale < 1);

  const finished = computeRadioStaticMix(0);
  assert.equal(finished.active, false);
  assert.equal(finished.musicGainScale, 1);
  assert.equal(finished.staticGainScale, 0);
});

test('RadioPlayer advances emisora1, emisora2, and emisora3 in background and plays 1s static only when switching stations', () => {
  const player = new RadioPlayer();
  let startCount = 0;
  let lastDuration = 0;
  let stopCount = 0;
  player.setStaticAudioHandler({
    start: (dur) => {
      startCount++;
      lastDuration = dur;
    },
    stop: () => {
      stopCount++;
    },
  });

  player.setCatalog({
    stations: [
      { id: 'emisora1', name: 'emisora1', tracks: [makeTrack('e1_c1', 'Track 1')] },
      { id: 'emisora2', name: 'emisora2', tracks: [makeTrack('e2_c1', 'Track 2')] },
      { id: 'emisora3', name: 'emisora3', tracks: [makeTrack('e3_c1', 'Track 3')] },
    ],
  });

  player.startNewSession();
  assert.equal(startCount, 0);

  // Entering vehicle on current station (emisora1) must NOT trigger static
  player.setPlaybackActive(true);
  assert.equal(startCount, 0);

  // Listening to emisora1 for 25s must advance emisora1, emisora2, and emisora3 in real time
  player.stepGlobalBroadcast(25);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora1')?.positionSec ?? 0) - 25) < 1e-6);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora2')?.positionSec ?? 0) - 25) < 1e-6);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora3')?.positionSec ?? 0) - 25) < 1e-6);

  // Switching to same station must NOT trigger static
  player.switchToStation('emisora1');
  assert.equal(startCount, 0);

  // Switching emisora1 -> emisora2 triggers 1.0s static interference and preserves 25s position
  player.switchToStation('emisora2');
  assert.equal(startCount, 1);
  assert.equal(lastDuration, 1.0);
  assert.equal(player.getStaticRemainingSec(), 1.0);
  assert.ok(Math.abs(player.getCurrentPositionSec() - 25) < 1e-6);

  // Advance 10s while listening to emisora2: static finishes, all 3 stations reach 35s
  player.stepGlobalBroadcast(0.4);
  assert.ok(Math.abs(player.getStaticRemainingSec() - 0.6) < 1e-6);
  player.stepGlobalBroadcast(9.6);
  assert.equal(player.getStaticRemainingSec(), 0);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora1')?.positionSec ?? 0) - 35) < 1e-6);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora2')?.positionSec ?? 0) - 35) < 1e-6);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora3')?.positionSec ?? 0) - 35) < 1e-6);

  // Switching emisora2 -> emisora3 triggers 1.0s static and resumes at 35s
  player.switchToStation('emisora3');
  assert.equal(startCount, 2);
  assert.equal(player.getStaticRemainingSec(), 1.0);
  assert.ok(Math.abs(player.getCurrentPositionSec() - 35) < 1e-6);

  // Exiting vehicle while static is active stops static immediately, and background keeps advancing on foot
  const stopsBeforeExit = stopCount;
  player.setPlaybackActive(false);
  assert.equal(player.getStaticRemainingSec(), 0);
  assert.equal(stopCount, stopsBeforeExit + 1);

  player.stepGlobalBroadcast(12);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora1')?.positionSec ?? 0) - 47) < 1e-6);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora2')?.positionSec ?? 0) - 47) < 1e-6);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora3')?.positionSec ?? 0) - 47) < 1e-6);

  // Re-entering vehicle without switching station does NOT trigger static
  player.setPlaybackActive(true);
  assert.equal(startCount, 2);
  assert.ok(Math.abs(player.getCurrentPositionSec() - 47) < 1e-6);

  player.dispose();
});

test('RadioPlayer includes Apagar radio in wheel, cycles emisora1->emisora2->emisora3->off->emisora1, and keeps advancing in background', () => {
  const player = new RadioPlayer();
  let staticStarts = 0;
  let staticStops = 0;
  player.setStaticAudioHandler({
    start: () => {
      staticStarts++;
    },
    stop: () => {
      staticStops++;
    },
  });

  player.setCatalog({
    stations: [
      { id: 'emisora1', name: 'emisora1', tracks: [makeTrack('e1_c1', 'Track 1')] },
      { id: 'emisora2', name: 'emisora2', tracks: [makeTrack('e2_c1', 'Track 2')] },
      { id: 'emisora3', name: 'emisora3', tracks: [makeTrack('e3_c1', 'Track 3')] },
    ],
  });
  player.startNewSession();
  player.setPlaybackActive(true);

  const slots = player.getWheelSlots();
  assert.deepEqual(
    slots.map((s) => s.id),
    ['emisora1', 'emisora2', RADIO_OFF_STATION_ID, 'emisora3']
  );
  assert.equal(slots[2].name, 'Apagar radio');
  // 4-slot wheel places Apagar radio at South/bottom (dx=0, dy=1)
  assert.equal(
    selectStationFromWheelVector(0, 1, slots, 'emisora1', 0.2),
    RADIO_OFF_STATION_ID
  );
  assert.equal(
    selectStationFromWheelVector(-1, 0, slots, 'emisora1', 0.2),
    'emisora3'
  );

  // Tap 1: emisora1 -> emisora2 (plays static)
  player.switchToNextStation();
  assert.equal(player.getCurrentStationId(), 'emisora2');
  assert.equal(staticStarts, 1);

  // Tap 2: emisora2 -> emisora3 (plays static)
  player.switchToNextStation();
  assert.equal(player.getCurrentStationId(), 'emisora3');
  assert.equal(staticStarts, 2);

  // Tap 3: emisora3 -> off (stops static, turns radio off cleanly)
  const offRes = player.switchToNextStation();
  assert.equal(offRes?.id, RADIO_OFF_STATION_ID);
  assert.equal(player.getCurrentStationId(), RADIO_OFF_STATION_ID);
  assert.equal(player.getHudState()?.stationName, RADIO_OFF_STATION_NAME);
  assert.equal(staticStarts, 2, 'Turning radio off must not play static');
  assert.ok(staticStops >= 1);

  // Advance 15s while radio is off: background stations still advance!
  player.stepGlobalBroadcast(15);
  assert.ok(Math.abs((player.getStationBroadcastState('emisora1')?.positionSec ?? 0) - 15) < 1e-6);

  // Tap 4: off -> emisora1 (resumes at 15s and plays 1s static on power-on)
  player.switchToNextStation();
  assert.equal(player.getCurrentStationId(), 'emisora1');
  assert.equal(staticStarts, 3, 'Turning radio back on from off must play static');
  assert.equal(player.getStaticRemainingSec(), 1.0);
  assert.ok(Math.abs(player.getCurrentPositionSec() - 15) < 1e-6);

  player.dispose();
});

test('RadioPlayer double-tap turns radio off from active station and restores last station (or emisora1 fallback) when double-tapped from off', () => {
  const player = new RadioPlayer();
  let staticStarts = 0;
  player.setStaticAudioHandler({
    start: () => {
      staticStarts++;
    },
    stop: () => undefined,
  });

  player.setCatalog({
    stations: [
      { id: 'emisora1', name: 'emisora1', tracks: [makeTrack('e1_c1', 'Track 1')] },
      { id: 'emisora2', name: 'emisora2', tracks: [makeTrack('e2_c1', 'Track 2')] },
      { id: 'emisora3', name: 'emisora3', tracks: [makeTrack('e3_c1', 'Track 3')] },
    ],
  });
  player.startNewSession();
  player.setPlaybackActive(true);

  // Listen to emisora2, then double-tap: tap 1 steps to emisora3, tap 2 turns off and keeps emisora2 as last station
  player.switchToStation('emisora2');
  const originOn = player.getCurrentStationId();
  player.switchToNextStation();
  const offRes = player.handleRadioDoubleTap(originOn);
  assert.equal(offRes?.id, RADIO_OFF_STATION_ID);
  assert.equal(player.getCurrentStationId(), RADIO_OFF_STATION_ID);
  assert.equal(player.getLastActiveStationId(), 'emisora2');

  // Double-tap while off: tap 1 wakes into emisora1, tap 2 restores emisora2 AND triggers static
  const staticBeforeWake = staticStarts;
  const originOff = player.getCurrentStationId();
  player.switchToNextStation();
  const restored = player.handleRadioDoubleTap(originOff);
  assert.equal(restored?.id, 'emisora2');
  assert.equal(player.getCurrentStationId(), 'emisora2');
  assert.ok(staticStarts > staticBeforeWake, 'Turning radio on via double-tap must play static');
  assert.equal(player.getStaticRemainingSec(), 1.0);

  // Turning off via switchToStation('off') must NEVER play static
  const staticBeforeOff = staticStarts;
  player.switchToStation('emisora3');
  assert.equal(staticStarts, staticBeforeOff + 1);
  player.switchToStation(RADIO_OFF_STATION_ID);
  assert.equal(staticStarts, staticBeforeOff + 1, 'Turning radio off must not trigger static');
  assert.equal(player.getStaticRemainingSec(), 0);
  assert.equal(player.getLastActiveStationId(), 'emisora3');

  // Removing emisora3 from catalog -> double-tap from off falls back to emisora1 and plays static
  player.setCatalog({
    stations: [
      { id: 'emisora1', name: 'emisora1', tracks: [makeTrack('e1_c1', 'Track 1')] },
      { id: 'emisora2', name: 'emisora2', tracks: [makeTrack('e2_c1', 'Track 2')] },
    ],
  });
  assert.equal(player.getCurrentStationId(), RADIO_OFF_STATION_ID);
  const staticBeforeFallback = staticStarts;
  player.switchToNextStation();
  const fallback = player.handleRadioDoubleTap(RADIO_OFF_STATION_ID);
  assert.equal(fallback?.id, 'emisora1');
  assert.equal(player.getCurrentStationId(), 'emisora1');
  assert.ok(staticStarts > staticBeforeFallback);
  assert.equal(player.getStaticRemainingSec(), 1.0);

  player.dispose();
});

test('controls: vehicle headlights have no button assigned by default on PC and gamepad', () => {
  const gp = getDefaultGamepadControls();
  const pc = getDefaultPcControls();
  assert.equal(gp.bindings.headlights, 'none');
  assert.equal(pc.bindings.headlights, 'none');
  assert.equal(getGamepadInputLabel(gp.bindings.headlights, 'xbox'), 'Sin asignar');
  assert.equal(formatPcBindingLabel(pc.bindings.headlights), 'Sin asignar');
  assert.equal(
    isGamepadInputHeld(
      {
        connected: true,
        index: 0,
        profile: 'xbox',
        displayName: 'Xbox',
        moveX: 0,
        moveY: 0,
        lookX: 0,
        lookY: 0,
        throttle: 0,
        brake: 0,
        buttons: {
          jumpOrHandbrake: true,
          missionOrBack: true,
          sprintOrAlt: true,
          boardVehicle: true,
          lb: true,
          rb: true,
          back: true,
          start: true,
          l3: true,
          r3: true,
          dpadUp: true,
          dpadDown: true,
          dpadLeft: true,
          dpadRight: true,
        },
      },
      'none'
    ),
    false
  );
});

test('controls: PC radio defaults to KeyQ (D-Pad Left equivalent) and migrates legacy quickWeaponSwitch KeyQ', () => {
  const pc = getDefaultPcControls();
  assert.equal(pc.bindings.radio, 'KeyQ');
  assert.equal(pc.bindings.quickWeaponSwitch, 'none');

  const migrated = sanitizePcControls({
    bindings: {
      ...pc.bindings,
      quickWeaponSwitch: 'KeyQ',
      radio: undefined as unknown as string,
    },
  });
  assert.equal(migrated.bindings.radio, 'KeyQ');
  assert.equal(migrated.bindings.quickWeaponSwitch, 'none');
});

test('radio wheel pointer: radial clamp prevents corner pinning and rejects huge jump spikes', () => {
  const clamped = clampWheelVectorRadial(120, 120, 80);
  const mag = Math.hypot(clamped.dx, clamped.dy);
  assert.ok(Math.abs(mag - 80) < 1e-6);
  assert.ok(clamped.dx < 60 && clamped.dy < 60);

  // Small relative delta smoothly rotates without corner lock
  const step1 = stepWheelPointerDelta(0, -44, 40, 44, 80, 0.85);
  assert.ok(Math.hypot(step1.dx, step1.dy) <= 80 + 1e-6);
  assert.ok(step1.dx > 20);

  // Huge spike (> 180px) is ignored safely
  const spiked = stepWheelPointerDelta(step1.dx, step1.dy, 450, -300, 80, 0.85);
  assert.ok(Math.abs(spiked.dx - step1.dx) < 1e-6);
  assert.ok(Math.abs(spiked.dy - step1.dy) < 1e-6);
});

test('radio wheel scroll offset steps cleanly across all slots and cover src lookup handles null safely', () => {
  const slots = [
    { id: 'emisora1' },
    { id: 'emisora2' },
    { id: RADIO_OFF_STATION_ID },
    { id: 'emisora3' },
  ];
  const next = stepRadioWheelStationByOffset(slots, 'emisora1', 1);
  assert.equal(next.selectedStationId, 'emisora2');
  assert.equal(selectStationFromWheelVector(next.dx / 80, next.dy / 80, slots, 'emisora1', 0.2), 'emisora2');

  const wrappedBack = stepRadioWheelStationByOffset(slots, 'emisora1', -1);
  assert.equal(wrappedBack.selectedStationId, 'emisora3');
  assert.equal(getPreloadedCoverSrc(null), null);
  assert.equal(
    getPreloadedCoverSrc('/Radio/emisora1/cancion1/cover.jpeg'),
    '/Radio/emisora1/cancion1/cover.jpeg'
  );
});

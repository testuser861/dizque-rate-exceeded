import {
  computeRadioStaticMix,
  createStationBroadcastState,
  FALLBACK_RADIO_CATALOG,
  pickRandomTrack,
  RADIO_OFF_STATION_ID,
  RADIO_OFF_STATION_NAME,
  RADIO_STATIC_INTERFERENCE_SEC,
  RADIO_TRACK_GAP_SEC,
  shouldTriggerRadioStatic,
  stepStationBroadcastState,
  type RadioCatalog,
  type RadioHudState,
  type RadioStation,
  type RadioTrack,
  type RadioWheelStationSlot,
  type StationBroadcastState,
} from './radio';
import { getDefaultAudioSettings, type AudioSettings } from './settings';

export interface RadioStaticAudioHandler {
  start: (durationSec: number) => void;
  stop: () => void;
}

let sharedCatalogPromise: Promise<RadioCatalog | null> | null = null;
const preloadedCoverImgMap = new Map<string, HTMLImageElement>();
const preloadedCoverBlobUrlMap = new Map<string, string>();
const coverPreloadStarted = new Set<string>();

function preloadCoverUrl(url: string): void {
  if (!url || coverPreloadStarted.has(url)) return;
  if (typeof window === 'undefined') return;
  coverPreloadStarted.add(url);

  if (typeof Image !== 'undefined') {
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = url;
    preloadedCoverImgMap.set(url, img);
    if (typeof img.decode === 'function') {
      void img.decode().catch(() => undefined);
    }
  }

  if (typeof fetch === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    void fetch(url)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || blob.size === 0) return;
        const objectUrl = URL.createObjectURL(blob);
        preloadedCoverBlobUrlMap.set(url, objectUrl);
        if (typeof Image !== 'undefined') {
          const decodedImg = new Image();
          decodedImg.decoding = 'sync';
          decodedImg.src = objectUrl;
          preloadedCoverImgMap.set(url, decodedImg);
          if (typeof decodedImg.decode === 'function') {
            void decodedImg.decode().catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);
  }
}

export function preloadCatalogCovers(stations: ReadonlyArray<RadioStation>): void {
  if (typeof window === 'undefined') return;
  for (let i = 0; i < stations.length; i++) {
    const tracks = stations[i].tracks;
    for (let j = 0; j < tracks.length; j++) {
      const coverUrl = tracks[j].coverUrl;
      if (coverUrl) {
        preloadCoverUrl(coverUrl);
      }
    }
  }
}

export function getPreloadedCoverSrc(coverUrl: string | null): string | null {
  if (!coverUrl) return null;
  return preloadedCoverBlobUrlMap.get(coverUrl) ?? coverUrl;
}

export class RadioPlayer {
  private stations: RadioStation[] = FALLBACK_RADIO_CATALOG.stations;
  private stationIndex = 0;
  private currentTrack: RadioTrack | null = null;
  private broadcasts = new Map<string, StationBroadcastState>();
  private durationByTrackId = new Map<string, number>();
  private audio: HTMLAudioElement | null = null;
  private playbackActive = false;
  private sessionActive = false;
  private audioSettings: AudioSettings = getDefaultAudioSettings();
  private holdProgress01 = 0;
  private isPlayingAudio = false;
  private playPending = false;
  private loadedSrc = '';
  private needsSeekToBroadcast = false;
  private staticRemainingSec = 0;
  private staticHandler: RadioStaticAudioHandler | null = null;
  private lastActiveStationId: string | null = 'emisora1';
  private preWakeStationId: string | null = null;

  constructor() {
    this.ensureAudio();
    this.ensureBroadcastsInitialized();
    preloadCatalogCovers(this.stations);
    const activeBroadcast = this.getActiveBroadcast();
    this.currentTrack = activeBroadcast && !activeBroadcast.inGap ? activeBroadcast.currentTrack : null;
    this.needsSeekToBroadcast = Boolean(activeBroadcast && !activeBroadcast.inGap && this.currentTrack);
  }

  setStaticAudioHandler(handler: RadioStaticAudioHandler | null): void {
    this.staticHandler = handler;
  }

  getStaticRemainingSec(): number {
    return this.staticRemainingSec;
  }

  getStationBroadcastState(stationId: string): StationBroadcastState | null {
    const b = this.broadcasts.get(stationId);
    return b ? { ...b } : null;
  }

  private ensureAudio(): HTMLAudioElement | null {
    if (this.audio) return this.audio;
    if (typeof Audio === 'undefined') return null;

    const el = new Audio();
    el.preload = 'auto';
    el.loop = false;

    el.addEventListener('loadedmetadata', () => {
      this.captureDurationFromElement(el);
      this.applyPendingSeek(el);
    });
    el.addEventListener('canplay', () => {
      this.captureDurationFromElement(el);
      this.applyPendingSeek(el);
    });
    el.addEventListener('ended', () => {
      this.isPlayingAudio = false;
      this.playPending = false;
      const b = this.getActiveBroadcast();
      if (b && b.currentTrack) {
        const dur = Number.isFinite(el.duration) && el.duration > 0.5 ? el.duration : b.durationSec;
        b.durationSec = dur;
        b.positionSec = dur;
        b.inGap = true;
        b.gapRemainingSec = RADIO_TRACK_GAP_SEC;
      }
      this.currentTrack = null;
    });
    el.addEventListener('play', () => {
      this.isPlayingAudio = true;
    });
    el.addEventListener('playing', () => {
      this.isPlayingAudio = true;
      this.playPending = false;
      this.applyPendingSeek(el);
    });
    el.addEventListener('pause', () => {
      this.isPlayingAudio = false;
      this.playPending = false;
    });
    el.addEventListener('error', () => {
      this.isPlayingAudio = false;
      this.playPending = false;
    });

    this.audio = el;
    this.syncVolume();
    return el;
  }

  private captureDurationFromElement(el: HTMLAudioElement): void {
    if (!this.currentTrack) return;
    if (Number.isFinite(el.duration) && el.duration > 0.5) {
      this.durationByTrackId.set(this.currentTrack.id, el.duration);
      const b = this.broadcasts.get(this.getCurrentStationId());
      if (b && b.currentTrack?.id === this.currentTrack.id) {
        b.durationSec = el.duration;
      }
    }
  }

  private applyPendingSeek(el: HTMLAudioElement): void {
    if (!this.needsSeekToBroadcast) return;
    if (el.readyState < 1) return;

    const b = this.getActiveBroadcast();
    if (!b || b.inGap || !b.currentTrack || this.loadedSrc !== b.currentTrack.audioUrl) {
      this.needsSeekToBroadcast = false;
      return;
    }

    const dur = Number.isFinite(el.duration) && el.duration > 0.5 ? el.duration : null;
    const rawTarget = b.positionSec;
    const targetSec =
      dur !== null
        ? Math.max(0, Math.min(rawTarget, Math.max(0, dur - 0.15)))
        : Math.max(0, rawTarget);

    if (Math.abs(el.currentTime - targetSec) > 0.3) {
      try {
        el.currentTime = targetSec;
      } catch {
        return;
      }
    }
    this.needsSeekToBroadcast = false;
  }

  private getDurationLookup = (trackId: string): number | undefined => {
    return this.durationByTrackId.get(trackId);
  };

  private getActiveBroadcast(): StationBroadcastState | null {
    const stationId = this.getCurrentStationId();
    return this.broadcasts.get(stationId) ?? null;
  }

  private ensureBroadcastsInitialized(): void {
    for (const station of this.stations) {
      if (!this.broadcasts.has(station.id)) {
        this.broadcasts.set(
          station.id,
          createStationBroadcastState(station, this.getDurationLookup)
        );
      }
    }
  }

  startNewSession(): void {
    this.sessionActive = true;
    this.staticRemainingSec = 0;
    this.staticHandler?.stop();
    this.broadcasts.clear();
    for (const station of this.stations) {
      this.broadcasts.set(
        station.id,
        createStationBroadcastState(station, this.getDurationLookup)
      );
    }
    const active = this.getActiveBroadcast();
    this.currentTrack = active && !active.inGap ? active.currentTrack : null;
    this.needsSeekToBroadcast = Boolean(active && !active.inGap && this.currentTrack);
    this.loadedSrc = '';
    this.playPending = false;
    this.lastActiveStationId = this.isRadioOff()
      ? (this.stations[0]?.id ?? null)
      : this.getCurrentStationId();
    this.preWakeStationId = null;
    if (this.playbackActive) {
      this.syncPlayback(true);
    }
  }

  stepGlobalBroadcast(realDtSec: number): void {
    if (!this.sessionActive) {
      this.sessionActive = true;
    }
    this.ensureBroadcastsInitialized();
    const dt = Number.isFinite(realDtSec) && realDtSec > 0 ? realDtSec : 0;

    if (this.staticRemainingSec > 0 && dt > 0) {
      this.staticRemainingSec = Math.max(0, this.staticRemainingSec - dt);
      this.syncVolume();
    }

    const activeStationId = this.getCurrentStationId();

    for (const station of this.stations) {
      const b = this.broadcasts.get(station.id);
      if (!b) continue;

      const isActivelyPlayingAudio =
        station.id === activeStationId &&
        this.playbackActive &&
        Boolean(this.audio) &&
        !this.audio!.paused &&
        !this.audio!.seeking &&
        this.audio!.readyState >= 1 &&
        !b.inGap &&
        Boolean(b.currentTrack) &&
        this.loadedSrc === b.currentTrack?.audioUrl &&
        !this.needsSeekToBroadcast;

      if (isActivelyPlayingAudio && this.audio) {
        if (Number.isFinite(this.audio.duration) && this.audio.duration > 0.5 && b.currentTrack) {
          this.durationByTrackId.set(b.currentTrack.id, this.audio.duration);
          b.durationSec = this.audio.duration;
        }
        b.positionSec = Math.max(0, this.audio.currentTime);
      } else {
        const changed = stepStationBroadcastState(
          b,
          station.tracks,
          dt,
          this.getDurationLookup,
          Math.random
        );
        if (station.id === activeStationId) {
          const desiredTrack = b.inGap ? null : b.currentTrack;
          const prevTrackId = this.currentTrack?.id ?? null;
          const nextTrackId = desiredTrack?.id ?? null;
          if (changed || prevTrackId !== nextTrackId) {
            this.currentTrack = desiredTrack;
            this.needsSeekToBroadcast = Boolean(desiredTrack && !b.inGap);
            if (this.playbackActive) {
              this.syncPlayback(changed);
            }
          } else if (
            this.playbackActive &&
            this.needsSeekToBroadcast &&
            this.audio &&
            this.audio.readyState >= 1
          ) {
            this.applyPendingSeek(this.audio);
          }
        }
      }
    }
  }

  setCatalog(catalog: RadioCatalog): void {
    if (!Array.isArray(catalog.stations) || catalog.stations.length === 0) return;

    const prevStationId = this.getCurrentStationId();
    this.stations = catalog.stations;
    preloadCatalogCovers(this.stations);

    const nextBroadcasts = new Map<string, StationBroadcastState>();
    for (const station of this.stations) {
      const prevB = this.broadcasts.get(station.id);
      if (prevB) {
        const matchingTrack = prevB.currentTrack
          ? station.tracks.find((t) => t.id === prevB.currentTrack?.id) ?? null
          : null;
        if (matchingTrack) {
          nextBroadcasts.set(station.id, {
            ...prevB,
            currentTrack: matchingTrack,
            durationSec: this.durationByTrackId.get(matchingTrack.id) ?? prevB.durationSec,
          });
          continue;
        }
        if (station.tracks.length === 0) {
          nextBroadcasts.set(station.id, {
            stationId: station.id,
            currentTrack: null,
            positionSec: 0,
            durationSec: prevB.durationSec,
            inGap: false,
            gapRemainingSec: 0,
          });
          continue;
        }
      }
      nextBroadcasts.set(
        station.id,
        createStationBroadcastState(station, this.getDurationLookup)
      );
    }
    this.broadcasts = nextBroadcasts;

    const wasOff = prevStationId === RADIO_OFF_STATION_ID;
    const foundIdx =
      !wasOff && prevStationId
        ? this.stations.findIndex((s) => s.id === prevStationId)
        : -1;
    this.stationIndex = wasOff ? this.stations.length : foundIdx >= 0 ? foundIdx : 0;

    if (this.isRadioOff()) {
      this.currentTrack = null;
      this.needsSeekToBroadcast = false;
      this.stopAudio();
      return;
    }
    this.lastActiveStationId = this.getCurrentStationId();

    const activeBroadcast = this.getActiveBroadcast();
    if (!activeBroadcast) {
      this.currentTrack = null;
      this.needsSeekToBroadcast = false;
      this.stopAudio();
      return;
    }

    const prevUrl = this.currentTrack?.audioUrl ?? '';
    this.currentTrack = activeBroadcast.inGap ? null : activeBroadcast.currentTrack;
    if ((this.currentTrack?.audioUrl ?? '') !== prevUrl) {
      this.loadedSrc = '';
      this.needsSeekToBroadcast = Boolean(this.currentTrack && !activeBroadcast.inGap);
    }

    this.syncPlayback();
  }

  async loadCatalog(): Promise<void> {
    if (typeof fetch !== 'function') return;
    try {
      if (!sharedCatalogPromise) {
        sharedCatalogPromise = fetch('/api/radio/stations')
          .then(async (res) => {
            if (!res.ok) return null;
            const data = (await res.json()) as Partial<RadioCatalog>;
            if (!Array.isArray(data.stations) || data.stations.length === 0) return null;
            return { stations: data.stations };
          })
          .catch(() => null);
      }
      const catalog = await sharedCatalogPromise;
      if (catalog) {
        this.setCatalog(catalog);
      }
    } catch {
      // Keep fallback catalog when offline
    }
  }

  applyAudioSettings(settings: AudioSettings): void {
    this.audioSettings = { ...settings };
    if (settings.muted || settings.masterVolume <= 0.001 || settings.radioVolume <= 0.001) {
      this.staticRemainingSec = 0;
      this.staticHandler?.stop();
    }
    this.syncVolume();
  }

  isPlaybackActive(): boolean {
    return this.playbackActive;
  }

  setPlaybackActive(active: boolean): void {
    if (this.playbackActive === active) {
      if (active) {
        const audio = this.ensureAudio();
        if (audio && audio.paused && !this.playPending && this.currentTrack) {
          this.syncPlayback();
        }
      }
      return;
    }

    this.playbackActive = active;
    if (!active) {
      this.playPending = false;
      this.staticRemainingSec = 0;
      this.staticHandler?.stop();
      const b = this.getActiveBroadcast();
      if (
        b &&
        this.audio &&
        !this.audio.paused &&
        !this.audio.seeking &&
        this.audio.readyState >= 1 &&
        !this.needsSeekToBroadcast
      ) {
        b.positionSec = Math.max(0, this.audio.currentTime);
      }
      this.needsSeekToBroadcast = false;
      if (this.audio && !this.audio.paused) {
        this.audio.pause();
      }
    } else {
      const b = this.getActiveBroadcast();
      this.currentTrack = b && !b.inGap ? b.currentTrack : null;
      this.needsSeekToBroadcast = Boolean(b && !b.inGap && this.currentTrack);
      this.syncPlayback(false);
    }
  }

  unlockFromGesture(): void {
    if (!this.playbackActive) return;
    const audio = this.ensureAudio();
    if (audio && audio.paused && !this.playPending && this.currentTrack) {
      this.syncPlayback();
    }
  }

  setHoldProgress(progress01: number): void {
    this.holdProgress01 = Math.max(0, Math.min(1, progress01));
  }

  private isRadioOff(): boolean {
    return this.stationIndex >= this.stations.length;
  }

  getStations(): ReadonlyArray<RadioStation> {
    return this.stations;
  }

  getCurrentStationId(): string {
    if (this.isRadioOff()) return RADIO_OFF_STATION_ID;
    return this.stations[this.stationIndex]?.id ?? 'emisora1';
  }

  getCurrentPositionSec(): number {
    if (this.isRadioOff()) return 0;
    const b = this.getActiveBroadcast();
    if (
      b &&
      this.playbackActive &&
      this.audio &&
      !this.audio.paused &&
      this.audio.readyState >= 1
    ) {
      return this.audio.currentTime;
    }
    return b?.positionSec ?? 0;
  }

  getWheelSlots(): RadioWheelStationSlot[] {
    this.ensureBroadcastsInitialized();
    const stationSlots: RadioWheelStationSlot[] = this.stations.map((station) => {
      const b = this.broadcasts.get(station.id);
      const track = b?.currentTrack ?? pickRandomTrack(station.tracks, null);
      return {
        id: station.id,
        name: station.name,
        trackTitle: track?.title ?? null,
        coverUrl: track?.coverUrl ?? null,
      };
    });
    const offSlot: RadioWheelStationSlot = {
      id: RADIO_OFF_STATION_ID,
      name: 'Apagar radio',
      trackTitle: RADIO_OFF_STATION_NAME,
      coverUrl: null,
    };
    const insertIdx = Math.ceil(stationSlots.length / 2);
    stationSlots.splice(insertIdx, 0, offSlot);
    return stationSlots;
  }

  getLastActiveStationId(): string | null {
    return this.lastActiveStationId;
  }

  switchToStation(stationId: string): RadioStation | null {
    const isOffTarget = stationId === RADIO_OFF_STATION_ID;
    const idx = isOffTarget
      ? this.stations.length
      : this.stations.findIndex((s) => s.id === stationId);
    if (!isOffTarget && idx < 0) return null;
    this.ensureBroadcastsInitialized();

    const prevId = this.getCurrentStationId();
    const switchedStation = prevId !== stationId;
    if (switchedStation && prevId !== RADIO_OFF_STATION_ID) {
      const prevB = this.broadcasts.get(prevId);
      if (
        prevB &&
        this.audio &&
        !this.audio.paused &&
        !this.audio.seeking &&
        this.audio.readyState >= 1 &&
        !this.needsSeekToBroadcast
      ) {
        prevB.positionSec = Math.max(0, this.audio.currentTime);
      }
    }

    this.stationIndex = idx;
    if (isOffTarget) {
      if (prevId !== RADIO_OFF_STATION_ID) {
        this.lastActiveStationId = prevId;
      }
      this.preWakeStationId = null;
      this.currentTrack = null;
      this.needsSeekToBroadcast = false;
      this.loadedSrc = '';
      this.playPending = false;
      this.staticRemainingSec = 0;
      this.staticHandler?.stop();
      this.stopAudio();
      return { id: RADIO_OFF_STATION_ID, name: RADIO_OFF_STATION_NAME, tracks: [] };
    }

    const station = this.stations[idx];
    if (prevId === RADIO_OFF_STATION_ID) {
      this.preWakeStationId = this.lastActiveStationId;
    } else {
      this.preWakeStationId = null;
    }
    this.lastActiveStationId = station.id;

    const b = this.broadcasts.get(station.id);
    this.currentTrack = b && !b.inGap ? b.currentTrack : null;
    this.needsSeekToBroadcast = Boolean(b && !b.inGap && this.currentTrack);
    if (switchedStation) {
      this.loadedSrc = '';
      if (shouldTriggerRadioStatic(prevId, station.id, this.playbackActive)) {
        this.staticRemainingSec = RADIO_STATIC_INTERFERENCE_SEC;
        this.staticHandler?.start(RADIO_STATIC_INTERFERENCE_SEC);
      }
    }
    this.syncPlayback(switchedStation);
    return station;
  }

  handleRadioDoubleTap(startedFromStationId: string | null): RadioStation | null {
    if (this.stations.length === 0) return null;
    if (startedFromStationId === RADIO_OFF_STATION_ID) {
      const candidateId = this.preWakeStationId ?? this.lastActiveStationId;
      const targetStation =
        (candidateId ? this.stations.find((s) => s.id === candidateId) : undefined) ??
        this.stations.find((s) => s.id === 'emisora1') ??
        this.stations[0] ??
        null;
      this.preWakeStationId = null;
      if (!targetStation) return null;
      return this.switchToStation(targetStation.id);
    }

    const res = this.switchToStation(RADIO_OFF_STATION_ID);
    if (
      startedFromStationId &&
      startedFromStationId !== RADIO_OFF_STATION_ID &&
      this.stations.some((s) => s.id === startedFromStationId)
    ) {
      this.lastActiveStationId = startedFromStationId;
    }
    return res;
  }

  switchToNextStation(): RadioStation | null {
    if (this.stations.length === 0) return null;
    const totalCycle = this.stations.length + 1;
    const nextIdx = (this.stationIndex + 1) % totalCycle;
    if (nextIdx >= this.stations.length) {
      return this.switchToStation(RADIO_OFF_STATION_ID);
    }
    const nextStation = this.stations[nextIdx];
    return nextStation ? this.switchToStation(nextStation.id) : null;
  }

  getHudState(): RadioHudState | null {
    if (this.isRadioOff()) {
      return {
        stationId: RADIO_OFF_STATION_ID,
        stationName: RADIO_OFF_STATION_NAME,
        stationIndex: this.stations.length,
        stationCount: this.stations.length,
        trackId: null,
        trackTitle: null,
        coverUrl: null,
        isPlaying: false,
        holdProgress01: this.holdProgress01,
      };
    }
    const station = this.stations[this.stationIndex];
    if (!station) return null;
    const b = this.broadcasts.get(station.id);
    const displayTrack = this.currentTrack ?? b?.currentTrack ?? null;
    return {
      stationId: station.id,
      stationName: station.name,
      stationIndex: this.stationIndex,
      stationCount: this.stations.length,
      trackId: displayTrack?.id ?? null,
      trackTitle: displayTrack?.title ?? null,
      coverUrl: displayTrack?.coverUrl ?? null,
      isPlaying: this.isPlayingAudio,
      holdProgress01: this.holdProgress01,
    };
  }

  dispose(): void {
    this.playbackActive = false;
    this.playPending = false;
    this.needsSeekToBroadcast = false;
    this.staticRemainingSec = 0;
    this.staticHandler?.stop();
    this.staticHandler = null;
    this.stopAudio();
    this.audio = null;
  }

  private stopAudio(): void {
    if (!this.audio) return;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.loadedSrc = '';
    this.isPlayingAudio = false;
  }

  private syncVolume(): void {
    if (!this.audio) return;
    const staticMix = computeRadioStaticMix(this.staticRemainingSec);
    const vol = this.audioSettings.muted
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            this.audioSettings.masterVolume *
              this.audioSettings.radioVolume *
              0.85 *
              staticMix.musicGainScale
          )
        );
    this.audio.volume = vol;
    this.audio.muted = this.audioSettings.muted;
  }

  private syncPlayback(forceRestart = false): void {
    if (!this.playbackActive) {
      if (this.audio && !this.audio.paused) {
        this.audio.pause();
      }
      return;
    }

    const audio = this.ensureAudio();
    if (!audio) return;
    this.syncVolume();

    if (!this.currentTrack) {
      this.stopAudio();
      return;
    }

    if (this.loadedSrc !== this.currentTrack.audioUrl || forceRestart || !audio.src) {
      this.loadedSrc = this.currentTrack.audioUrl;
      audio.src = this.currentTrack.audioUrl;
      audio.currentTime = 0;
      this.playPending = false;
    }

    this.applyPendingSeek(audio);

    if (audio.paused && !this.playPending) {
      this.playPending = true;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        void playPromise
          .then(() => {
            this.playPending = false;
            this.isPlayingAudio = !audio.paused;
            this.applyPendingSeek(audio);
          })
          .catch(() => {
            this.playPending = false;
            this.isPlayingAudio = false;
          });
      } else {
        this.playPending = false;
      }
    }
  }
}

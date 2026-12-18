import { latToZ, lngToX } from './geo';
import { getDefaultAudioSettings, type AudioSettings } from './settings';
import type { Vehicle } from './types';

export interface SirenSpatialMix {
  active: boolean;
  closestDistM: number;
  gain: number;
  pan: number;
  pitchFactor: number;
}

export function computeSirenSpatialMix(
  vehicles: ReadonlyArray<Pick<Vehicle, 'kind' | 'sirenOn' | 'hp' | 'lat' | 'lng' | 'speed' | 'heading'>>,
  listenerX: number,
  listenerZ: number,
  listenerYaw: number,
  maxRangeM = 135
): SirenSpatialMix {
  const fullDist = 7.0;
  const span = Math.max(1, maxRangeM - fullDist);
  const rightX = -Math.sin(listenerYaw);
  const rightZ = Math.cos(listenerYaw);

  let closestDist = Infinity;
  let loudestGain = 0;
  let totalEnergy = 0;
  let dominantPan = 0;
  let dominantPitch = 1;

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.kind !== 'police' || !v.sirenOn || v.hp <= 0) continue;
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const dx = vx - listenerX;
    const dz = vz - listenerZ;
    const dist = Math.hypot(dx, dz);
    if (dist >= maxRangeM) continue;

    let g = 1;
    if (dist > fullDist) {
      const t = Math.min(1, (dist - fullDist) / span);
      g = Math.pow(1 - t, 2.1);
    }
    if (g <= 0.002) continue;

    totalEnergy += g * g;
    if (dist < closestDist) {
      closestDist = dist;
    }
    if (g > loudestGain) {
      loudestGain = g;
      if (dist > 1.5) {
        const dirX = dx / dist;
        const dirZ = dz / dist;
        const rightDot = dirX * rightX + dirZ * rightZ;
        const panScale = Math.min(1, dist / 14);
        dominantPan = Math.max(-0.9, Math.min(0.9, rightDot * panScale));
        // Mild Doppler pitch shift along line of sight
        const vFwdX = Math.cos(v.heading);
        const vFwdZ = Math.sin(v.heading);
        const towardListener = (vFwdX * (-dirX) + vFwdZ * (-dirZ)) * v.speed;
        dominantPitch = Math.max(0.92, Math.min(1.06, 1 + towardListener * 0.0018));
      } else {
        dominantPan = 0;
        dominantPitch = 1;
      }
    }
  }

  if (loudestGain <= 0.002 || !Number.isFinite(closestDist)) {
    return { active: false, closestDistM: Infinity, gain: 0, pan: 0, pitchFactor: 1 };
  }

  const combinedGain = Math.min(1, Math.sqrt(totalEnergy));
  return {
    active: true,
    closestDistM: closestDist,
    gain: combinedGain,
    pan: dominantPan,
    pitchFactor: dominantPitch,
  };
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private settings: AudioSettings = getDefaultAudioSettings();

  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private uiGain: GainNode | null = null;
  private radioStaticBusGain: GainNode | null = null;

  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private sirenOsc: OscillatorNode | null = null;
  private sirenFilter: BiquadFilterNode | null = null;
  private sirenPanner: StereoPannerNode | null = null;
  private sirenGain: GainNode | null = null;
  private skidGain: GainNode | null = null;
  private skidSource: AudioBufferSourceNode | null = null;
  private skidNoiseBuf: AudioBuffer | null = null;
  private radioStaticSource: AudioBufferSourceNode | null = null;
  private radioStaticGain: GainNode | null = null;
  private sirenPhase = 0;

  private ensureBuses(): void {
    if (!this.ctx || this.masterGain) return;
    this.masterGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();
    this.engineBusGain = this.ctx.createGain();
    this.ambientGain = this.ctx.createGain();
    this.uiGain = this.ctx.createGain();
    this.radioStaticBusGain = this.ctx.createGain();

    this.sfxGain.connect(this.masterGain);
    this.engineBusGain.connect(this.masterGain);
    this.ambientGain.connect(this.masterGain);
    this.uiGain.connect(this.masterGain);
    this.radioStaticBusGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);
    this.syncBusGains();
  }

  private syncBusGains(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const masterVal = this.settings.muted ? 0 : this.settings.masterVolume;
    this.masterGain.gain.setTargetAtTime(masterVal, now, 0.02);
    this.sfxGain?.gain.setTargetAtTime(this.settings.sfxVolume, now, 0.02);
    this.engineBusGain?.gain.setTargetAtTime(this.settings.engineVolume, now, 0.02);
    this.ambientGain?.gain.setTargetAtTime(this.settings.ambientVolume, now, 0.02);
    this.uiGain?.gain.setTargetAtTime(this.settings.uiVolume, now, 0.02);
    this.radioStaticBusGain?.gain.setTargetAtTime(this.settings.radioVolume, now, 0.02);
  }

  applySettings(next: AudioSettings): void {
    this.settings = { ...next };
    if (this.settings.muted || this.settings.masterVolume <= 0.001) {
      this.silenceLoops();
    }
    this.syncBusGains();
  }

  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    this.ensureBuses();
    this.ensureNoiseBuffers();
  }

  isMuted(): boolean {
    return this.settings.muted || this.settings.masterVolume <= 0.001;
  }

  toggleMute(): boolean {
    this.settings = { ...this.settings, muted: !this.settings.muted };
    if (this.settings.muted) {
      this.silenceLoops();
    }
    this.syncBusGains();
    return this.settings.muted;
  }

  silenceLoops(): void {
    this.stopRadioStatic();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.engineGain) {
      this.engineGain.gain.cancelScheduledValues(now);
      this.engineGain.gain.setValueAtTime(0, now);
    }
    if (this.sirenGain) {
      this.sirenGain.gain.cancelScheduledValues(now);
      this.sirenGain.gain.setValueAtTime(0, now);
    }
    if (this.skidGain) {
      this.skidGain.gain.cancelScheduledValues(now);
      this.skidGain.gain.setValueAtTime(0, now);
    }
  }

  private ensureLoops(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.ensureBuses();
    const engDest = this.engineBusGain ?? this.ctx.destination;
    const ambDest = this.ambientGain ?? this.ctx.destination;

    if (!this.engineOsc || !this.engineGain) {
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 55;

      this.engineSubOsc = this.ctx.createOscillator();
      this.engineSubOsc.type = 'triangle';
      this.engineSubOsc.frequency.value = 27.5;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 280;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc.connect(filter);
      this.engineSubOsc.connect(filter);
      filter.connect(this.engineGain);
      this.engineGain.connect(engDest);
      this.engineOsc.start();
      this.engineSubOsc.start();
    }
    if (!this.sirenOsc || !this.sirenGain) {
      this.sirenOsc = this.ctx.createOscillator();
      this.sirenOsc.type = 'triangle';
      this.sirenOsc.frequency.value = 660;
      this.sirenFilter = this.ctx.createBiquadFilter();
      this.sirenFilter.type = 'lowpass';
      this.sirenFilter.frequency.value = 1550;
      this.sirenPanner = typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
      this.sirenGain = this.ctx.createGain();
      this.sirenGain.gain.value = 0;
      this.sirenOsc.connect(this.sirenFilter);
      if (this.sirenPanner) {
        this.sirenFilter.connect(this.sirenPanner);
        this.sirenPanner.connect(this.sirenGain);
      } else {
        this.sirenFilter.connect(this.sirenGain);
      }
      this.sirenGain.connect(ambDest);
      this.sirenOsc.start();
    }
    if (!this.skidGain && this.skidNoiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.skidNoiseBuf;
      src.loop = true;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 4.2;

      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.value = 0;
      src.connect(bp);
      bp.connect(this.skidGain);
      this.skidGain.connect(engDest);
      src.start();
      this.skidSource = src;
    }
  }

  updateDrivingLoops(
    inVehicle: boolean,
    speed: number,
    sirenMix: SirenSpatialMix | boolean,
    dt: number,
    rpmNorm = 0.2,
    skidIntensity = 0,
    isMoto = false
  ): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') {
      this.silenceLoops();
      return;
    }
    this.ensureLoops();

    const now = this.ctx.currentTime;
    if (this.engineOsc && this.engineGain) {
      if (inVehicle) {
        const clampedRpm = Math.max(0.15, Math.min(1, rpmNorm));
        const freq = isMoto
          ? 64 + clampedRpm * 145 + Math.min(55, Math.abs(speed) * 1.2)
          : 44 + clampedRpm * 92 + Math.min(35, Math.abs(speed) * 0.9);
        this.engineOsc.frequency.setTargetAtTime(freq, now, 0.045);
        this.engineSubOsc?.frequency.setTargetAtTime(freq * 0.5, now, 0.045);
        this.engineGain.gain.setTargetAtTime((isMoto ? 0.024 : 0.028) + clampedRpm * 0.036, now, 0.06);
      } else {
        this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      }
    }

    if (this.skidGain && this.skidSource) {
      const targetSkid = inVehicle && skidIntensity > 0.05 ? Math.min(0.045, skidIntensity * 0.042) : 0;
      this.skidGain.gain.setTargetAtTime(targetSkid, now, 0.04);
    }

    if (this.sirenOsc && this.sirenGain) {
      const mix: SirenSpatialMix =
        typeof sirenMix === 'boolean'
          ? { active: sirenMix, closestDistM: sirenMix ? 0 : Infinity, gain: sirenMix ? 1 : 0, pan: 0, pitchFactor: 1 }
          : sirenMix;

      if (mix.active && mix.gain > 0.002) {
        this.sirenPhase += dt * 4.8;
        const wail = (690 + Math.sin(this.sirenPhase) * 210) * mix.pitchFactor;
        this.sirenOsc.frequency.setTargetAtTime(wail, now, 0.04);
        if (this.sirenFilter) {
          // Far sirens sound muffled/darker while nearby sirens sound crisp and piercing
          const cutoff = 520 + mix.gain * 1280;
          this.sirenFilter.frequency.setTargetAtTime(cutoff, now, 0.06);
        }
        if (this.sirenPanner) {
          this.sirenPanner.pan.setTargetAtTime(mix.pan, now, 0.05);
        }
        this.sirenGain.gain.setTargetAtTime(0.032 * mix.gain, now, 0.07);
      } else {
        this.sirenGain.gain.setTargetAtTime(0, now, 0.07);
      }
    }
  }

  private get sfxDest(): AudioNode {
    this.ensureBuses();
    return this.sfxGain ?? this.ctx!.destination;
  }

  private get engineDest(): AudioNode {
    this.ensureBuses();
    return this.engineBusGain ?? this.ctx!.destination;
  }

  private get ambientDest(): AudioNode {
    this.ensureBuses();
    return this.ambientGain ?? this.ctx!.destination;
  }

  private get uiDest(): AudioNode {
    this.ensureBuses();
    return this.uiGain ?? this.ctx!.destination;
  }

  playUiClick(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(580, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.035);
    gain.gain.setValueAtTime(0.035, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(gain);
    gain.connect(this.uiDest);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  playJump(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.09);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  playLand(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.08);
    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playWaterSplash(intensity = 0.8): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const clamped = Math.max(0.05, Math.min(1.1, intensity));
    const now = this.ctx.currentTime;
    const dur = 0.15 + clamped * 0.14;
    const len = Math.max(64, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.sin(Math.min(1, t / 0.14) * Math.PI * 0.5) * Math.pow(1 - t, 1.85);
      ch[i] = (Math.random() * 2 - 1) * env;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520 + clamped * 240, now);
    bp.frequency.exponentialRampToValueAtTime(190, now + dur);
    bp.Q.value = 0.65;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1350 + clamped * 450, now);

    const gain = this.ctx.createGain();
    const peak = Math.min(0.038, 0.008 + clamped * 0.024);
    gain.gain.setValueAtTime(0.0005, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0004, now + dur);

    src.connect(bp);
    bp.connect(lp);
    lp.connect(gain);
    gain.connect(this.sfxDest);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  playHorn(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.engineDest);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  playNpcHonk(distMeters: number): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    if (distMeters > 48) return;
    const atten = Math.max(0.15, 1 - distMeters / 48);
    const now = this.ctx.currentTime;
    const pulses = [
      { start: 0, dur: 0.14 },
      { start: 0.2, dur: 0.2 },
    ];
    for (const p of pulses) {
      for (const freq of [392, 493.88]) {
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 1150;
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + p.start);
        gain.gain.setValueAtTime(0.036 * atten, now + p.start);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + p.start + p.dur);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.ambientDest);
        osc.start(now + p.start);
        osc.stop(now + p.start + p.dur + 0.01);
      }
    }
  }

  playHijack(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(360, now + 0.09);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playDoorForce(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.07);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playDoorOpen(forced: boolean): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(forced ? 310 : 220, now);
    osc.frequency.exponentialRampToValueAtTime(forced ? 460 : 320, now + 0.09);
    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  playDoorClose(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.09);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  private crashNoiseBuf: AudioBuffer | null = null;
  private thunderNoiseBuf: AudioBuffer | null = null;
  private radioStaticNoiseBuf: AudioBuffer | null = null;

  private ensureNoiseBuffers(): void {
    if (!this.ctx) return;
    if (!this.crashNoiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 0.34);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      }
      this.crashNoiseBuf = buf;
    }
    if (!this.thunderNoiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 0.7);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.4);
      }
      this.thunderNoiseBuf = buf;
    }
    if (!this.skidNoiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 1.0);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.skidNoiseBuf = buf;
    }
    if (!this.radioStaticNoiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 1.2);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      let crackleHold = 0;
      for (let i = 0; i < len; i++) {
        const t = i / this.ctx.sampleRate;
        if (Math.random() < 0.015) {
          crackleHold = (Math.random() * 2 - 1) * 0.95;
        } else {
          crackleHold *= 0.86;
        }
        const hiss = (Math.random() * 2 - 1) * 0.58;
        const hum = Math.sin(t * Math.PI * 2 * 60) * 0.04;
        data[i] = Math.max(-1, Math.min(1, hiss + crackleHold * 0.48 + hum));
      }
      this.radioStaticNoiseBuf = buf;
    }
  }

  stopRadioStatic(): void {
    const src = this.radioStaticSource;
    const gain = this.radioStaticGain;
    this.radioStaticSource = null;
    this.radioStaticGain = null;
    if (gain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0, now);
        gain.disconnect();
      } catch {
        // Ignore teardown errors
      }
    }
    if (src) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped source
      }
    }
  }

  playRadioStatic(durationSec = 1.0): void {
    this.stopRadioStatic();
    if (this.isMuted() || this.settings.radioVolume <= 0.001) return;
    if (!this.ctx) {
      this.unlock();
    }
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    this.ensureBuses();
    this.ensureNoiseBuffers();
    if (!this.radioStaticNoiseBuf) return;

    const dur = Math.max(0.2, Math.min(2.0, durationSec));
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.radioStaticNoiseBuf;
    src.loop = true;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(340, now);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650, now);
    bp.frequency.linearRampToValueAtTime(2550, now + dur * 0.45);
    bp.frequency.linearRampToValueAtTime(1350, now + dur);
    bp.Q.value = 0.85;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.26, now + Math.min(0.025, dur * 0.08));
    gain.gain.setValueAtTime(0.22, now + dur * 0.35);
    gain.gain.linearRampToValueAtTime(0.25, now + dur * 0.55);
    gain.gain.setValueAtTime(0.22, now + dur * 0.7);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(gain);
    gain.connect(this.radioStaticBusGain ?? this.masterGain ?? this.ctx.destination);

    this.radioStaticSource = src;
    this.radioStaticGain = gain;
    src.onended = () => {
      if (this.radioStaticSource === src) {
        this.radioStaticSource = null;
        this.radioStaticGain = null;
      }
      try {
        gain.disconnect();
        src.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };

    src.start(now, Math.random() * 0.18);
    src.stop(now + dur + 0.02);
  }

  playCrash(severity: number): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const sev = Math.max(0.05, Math.min(1, severity));
    this.ensureNoiseBuffers();
    if (!this.crashNoiseBuf) return;
    const now = this.ctx.currentTime;
    const dur = 0.14 + sev * 0.22;
    const src = this.ctx.createBufferSource();
    src.buffer = this.crashNoiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 300 + sev * 560;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.08 + sev * 0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxDest);
    src.start(now, 0, dur);

    // Sub-chassis metallic thud punch for weighty collision impact
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(95 + sev * 40, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.12 + sev * 0.08);
    thudGain.gain.setValueAtTime(0.09 + sev * 0.16, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13 + sev * 0.09);
    thud.connect(thudGain);
    thudGain.connect(this.sfxDest);
    thud.start(now);
    thud.stop(now + 0.14 + sev * 0.09);
  }

  playExplosion(volumeScale = 1): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    this.ensureNoiseBuffers();
    if (!this.thunderNoiseBuf) return;
    const vol = Math.max(0.1, Math.min(1.2, volumeScale));
    const now = this.ctx.currentTime;

    // Deep combustion rumble + sharp pressure crack
    const dur = 0.72;
    const src = this.ctx.createBufferSource();
    src.buffer = this.thunderNoiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(920, now);
    filter.frequency.exponentialRampToValueAtTime(110, now + dur);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32 * vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxDest);
    src.start(now, 0, dur);

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.42);
    subGain.gain.setValueAtTime(0.34 * vol, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    sub.connect(subGain);
    subGain.connect(this.sfxDest);
    sub.start(now);
    sub.stop(now + 0.45);
  }

  playThunder(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    this.ensureNoiseBuffers();
    if (!this.thunderNoiseBuf) return;
    const now = this.ctx.currentTime;
    const dur = 0.7;
    const src = this.ctx.createBufferSource();
    src.buffer = this.thunderNoiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 140;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ambientDest);
    src.start(now, 0, dur);
  }

  playMissionChime(success: boolean): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const notes = success ? [523.25, 659.25, 783.99] : [440, 554.37];
    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const start = this.ctx.currentTime + idx * 0.085;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.07, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(this.uiDest);
      osc.start(start);
      osc.stop(start + 0.23);
    });
  }

  playGunshot(volumeScale = 1): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const vol = Math.max(0.05, Math.min(1, volumeScale));
    this.ensureNoiseBuffers();
    const now = this.ctx.currentTime;

    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(210, now);
    thump.frequency.exponentialRampToValueAtTime(52, now + 0.09);
    thumpGain.gain.setValueAtTime(0.22 * vol, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    thump.connect(thumpGain);
    thumpGain.connect(this.sfxDest);
    thump.start(now);
    thump.stop(now + 0.11);

    if (this.crashNoiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.crashNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, now);
      bp.frequency.exponentialRampToValueAtTime(420, now + 0.22);
      bp.Q.value = 0.75;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.26 * vol, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxDest);
      src.start(now, 0, 0.25);
    }
  }

  playImpactSound(kind: 'building' | 'vehicle' | 'ped' | 'ground'): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    if (kind === 'vehicle') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.075);
      gain.gain.setValueAtTime(0.085, now);
    } else if (kind === 'ped') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(185, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + 0.065);
      gain.gain.setValueAtTime(0.11, now);
    } else {
      osc.type = 'square';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(170, now + 0.05);
      gain.gain.setValueAtTime(0.045, now);
    }
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playGlassBreak(volumeScale = 1): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const vol = Math.max(0.1, Math.min(1, volumeScale));
    this.ensureNoiseBuffers();
    const now = this.ctx.currentTime;

    if (this.crashNoiseBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.crashNoiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2400, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.2 * vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      src.connect(hp);
      hp.connect(gain);
      gain.connect(this.sfxDest);
      src.start(now, 0, 0.19);
    }

    const shardFreqs = [3450, 4820, 6100];
    for (let i = 0; i < shardFreqs.length; i++) {
      const start = now + i * 0.022;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(shardFreqs[i], start);
      osc.frequency.exponentialRampToValueAtTime(shardFreqs[i] * 0.72, start + 0.08);
      gain.gain.setValueAtTime(0.055 * vol, start);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.09);
      osc.connect(gain);
      gain.connect(this.sfxDest);
      osc.start(start);
      osc.stop(start + 0.095);
    }
  }

  playWeaponSwitch(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.045);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.uiDest);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  playReloadSound(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clicks = [0, 0.16];
    clicks.forEach((offset, idx) => {
      if (!this.ctx) return;
      const start = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 320 : 540, start);
      osc.frequency.exponentialRampToValueAtTime(idx === 0 ? 190 : 720, start + 0.05);
      gain.gain.setValueAtTime(0.045, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.055);
      osc.connect(gain);
      gain.connect(this.sfxDest);
      osc.start(start);
      osc.stop(start + 0.06);
    });
  }

  playMolotovThrow(): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    this.ensureNoiseBuffers();
    if (!this.crashNoiseBuf) return;
    const now = this.ctx.currentTime;
    const dur = 0.22;
    const src = this.ctx.createBufferSource();
    src.buffer = this.crashNoiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(620, now);
    bp.frequency.exponentialRampToValueAtTime(240, now + dur);
    bp.Q.value = 1.4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.sfxDest);
    src.start(now, 0, dur);
  }

  playMolotovShatter(volumeScale = 1): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    this.ensureNoiseBuffers();
    const vol = Math.max(0.12, Math.min(1.1, volumeScale));
    const now = this.ctx.currentTime;

    this.playGlassBreak(vol * 0.95);
    if (this.thunderNoiseBuf) {
      const dur = 0.65;
      const src = this.ctx.createBufferSource();
      src.buffer = this.thunderNoiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(480, now);
      bp.frequency.exponentialRampToValueAtTime(210, now + dur);
      bp.Q.value = 0.85;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.22 * vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.sfxDest);
      src.start(now, 0, dur);
    }
  }

  playGrenadeBounce(volumeScale = 0.7): void {
    if (this.isMuted() || !this.ctx || this.ctx.state !== 'running') return;
    const vol = Math.max(0.1, Math.min(1.0, volumeScale));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.055);
    gain.gain.setValueAtTime(0.08 * vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(this.sfxDest);
    osc.start(now);
    osc.stop(now + 0.07);
  }
}

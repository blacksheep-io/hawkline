/**
 * Procedural Web Audio API synthesizer for HAWKLINE.
 * Generates zero-dependency engine turbines, afterburner roar, rotary cannon,
 * missile lock chirps, incoming alarms, explosions, UI cues, and synth aviation music.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;

  // Persistent engine nodes (no per-frame node creation!)
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private masterVol = 0.85;
  private musicVol = 0.45;
  private sfxVol = 0.75;
  private muted = false;
  private musicMode: 'off' | 'menu' | 'combat' = 'off';
  private musicStep = 0;
  private musicTimer = 0;
  private lockBeepTimer = 0;
  private alarmBeepTimer = 0;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.masterGain = this.ctx.createGain();
        this.sfxGain = this.ctx.createGain();
        this.musicGain = this.ctx.createGain();
        this.sfxGain.connect(this.masterGain);
        this.musicGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
        this.initEngineGraph(this.ctx);
        this.applyVolumes();
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * 2.8;
    }
    return buf;
  }

  private initEngineGraph(ctx: AudioContext): void {
    if (!this.sfxGain || !this.noiseBuffer) return;

    this.engineOsc = ctx.createOscillator();
    this.engineSubOsc = ctx.createOscillator();
    this.engineFilter = ctx.createBiquadFilter();
    this.engineGain = ctx.createGain();

    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 68;
    this.engineSubOsc.type = 'triangle';
    this.engineSubOsc.frequency.value = 34;

    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 220;
    this.engineGain.gain.value = 0;

    this.engineOsc.connect(this.engineFilter);
    this.engineSubOsc.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfxGain);

    this.engineOsc.start();
    this.engineSubOsc.start();

    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = this.noiseBuffer;
    this.windSource.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 1.2;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;

    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.sfxGain);
    this.windSource.start();
  }

  setVolumes(master: number, music: number, sfx: number, muted = false): void {
    this.masterVol = Math.max(0, Math.min(1, master));
    this.musicVol = Math.max(0, Math.min(1, music));
    this.sfxVol = Math.max(0, Math.min(1, sfx));
    this.muted = muted;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVol, t, 0.03);
    this.musicGain.gain.setTargetAtTime(this.musicVol * 0.45, t, 0.04);
    this.sfxGain.gain.setTargetAtTime(this.sfxVol, t, 0.03);
  }

  setMusicMode(mode: 'off' | 'menu' | 'combat'): void {
    this.musicMode = mode;
  }

  updateContinuous(
    activeFlight: boolean,
    speed: number,
    baseSpeed: number,
    boosting: boolean,
    lockProgress: number,
    incomingWarning: boolean,
    stalled: boolean,
    dt: number
  ): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;

    if (this.engineOsc && this.engineSubOsc && this.engineFilter && this.engineGain && this.windFilter && this.windGain) {
      if (!activeFlight) {
        this.engineGain.gain.setTargetAtTime(0, t, 0.08);
        this.windGain.gain.setTargetAtTime(0, t, 0.08);
      } else {
        const ratio = Math.max(0.15, Math.min(1.6, speed / Math.max(1, baseSpeed)));
        const freq = 52 + ratio * 72 + (boosting ? 26 : 0);
        this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
        this.engineSubOsc.frequency.setTargetAtTime(freq * 0.5, t, 0.05);
        this.engineFilter.frequency.setTargetAtTime(180 + ratio * 480 + (boosting ? 420 : 0), t, 0.05);
        this.engineGain.gain.setTargetAtTime(boosting ? 0.14 : 0.085, t, 0.06);

        this.windFilter.frequency.setTargetAtTime(280 + ratio * 720, t, 0.06);
        this.windGain.gain.setTargetAtTime(boosting ? 0.12 : 0.045 * ratio, t, 0.06);
      }
    }

    // Lock-on progress tones
    if (activeFlight && lockProgress > 0.12) {
      this.lockBeepTimer -= dt;
      if (this.lockBeepTimer <= 0) {
        const locked = lockProgress >= 1.0;
        this.lockBeepTimer = locked ? 0.16 : 0.24;
        this.playTone(locked ? 1320 : 620 + lockProgress * 420, locked ? 'square' : 'triangle', 0.055, 0.08);
      }
    }

    // Incoming missile / stall warning klaxon
    if (activeFlight && (incomingWarning || stalled)) {
      this.alarmBeepTimer -= dt;
      if (this.alarmBeepTimer <= 0) {
        this.alarmBeepTimer = incomingWarning ? 0.22 : 0.45;
        this.playTone(incomingWarning ? 940 : 440, 'sawtooth', 0.08, 0.12);
      }
    }

    // Procedural arcade synth music sequencer
    if (this.musicMode !== 'off' && !this.muted && this.musicVol > 0.02) {
      const stepDur = this.musicMode === 'combat' ? 0.14 : 0.21;
      this.musicTimer += dt;
      if (this.musicTimer >= stepDur) {
        this.musicTimer -= stepDur;
        this.stepMusicNote();
      }
    }
  }

  private stepMusicNote(): void {
    if (!this.ctx || !this.musicGain) return;
    const step = this.musicStep++ % 16;
    const bassNotes =
      this.musicMode === 'combat'
        ? [82.41, 82.41, 98.0, 82.41, 110.0, 82.41, 123.47, 98.0, 73.42, 73.42, 87.31, 73.42, 98.0, 87.31, 82.41, 73.42]
        : [65.41, 0, 65.41, 73.42, 82.41, 0, 73.42, 65.41, 58.27, 0, 58.27, 65.41, 73.42, 0, 65.41, 58.27];

    const freq = bassNotes[step];
    const t = this.ctx.currentTime;
    if (freq > 0) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = this.musicMode === 'combat' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + (this.musicMode === 'combat' ? 0.12 : 0.18));
      osc.connect(g);
      g.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + 0.2);
    }

    // Driving arpeggio accent
    if (this.musicMode === 'combat' && step % 2 === 0) {
      const arp = [329.63, 392.0, 440.0, 523.25, 493.88, 392.0, 440.0, 659.25][(step >> 1) % 8];
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(arp, t);
      g.gain.setValueAtTime(0.035, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + 0.12);
    }
  }

  private playTone(
    freq: number,
    type: OscillatorType,
    duration: number,
    gainLevel: number,
    endFreq?: number
  ): void {
    if (!this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
    }
    g.gain.setValueAtTime(gainLevel, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  private playNoise(duration: number, filterFreq: number, gainLevel: number, filterType: BiquadFilterType = 'lowpass'): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(filterFreq, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainLevel, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.sfxGain);
    src.start(t);
    src.stop(t + duration + 0.02);
  }

  playCannon(): void {
    this.playTone(170 + Math.random() * 25, 'sawtooth', 0.055, 0.12, 65);
    this.playNoise(0.045, 1600, 0.14, 'bandpass');
  }

  playMissileLaunch(): void {
    this.playTone(320, 'sawtooth', 0.25, 0.14, 95);
    this.playNoise(0.28, 1900, 0.22, 'bandpass');
  }

  playExplosion(): void {
    this.playTone(110, 'triangle', 0.42, 0.28, 28);
    this.playNoise(0.55, 550, 0.34, 'lowpass');
  }

  playHit(): void {
    this.playTone(540, 'square', 0.06, 0.11, 210);
  }

  playSnapRoll(): void {
    this.playNoise(0.22, 1200, 0.15, 'bandpass');
  }

  playDodgeSuccess(): void {
    this.playTone(587.33, 'triangle', 0.11, 0.18, 880);
    setTimeout(() => this.playTone(1174.66, 'triangle', 0.16, 0.18), 75);
  }

  playEject(): void {
    this.playTone(220, 'sawtooth', 0.32, 0.2, 680);
    this.playNoise(0.35, 1400, 0.22, 'highpass');
  }

  playUiClick(): void {
    this.unlock();
    this.playTone(680, 'square', 0.045, 0.07, 920);
  }

  playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      setTimeout(() => this.playTone(n, 'triangle', 0.22, 0.16), idx * 110);
    });
  }

  playDefeat(): void {
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((n, idx) => {
      setTimeout(() => this.playTone(n, 'sawtooth', 0.24, 0.14), idx * 140);
    });
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}

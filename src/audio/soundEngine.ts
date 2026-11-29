import type { Vec3 } from '../math';
import type { AircraftEntity } from '../physics/flightPhysics';
import { CueBank, type AirframeCue } from './cueBank';
import { FlightSoundscape, type AudibleMissile, type SoundScene } from './flightSoundscape';

const menuBass = [58.27, 0, 0, 87.31, 0, 0, 73.42, 0, 51.91, 0, 0, 77.78, 0, 0, 65.41, 0];
const combatBass = [73.42, 0, 73.42, 110, 0, 82.41, 0, 98, 65.41, 0, 65.41, 98, 0, 77.78, 0, 87.31];
const melody = [293.66, 0, 349.23, 0, 440, 0, 0, 392, 261.63, 0, 329.63, 0, 392, 0, 0, 349.23];

/** SFX and music have separate buses, a shared peak limiter and a post-limiter master fader. */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private bed?: FlightSoundscape;
  private bank?: CueBank;
  private readonly voices = new Set<AudioScheduledSourceNode>();
  private masterVol = .85;
  private musicVol = .45;
  private sfxVol = .75;
  private muted = false;
  private musicMode: 'off' | 'menu' | 'combat' = 'off';
  private musicStep = 0;
  private nextBeat = 0;
  private nextAcquire = 0;
  private nextAlarm = 0;
  private locked = false;
  private lastImpact = -1;
  private lastConfirm = -1;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      try {
        const ctx = new AC();
        this.ctx = ctx;
        this.masterGain = ctx.createGain();
        this.musicGain = ctx.createGain();
        this.sfxGain = ctx.createGain();
        const limit = ctx.createDynamicsCompressor();
        limit.threshold.value = -9;
        limit.ratio.value = 5;
        limit.knee.value = 5;
        limit.attack.value = .004;
        limit.release.value = .12;
        this.sfxGain.connect(limit);
        this.musicGain.connect(limit);
        limit.connect(this.masterGain).connect(ctx.destination);
        this.bank = new CueBank(ctx);
        this.bed = new FlightSoundscape(ctx, this.sfxGain);
        this.applyVolumes(true);
        document.addEventListener('visibilitychange', this.onVisibility);
      } catch {
        this.dispose();
        return;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
  }

  private onVisibility = (): void => { this.applyVolumes(); };

  setVolumes(master: number, music: number, sfx: number, muted = false): void {
    this.masterVol = Math.max(0, Math.min(1, master));
    this.musicVol = Math.max(0, Math.min(1, music));
    this.sfxVol = Math.max(0, Math.min(1, sfx));
    this.muted = muted;
    this.applyVolumes();
  }

  private applyVolumes(immediate = false): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const adjust = (param: AudioParam, value: number) => {
      if (immediate) param.value = value;
      else param.setTargetAtTime(value, t, .012);
    };
    adjust(this.masterGain.gain, this.muted || document.hidden ? 0 : this.masterVol);
    adjust(this.musicGain.gain, this.musicVol * .46);
    adjust(this.sfxGain.gain, this.sfxVol);
  }

  setMusicMode(mode: 'off' | 'menu' | 'combat'): void {
    if (mode === this.musicMode) return;
    this.musicMode = mode;
    this.musicStep = 0;
    this.nextBeat = (this.ctx?.currentTime ?? 0) + .12;
  }

  updateContinuous(scene: SoundScene, jet: AircraftEntity, right: Vec3, missiles: readonly AudibleMissile[], cockpit: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running' || document.hidden) return;
    this.bed?.update(scene, jet, right, missiles, cockpit);
    const t = this.ctx.currentTime;
    const flying = scene === 'flight';
    const lock = flying ? jet.lockProgress : 0;
    if (lock >= 1 && !this.locked) {
      this.tone(880, 'sine', .095, .10);
      this.tone(1320, 'sine', .16, .085, .083);
    }
    this.locked = lock >= 1;
    if (flying && (jet.incomingMissileId || jet.phase === 'stalled')) {
      if (t >= this.nextAlarm) {
        this.nextAlarm = t + (jet.incomingMissileId ? .36 : .64);
        this.tone(jet.incomingMissileId ? 890 : 384, 'triangle', .11, .12, 0, jet.incomingMissileId ? 610 : 278);
      }
    } else if (lock > .17 && lock < 1 && t >= this.nextAcquire) {
      this.nextAcquire = t + .34 - lock * .15;
      this.tone(585 + lock * 256, 'sine', .045, .076);
    }
    if (this.musicMode !== 'off' && this.musicVol > 0 && !this.muted && t >= this.nextBeat) {
      this.stepMusic(t);
    }
  }

  private stepMusic(t: number): void {
    const combat = this.musicMode === 'combat';
    const duration = combat ? .169 : .252;
    // Skip missed beats after backgrounding rather than playing a backlog.
    this.nextBeat = this.nextBeat + duration >= t ? this.nextBeat + duration : t + duration;
    const step = this.musicStep++ % 16;
    const bass = (combat ? combatBass : menuBass)[step];
    if (bass) this.tone(bass, 'triangle', duration * (combat ? .84 : 1.8), .19, 0, undefined, this.musicGain);
    if (combat && melody[step]) this.tone(melody[step], 'sine', duration * 1.3, .072, 0, undefined, this.musicGain);
    if (!combat && step % 4 === 0) this.tone(melody[step] / 2, 'sine', .50, .066, 0, undefined, this.musicGain);
  }

  private track(source: AudioScheduledSourceNode, gain: GainNode): void {
    this.voices.add(source);
    source.onended = () => {
      this.voices.delete(source);
      source.disconnect();
      gain.disconnect();
    };
  }

  private tone(frequency: number, type: OscillatorType, duration: number, level: number, delay = 0,
    endFrequency?: number, bus = this.sfxGain): void {
    if (!this.ctx || !bus || this.muted || this.voices.size >= 32) return;
    const t = this.ctx.currentTime + delay;
    const oscillator = this.ctx.createOscillator(), gain = this.ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, t);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, t + duration);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + .005);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    oscillator.connect(gain).connect(bus);
    this.track(oscillator, gain);
    oscillator.start(t);
    oscillator.stop(t + duration + .008);
  }

  private cue(name: AirframeCue, level: number, variation = 0): void {
    if (!this.ctx || !this.sfxGain || !this.bank || this.muted || this.voices.size >= 32) return;
    const source = this.ctx.createBufferSource(), gain = this.ctx.createGain();
    source.buffer = this.bank.get(name);
    source.playbackRate.value = 1 + (Math.random() - .5) * variation;
    gain.gain.value = level;
    source.connect(gain).connect(this.sfxGain);
    this.track(source, gain);
    source.start();
  }

  playCannon(): void { this.cue('cannon', .48, .12); }
  playMissileLaunch(): void { this.cue('launch', .54, .055); }
  playExplosion(): void { this.cue('blast', .73, .16); }
  playLaunchRelease(): void { this.cue('catapult', .39); }
  playSnapRoll(): void { this.cue('roll', .28); }
  playEject(): void { this.cue('eject', .50); }

  playImpact(): void {
    if (!this.ctx || this.ctx.currentTime - this.lastImpact < .10) return;
    this.lastImpact = this.ctx.currentTime;
    this.cue('impact', .48, .11);
  }

  playHitConfirm(): void {
    if (!this.ctx || this.ctx.currentTime - this.lastConfirm < .07) return;
    this.lastConfirm = this.ctx.currentTime;
    this.cue('confirm', .19, .035);
  }

  playDodgeSuccess(): void {
    this.tone(587.33, 'triangle', .11, .15, 0, 880);
    this.tone(1174.66, 'sine', .16, .14, .075);
  }

  playUiClick(): void {
    this.unlock();
    this.tone(530, 'triangle', .052, .088, 0, 930);
  }

  playVictory(): void {
    [392, 493.88, 587.33, 783.99].forEach((n, i) => this.tone(n, 'triangle', i === 3 ? .43 : .18, .18, i * .113));
  }

  playDefeat(): void {
    [392, 349.23, 311.13, 261.63].forEach((n, i) => this.tone(n, 'triangle', .32, .15, i * .14));
  }

  dispose(): void {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.bed?.dispose();
    for (const voice of this.voices) voice.stop();
    this.voices.clear();
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => undefined);
    this.ctx = this.masterGain = this.sfxGain = this.musicGain = null;
    this.bed = this.bank = undefined;
    this.locked = false;
    this.lastImpact = this.lastConfirm = -1;
    this.nextAlarm = this.nextBeat = this.nextAcquire = 0;
  }
}

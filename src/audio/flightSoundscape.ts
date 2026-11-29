import type { Vec3 } from '../math';
import type { AircraftEntity } from '../physics/flightPhysics';
import { makeAirLoop } from './cueBank';

export type SoundScene = 'quiet' | 'hangar' | 'deck' | 'flight';
export type AudibleMissile = Vec3 & { active: boolean };

/** Each camera hears a single nearby rocket motor and a fixed number of aircraft/ambient layers. */
export class FlightSoundscape {
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly targets = new Map<AudioParam, number>();
  private readonly core;
  private readonly whine;
  private readonly wind;
  private readonly burner;
  private readonly surf;
  private readonly motor;
  private readonly missilePan: StereoPannerNode;
  private lastMissile: AudibleMissile | undefined;
  private lastDistance = 0;
  private lastUpdate = -1;
  private previousScene: SoundScene = 'quiet';

  constructor(private readonly ctx: BaseAudioContext, output: AudioNode) {
    const air = makeAirLoop(ctx);
    const oscillator = (type: OscillatorType) => {
      const source = ctx.createOscillator();
      source.type = type;
      return source;
    };
    const noise = () => {
      const source = ctx.createBufferSource();
      source.buffer = air;
      source.loop = true;
      return source;
    };
    const voice = <T extends AudioScheduledSourceNode>(source: T, filterType: BiquadFilterType, dest: AudioNode) => {
      const filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      filter.type = filterType;
      filter.Q.value = .73;
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(dest);
      source.start();
      this.sources.push(source);
      return { source, filter, gain };
    };
    this.core = voice(oscillator('sawtooth'), 'lowpass', output);
    this.whine = voice(oscillator('triangle'), 'lowpass', output);
    this.wind = voice(noise(), 'bandpass', output);
    this.burner = voice(noise(), 'lowpass', output);
    this.surf = voice(noise(), 'lowpass', output);
    this.surf.source.playbackRate.value = .72;
    this.missilePan = ctx.createStereoPanner();
    this.missilePan.connect(output);
    this.motor = voice(noise(), 'bandpass', this.missilePan);
    this.motor.filter.Q.value = 2.6;
    this.motor.source.playbackRate.value = 1.45;
  }

  private aim(param: AudioParam, target: number, response = .07): void {
    const previous = this.targets.get(param);
    if (previous !== undefined && Math.abs(target - previous) < Math.max(.00004, Math.abs(target) * .002)) return;
    this.targets.set(param, target);
    param.setTargetAtTime(target, this.ctx.currentTime, response);
  }

  update(scene: SoundScene, jet: AircraftEntity, right: Vec3, missiles: readonly AudibleMissile[], cockpit: boolean): void {
    const now = this.ctx.currentTime;
    const dt = now - this.lastUpdate;
    if (dt < 1 / 30 && scene === this.previousScene) return;
    this.previousScene = scene;
    this.lastUpdate = now;
    const flying = scene === 'flight', deck = scene === 'deck', hangar = scene === 'hangar';
    const speed = Math.min(1.65, Math.max(0, jet.speed / jet.spec.baseSpeed));
    const power = deck ? .23 + jet.throttleCharge * .65 : flying ? .30 + speed * .5 : .13;
    const tuning = jet.spec.id === 'bulwark' ? .81 : jet.spec.id === 'viper' ? 1.18 : 1;
    const rpm = tuning * (34 + 84 * power + (flying && jet.boosting ? 16 : 0));
    const audible = scene !== 'quiet';
    this.aim(this.core.source.frequency, rpm, .13);
    this.aim(this.core.filter.frequency, 136 + 240 * power, .12);
    this.aim(this.core.gain.gain, audible ? hangar ? .029 : .052 + power * .04 : 0);
    this.aim(this.whine.source.frequency, rpm * (5.02 + .46 * power), .16);
    this.aim(this.whine.filter.frequency, 485 + 1230 * power, .13);
    this.aim(this.whine.gain.gain, audible ? .009 + power * .013 : 0);
    this.aim(this.wind.filter.frequency, 400 + 650 * speed);
    this.aim(this.wind.gain.gain, flying ? (.05 + speed * .15) * (cockpit ? .54 : 1) : 0);
    this.aim(this.burner.filter.frequency, 980 + 1740 * power, .11);
    this.aim(this.burner.gain.gain, (deck || flying) && jet.boosting ? .17 + power * .27 : 0, .10);
    const seaLevel = deck || hangar ? .13 : flying ? .065 * Math.max(0, 1 - jet.y / 120) : 0;
    const swell = .70 + .19 * Math.sin(now * 1.49) + .11 * Math.sin(now * .83);
    this.aim(this.surf.filter.frequency, 510 + swell * 330);
    this.aim(this.surf.gain.gain, seaLevel * swell);
    this.updateMissile(flying, jet, right, missiles, dt);
  }

  private updateMissile(flying: boolean, listener: Vec3, right: Vec3, missiles: readonly AudibleMissile[], dt: number): void {
    const range = 440;
    let bestSq = range * range;
    let nearest: AudibleMissile | undefined;
    if (flying) {
      for (const m of missiles) {
        if (!m.active) continue;
        const dx = m.x - listener.x, dy = m.y - listener.y, dz = m.z - listener.z;
        const squared = dx * dx + dy * dy + dz * dz;
        if (squared >= bestSq) continue;
        bestSq = squared;
        nearest = m;
      }
    }
    if (nearest) {
      const distance = Math.sqrt(bestSq);
      const lateral = (nearest.x - listener.x) * right.x + (nearest.y - listener.y) * right.y + (nearest.z - listener.z) * right.z;
      const closure = nearest === this.lastMissile ? (this.lastDistance - distance) / Math.max(dt, .001) : 0;
      const doppler = Math.min(.27, Math.max(-.27, closure / 1350));
      const presence = 1 - distance / range;
      this.aim(this.missilePan.pan, Math.max(-.94, Math.min(.94, lateral / Math.max(1, distance))), .035);
      this.aim(this.motor.filter.frequency, (1100 + 750 * presence) * (1 + doppler), .045);
      this.aim(this.motor.gain.gain, .66 * presence * presence, .035);
      this.lastDistance = distance;
    } else {
      this.aim(this.motor.gain.gain, 0, .08);
    }
    this.lastMissile = nearest;
  }

  dispose(): void {
    for (const source of this.sources) { source.stop(); source.disconnect(); }
    this.missilePan.disconnect();
    this.targets.clear();
  }
}

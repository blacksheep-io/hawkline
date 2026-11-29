/** Original mono PCM, synthesized once on first use and shared by every playback voice. */
export type AirframeCue = 'cannon' | 'launch' | 'blast' | 'impact' | 'confirm' | 'catapult' | 'roll' | 'eject';

const lengths: Record<AirframeCue, number> = {
  cannon: .19, launch: .56, blast: 1.16, impact: .34, confirm: .12, catapult: .48, roll: .33, eject: .51
};
const tau = Math.PI * 2;
const decay = (t: number, rate: number) => Math.exp(-t * rate);
const ring = (t: number, frequency: number) => Math.sin(tau * frequency * t);

// Fixed seed makes the sound bank reproducible across builds and shows.
function noiseGenerator(seed: number): () => number {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2147483648 - 1;
  };
}

export function makeAirLoop(ctx: BaseAudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, 48000, 24000);
  const samples = buffer.getChannelData(0);
  const random = noiseGenerator(90218);
  let pink = 0;
  const noise = () => {
    const white = random();
    pink += (white - pink) * .045;
    return .53 * white + 1.55 * pink;
  };
  const preroll = Float32Array.from({length: 120}, noise);
  for (let i = 0; i < samples.length; i++) samples[i] = noise();
  const end = samples.length - preroll.length;
  for (let i = 0; i < preroll.length; i++) {
    const blend = (i + 1) / preroll.length;
    samples[end + i] = samples[end + i] * (1 - blend) + preroll[i] * blend;
  }
  return buffer;
}

export class CueBank {
  private readonly buffers = new Map<AirframeCue, AudioBuffer>();
  constructor(private readonly ctx: BaseAudioContext) {}

  get(name: AirframeCue): AudioBuffer {
    const existing = this.buffers.get(name);
    if (existing) return existing;
    const rate = 24000;
    const buffer = this.ctx.createBuffer(1, Math.ceil(lengths[name] * rate), rate);
    const samples = buffer.getChannelData(0);
    const random = noiseGenerator(19831 + name.charCodeAt(0));
    let body = 0, air = 0, phase = 0, peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const t = i / rate;
      const white = random();
      body += .052 * (white - body);
      air += .46 * (white - air);
      const grit = air - body;
      let value = 0;
      switch (name) {
        case 'cannon': {
          // Breech crack, falling chamber resonance and a second mechanical clack.
          phase += tau * (69 + 155 * decay(t, 48)) / rate;
          const latch = Math.max(0, t - .034);
          value = 1.15 * Math.sin(phase) * decay(t, 35) + 1.6 * grit * decay(t, 85)
            + (t > .034 ? (.6 * grit + .16 * ring(latch, 394)) * decay(latch, 69) : 0);
          break;
        }
        case 'launch': {
          const burn = Math.max(0, t - .021);
          phase += tau * (118 + 223 * Math.min(1, t * 4)) / rate;
          value = (.6 * ring(t, 192) + 1.3 * grit) * decay(t, 65)
            + (1 - decay(burn, 36)) * decay(burn, 5.8) * (3.5 * body + .84 * grit + .25 * Math.sin(phase));
          break;
        }
        case 'blast': {
          phase += tau * (32 + 86 * decay(t, 15)) / rate;
          value = Math.sin(phase) * decay(t, 5.9) + 1.7 * grit * decay(t, 19)
            + 3.6 * body * decay(t, 3.9) * (1 + .2 * ring(t, 11));
          break;
        }
        case 'impact':
          value = (1.6 * grit + ring(t, 107)) * decay(t, 26)
            + (.43 * ring(t, 319) + .22 * ring(t, 487) + .13 * ring(t, 708)) * decay(t, 14);
          break;
        case 'confirm':
          value = .35 * grit * decay(t, 82) + (ring(t, 1197) + .42 * ring(t, 1883)) * decay(t, 43);
          break;
        case 'catapult':
          value = (1.25 * grit + 2.5 * body) * decay(t, 7.2) + ring(t, 91) * decay(t, 14)
            + (t > .08 ? ring(t - .08, 482) * decay(t - .08, 19) * .23 : 0);
          break;
        case 'roll':
          value = (grit * 1.9 + body) * Math.sin(Math.PI * t / lengths.roll) ** 2;
          break;
        case 'eject':
          value = (.64 * ring(t, 143) + grit * 1.5) * decay(t, 30)
            + (grit + 1.9 * body) * (1 - decay(t, 28)) * decay(t, 6.5);
          break;
      }
      const edge = Math.min(1, i / 32, (samples.length - 1 - i) / 240);
      samples[i] = Math.tanh(value * 1.13) * edge;
      peak = Math.max(peak, Math.abs(samples[i]));
    }
    for (let i = 0; i < samples.length; i++) samples[i] *= .88 / Math.max(.01, peak);
    this.buffers.set(name, buffer);
    return buffer;
  }
}

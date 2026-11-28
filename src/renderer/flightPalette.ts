import { Data3DTexture, DataTexture, RGBAFormat } from 'three';

// Each row is an eight-ink ramp. Adjacent ramps share tones across materials
// so distant steel, surf, smoke and clouds can meet in the same atmosphere.
const inks = [
  0x09101d, 0x111c2d, 0x1b273b, 0x27364a, 0x36465a, 0x4b5d74, 0x63768c, 0x889caf,
  0x181b23, 0x2c313a, 0x424951, 0x586269, 0x737d80, 0x96a19f, 0xbcc6c0, 0xdde4d8,
  0x393e59, 0x505a78, 0x6a7899, 0x8598b8, 0xa0b1ce, 0xbecce1, 0xd9e5f1, 0xeef4f4,
  0x284e80, 0x37689e, 0x528ac1, 0x6ea4d6, 0x86bde4, 0xa2cfe9, 0xbce0f0, 0xd7eeed,
  0x11274a, 0x153762, 0x1a477a, 0x21558c, 0x2a659e, 0x397cb2, 0x5096c6, 0x73add3,
  0x113047, 0x194659, 0x215a70, 0x2a7086, 0x36899c, 0x50a1ab, 0x73b9bb, 0x9bd4cc,
  0x103c40, 0x145356, 0x1b6d6b, 0x248883, 0x36a49f, 0x55bfb9, 0x83d9d0, 0xb6f0dc,
  0x112e2b, 0x1b3c31, 0x24503a, 0x326641, 0x437d4a, 0x5b9153, 0x7aa55d, 0x9dbb76,
  0x29382f, 0x3c4b35, 0x54633a, 0x6e7b43, 0x87954e, 0xa4af67, 0xc0be88, 0xded2a2,
  0x393633, 0x514b42, 0x686054, 0x817767, 0x9b9077, 0xbaaa8d, 0xd7c7a6, 0xf5e5c1,
  0x222336, 0x333049, 0x47415e, 0x5d526e, 0x786780, 0x97869b, 0xb8a6b6, 0xdec7cd,
  0x472d36, 0x654049, 0x895457, 0xad6c62, 0xc88775, 0xe0a388, 0xf0c3a0, 0xffe0bc,
  0x4c2d21, 0x754120, 0x9b501c, 0xc3611b, 0xe5761f, 0xff9028, 0xffb74e, 0xffdc84,
  0x402329, 0x642d33, 0x89353a, 0xae3f38, 0xce4939, 0xe66045, 0xf17c5f, 0xffa58e,
  0x473c23, 0x665428, 0x8d6e2c, 0xb89136, 0xd9ad4c, 0xecc469, 0xf6dd90, 0xffefb9,
  0x070d15, 0x247ed9, 0x46bdef, 0x5ac56e, 0x8de3fa, 0xc3f1fa, 0xfff5d9, 0xfffdf0
];

const size = 32;
const weighted = (r: number, g: number, b: number) => [r * .55, g * .74, b * .46];
const distanceSq = (r: number, g: number, b: number) => r * r + g * g + b * b;

/** Preselect two nearby inks and a mixture for each RGB cell once at startup. */
export function createFlightPalette() {
  const colors = new Uint8Array(inks.length * 4);
  const points = inks.map((ink, index) => {
    const r = ink >> 16, g = (ink >> 8) & 255, b = ink & 255;
    colors.set([r, g, b, 255], index * 4);
    return weighted(r, g, b);
  });
  // Restrict halftones to neighboring inks to keep paint smooth on flat panels.
  const neighbors = points.map(([r, g, b]) => points.map(([nr, ng, nb], i) => {
    const dr = nr - r, dg = ng - g, db = nb - b;
    const redDelta = dr / .55, greenDelta = dg / .74, blueDelta = db / .46;
    const chroma = Math.max(redDelta, greenDelta, blueDelta) - Math.min(redDelta, greenDelta, blueDelta);
    return { i, length: distanceSq(dr, dg, db), chroma, dr, dg, db };
  }).filter(pair => pair.length > 0 && pair.length < 52 * 52 && pair.chroma < 36)
    .sort((a, b) => a.length - b.length).slice(0, 16));
  const cells = new Uint8Array(size ** 3 * 4);
  const scale = 255 / (size - 1);
  let offset = 0;
  for (let blue = 0; blue < size; blue++) {
    for (let green = 0; green < size; green++) {
      for (let red = 0; red < size; red++) {
        const [r, g, b] = weighted(red * scale, green * scale, blue * scale);
        let first = 0, error = Infinity;
        for (let i = 0; i < points.length; i++) {
          const point = points[i];
          const distance = distanceSq(r - point[0], g - point[1], b - point[2]);
          if (distance < error) { first = i; error = distance; }
        }
        const dr = r - points[first][0], dg = g - points[first][1], db = b - points[first][2];
        let second = first, mix = 0;
        for (const next of neighbors[first]) {
          const amount = (dr * next.dr + dg * next.dg + db * next.db) / next.length;
          if (amount <= 0) continue;
          const residual = distanceSq(dr - next.dr * amount, dg - next.dg * amount, db - next.db * amount);
          const score = residual + (next.length * .24 + next.chroma * next.chroma * .12) * amount * (1 - amount);
          if (score < error) { error = score; second = next.i; mix = amount; }
        }
        cells[offset++] = first;
        cells[offset++] = second;
        cells[offset++] = Math.round(Math.max(0, mix - .045) * 255);
        cells[offset++] = 255;
      }
    }
  }
  const lookup = new Data3DTexture(cells, size, size, size);
  lookup.format = RGBAFormat;
  lookup.needsUpdate = true;
  const swatches = new DataTexture(colors, inks.length, 1, RGBAFormat);
  swatches.needsUpdate = true;
  return { lookup, swatches };
}

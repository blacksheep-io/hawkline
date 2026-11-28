import { SeededRng, valueNoise2D } from '../math';

/**
 * Bake cumulus relief once. RG stores the slope of the visible cloud surface, B
 * stores ambient exposure within the bank and A is the silhouette. The sky pass
 * relights this map for each weather preset with a single texture sample.
 */
export function buildCloudPanorama(): { width: number; height: number; pixels: Uint8Array } {
  const width = 1024;
  const height = 256;
  const count = width * height;
  const relief = new Float32Array(count);
  const exposure = new Float32Array(count);
  const coverage = new Float32Array(count);
  const distortion = new Float32Array(count);
  const rng = new SeededRng(39071);
  const index = (x: number, y: number) => y * width + ((x + width) % width);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Periodic detail keeps banks continuous across the longitude seam.
      const sx = Math.min(x, width - x);
      distortion[index(x, y)] = (valueNoise2D(sx * 0.19, y * 0.19) - 0.5) * 2.4
        + (valueNoise2D(sx * 0.07, y * 0.07, 930) - 0.5) * 4.5;
    }
  }

  function lobe(cx: number, cy: number, rx: number, ry: number, lift: number): void {
    const y0 = Math.max(0, Math.floor(cy - ry - 4));
    const y1 = Math.min(height - 1, Math.ceil(cy + ry + 4));
    for (let y = y0; y <= y1; y++) {
      for (let x = Math.floor(cx - rx - 6); x <= cx + rx + 6; x++) {
        const i = index(x, y);
        const warp = distortion[i] * Math.min(1, ry / 8);
        const dx = (x - cx + warp * 0.8) / rx;
        const dy = (y - cy + warp) / ry;
        const section = 1 - dx * dx - dy * dy;
        if (section <= 0) continue;
        const surface = Math.sqrt(section) * ry + lift;
        if (surface > relief[i]) {
          relief[i] = surface;
          exposure[i] = Math.max(0, Math.min(1, 0.53 + dy * 0.38 + warp * 0.025));
        }
        coverage[i] = Math.max(coverage[i], Math.min(1, section * ry));
      }
    }
  }

  function bank(cx: number, base: number, span: number, tower: number): void {
    // A broad flat base, overlapping cauliflower towers and a few broken shelf wisps.
    lobe(cx, base, span * 0.48, tower * 0.22, tower * 0.05);
    const peaks = Math.max(4, Math.round(span / Math.max(5, tower * 0.62)));
    const crest = rng.range(-0.38, 0.38);
    for (let j = 0; j < peaks; j++) {
      const t = 2 * ((j + 0.5) / peaks) - 1;
      const arch = Math.max(0.14, 1 - Math.abs(t - crest));
      const ry = tower * rng.range(0.42, 0.78) * arch;
      const rx = span / peaks * rng.range(0.75, 1.15);
      const x = cx + t * span * 0.45;
      lobe(x, base + ry * 0.65, rx, ry, rng.range(0, 2));
      lobe(x - rx * 0.52, base + ry * 0.23, rx * 0.71, ry * 0.66, tower * 0.15);
      lobe(x + rx * 0.45, base + ry * 0.1, rx * 0.66, ry * 0.42, tower * 0.18);
    }
    lobe(cx + span * 0.36, base - tower * 0.24, span * 0.17, tower * 0.07, 0);
  }

  for (let x = 0; x < width; x += 43) {
    bank(x + rng.range(-10, 10), rng.range(4, 11), rng.range(28, 67), rng.range(4, 12));
  }
  // Breaks between the large banks expose clear sky along the combat horizon.
  for (const [x, elevation, span, tower] of [
    [13, 40, 115, 42], [119, 28, 69, 26], [224, 61, 108, 57],
    [315, 22, 59, 20], [417, 54, 151, 65], [501, 28, 62, 25],
    [574, 39, 82, 34], [676, 69, 152, 78], [795, 35, 94, 39],
    [901, 23, 63, 21], [953, 73, 108, 52],
    [90, 134, 142, 62], [329, 160, 147, 32], [525, 139, 174, 65],
    [779, 145, 154, 55], [956, 190, 89, 46],
  ]) bank(x, elevation, span, tower);

  const pixels = new Uint8Array(count * 4);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const i = index(x, y);
      if (!coverage[i]) continue;
      const dx = (relief[index(x - 1, y)] - relief[index(x + 1, y)]) * 0.45;
      const dy = (relief[index(x, y - 1)] - relief[index(x, y + 1)]) * 0.45;
      const len = Math.hypot(dx, dy, 1);
      pixels[4 * i] = Math.round((0.5 + 0.5 * dx / len) * 255);
      pixels[4 * i + 1] = Math.round((0.5 + 0.5 * dy / len) * 255);
      pixels[4 * i + 2] = Math.round(exposure[i] * 255);
      pixels[4 * i + 3] = Math.round(coverage[i] * 255);
    }
  }
  return { width, height, pixels };
}

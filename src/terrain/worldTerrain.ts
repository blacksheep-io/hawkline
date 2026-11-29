import { fbm2D, ridgedFbm2D, SeededRng, smoothstep } from '../math';
import type { MeshGeometryData } from '../renderer';

export const WORLD_HALF_SIZE = 4800;
export const TERRAIN_CHUNK_SIZE = 1200; // 8x8 chunks across 9600m x 9600m

// Low tropical cays flank the outbound channel. The middle stays clear for launch.
const CAYS = [
  [-525, -1030, 175, 85], [655, -1280, 165, 110], [-420, -1690, 94, 62],
  [245, -2100, 135, 72], [-620, 670, 140, 110], [620, 520, 115, 75],
] as const;

// Lantern Cay breaks the west side of the carrier approach. Split Crown is the
// natural sightline at the far end of the shipping channel.
export const LANTERN_CAY = { x: -525, z: -1030 };

/**
 * Deterministic terrain heightfield shared 1-to-1 by 3D mesh generation,
 * GPU coastal ocean shading, physics collision, and AI terrain avoidance.
 * Returns height in meters: <= 0 is ocean floor/sea level, > 0 is land elevation.
 */
export function getTerrainHeight(x: number, z: number): number {
  // Keep central carrier harbor channel & bridge fly-under corridor clearly navigable
  const absX = Math.abs(x);
  const absZ = Math.abs(z);

  // Outer archipelago boundary ring + island ridges
  const radial = Math.hypot(x, z);
  const baseFbm = fbm2D(x * 0.00048 + 7.2, z * 0.00048 - 3.9, 4, 2.05, 0.52, 9101);
  const ridge = ridgedFbm2D(x * 0.00075 - 1.5, z * 0.00075 + 2.8, 3, 2.1, 0.5, 4417);

  // Define distinct tactical landforms around the harbor bay:
  // 1) Western Harbor Peninsula (x < -850, z in [-2400..2200])
  const westDist = Math.hypot((x + 1850) / 1050, (z + 100) / 2100);
  const westMask = 1 - smoothstep(0.45, 1.05, westDist);

  // 2) Eastern Twin-Canyon Island (x > 900, z in [-2100..2100]) with a carved canyon pass!
  const eastDist = Math.hypot((x - 1950) / 1150, (z - 150) / 2050);
  let eastMask = 1 - smoothstep(0.42, 1.02, eastDist);
  // Carve a dramatic canyon pass along z ≈ -150 + sin(x*0.003)*180 for canyon runs
  const canyonCenterZ = -150 + Math.sin(x * 0.0028) * 210;
  const canyonDist = Math.abs(z - canyonCenterZ);
  if (x > 1100 && x < 2900 && canyonDist < 220) {
    const carve = 1 - smoothstep(75, 220, canyonDist);
    eastMask *= 1 - carve * 0.92;
  }

  // 3) Northern Volcanic Archipelago & Raid Atoll (z < -2150)
  const northDist = Math.hypot((x - 200) / 2200, (z + 3200) / 1050);
  const northMask = 1 - smoothstep(0.45, 1.05, northDist);

  // 4) Southern Cliff Chain & Bridge Headlands (z in [1200..3600], flanking central strait)
  const southWestHeadland = 1 - smoothstep(0.4, 1.0, Math.hypot((x + 1250) / 720, (z - 1400) / 680));
  const southEastHeadland = 1 - smoothstep(0.4, 1.0, Math.hypot((x - 1250) / 720, (z - 1400) / 680));

  // 5) Scattered volcanic sea stacks / outer islands
  const islandField = smoothstep(0.54, 0.78, baseFbm) * smoothstep(1400, 2600, radial);

  let mask = Math.max(
    westMask * 0.95,
    eastMask * 1.0,
    northMask * 0.88,
    southWestHeadland * 0.85,
    southEastHeadland * 0.85,
    islandField * 0.72
  );

  // Enforce open shipping channel down the middle (|x| < 520 around carrier & bridge span)
  if (absX < 580 && absZ < 2200) {
    const channelClear = 1 - smoothstep(320, 580, absX);
    mask *= 1 - channelClear;
  }
  for (const [cx, cz, rx, rz] of CAYS) {
    if (Math.abs(x - cx) > rx * 1.1 || Math.abs(z - cz) > rz * 1.1) continue;
    const edge = Math.hypot((x - cx) / rx, (z - cz) / rz) + (baseFbm - .5) * .38;
    mask = Math.max(mask, .23 * (1 - smoothstep(.07, 1., edge)));
  }
  mask *= 1 - smoothstep(4280, 4770, Math.max(absX, absZ));

  // Flatten port quay apron on western waterfront (x in [-1180..-820], z in [-550..550])
  if (x > -1220 && x < -780 && Math.abs(z) < 620) {
    const portBlend = (1 - smoothstep(420, 620, Math.abs(z))) * (1 - smoothstep(140, 240, Math.abs(x + 980)));
    const targetPortH = 9.0;
    const rawH = mask <= 0.05 ? -18 : (mask * 260 * (0.42 + ridge * 0.72 + baseFbm * 0.28) - 10);
    return rawH * (1 - portBlend) + targetPortH * portBlend;
  }

  // A shallow reef shelf wraps the leeward side of Lantern Cay. This same depth
  // drives the surf and water color, so breakers stay attached to the contour.
  const cliffBoost = smoothstep(0.08, 0.32, mask);
  let rawHeight = mask <= .02 ? -22 + baseFbm * 14 : cliffBoost * (18 + mask * (115 + ridge * 240 + baseFbm * 95)) - 6;
  if (x > -1000 && x < -200 && z > -1400 && z < -780) {
    const reef = Math.hypot((x + 560) / 305, (z + 1040) / 164) + .08 * Math.sin(z * .04);
    const shallow = 1 - smoothstep(.78, 1.06, reef);
    rawHeight = Math.max(rawHeight, -20 + shallow * (15 + baseFbm * 3));
  }

  if (z < -2050 && z > -4080 && absX < 1850) {
    // The western buttress has a long, broken crest. A narrow plug rises on
    // the east wall. Both read through the haze at the lowest terrain LOD.
    const erodedX = x + 66 * Math.sin(z * .008) + 32 * Math.sin((x - z) * .011);
    const westWall = Math.hypot((erodedX + 660) / 840, (z + 3030) / 650);
    const west = (1 - smoothstep(.13, 1, westWall)) * 465;
    const spur = Math.max(0, 1 - Math.hypot((erodedX + 895) / 350, (z + 3020) / 285)) * 153;
    const eastWall = Math.hypot((erodedX - 550) / 690, (z + 3270) / 570);
    const east = (1 - smoothstep(.06, 1, eastWall)) * 389;
    const plug = Math.max(0, 1 - Math.hypot((erodedX - 663) / 310, (z + 3330) / 270)) * 212;
    rawHeight += Math.max(west + spur, east + plug) * (.82 + ridge * .20);
  }
  return rawHeight;
}

/** Generates R8 coastal proximity texture for GPU ocean depth shading & surf foam. */
export function generateTerrainCoastalMap(size = 256): Uint8Array {
  const bytes = new Uint8Array(size * size);
  const span = WORLD_HALF_SIZE * 2;
  for (let py = 0; py < size; py++) {
    const z = (py / (size - 1) - 0.5) * span;
    for (let px = 0; px < size; px++) {
      const x = (px / (size - 1) - 0.5) * span;
      const h = getTerrainHeight(x, z);
      // Map [-35 .. +60] meters cleanly into [0..255] with sea level (h=0) at ~128 (0.5)
      const norm = Math.max(0, Math.min(1, (h + 35) / 70));
      bytes[py * size + px] = Math.round(norm * 255);
    }
  }
  return bytes;
}

function getBiomeColor(height: number, slopeY: number): [number, number, number] {
  if (height > 405) {
    return slopeY < .76 ? [.56,.53,.55] : [.57,.62,.53];
  }
  if (height < 7) {
    // Wet beach / warm coastal sand
    return [0.94, 0.84, 0.60];
  }
  if (slopeY < 0.72 && height > 12) {
    // Steep coastal rock cliff
    return height > 140 ? [0.48, 0.54, 0.54] : [0.54, 0.49, 0.39];
  }
  if (height < 55) {
    // Lush emerald coastal meadow
    return [0.36, 0.64, 0.28];
  }
  if (height < 165) {
    // Deep forest olive ridge
    return [0.20, 0.47, 0.29];
  }
  if (height < 250) {
    return [0.22, 0.43, 0.33];
  }
  // Exposed volcanic ridgeline.
  return [0.37, 0.48, 0.42];
}

export interface TerrainChunk {
  cx: number;
  cz: number;
  centerX: number;
  centerZ: number;
  boundingRadius: number;
  lod0: MeshGeometryData;
  lod1: MeshGeometryData;
}

export interface TreePlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
}

/**
 * Builds chunked 3D elevated terrain meshes across the archipelago.
 * Skips pure-ocean chunks so vertex & draw budgets focus solely on land geometry.
 */
export function buildTerrainChunks(): { chunks: TerrainChunk[]; trees: TreePlacement[] } {
  const chunks: TerrainChunk[] = [];
  const trees: TreePlacement[] = [];
  const rng = new SeededRng(78421);

  const buildChunkGrid = (minX: number, minZ: number, step: number, cells: number): {
    mesh: MeshGeometryData | null;
    maxH: number;
  } => {
    const stride = cells + 1;
    // A one-vertex apron supplies central differences and matches adjacent
    // chunks at their seam without four extra noise evaluations per vertex.
    const padded = stride + 2;
    const heights = new Float32Array(padded * padded);
    let maxH = -999;

    for (let gz = -1; gz <= stride; gz++) {
      const wz = minZ + gz * step;
      for (let gx = -1; gx <= stride; gx++) {
        const wx = minX + gx * step;
        const h = getTerrainHeight(wx, wz);
        heights[(gz + 1) * padded + gx + 1] = h;
        if (gx >= 0 && gx < stride && gz >= 0 && gz < stride && h > maxH) maxH = h;
      }
    }

    // If entire chunk is submerged below ocean floor threshold, skip geometry
    if (maxH <= -0.5) {
      return { mesh: null, maxH };
    }

    const verts = new Float32Array(stride * stride * 10);
    const inds: number[] = [];

    for (let gz = 0; gz < stride; gz++) {
      const wz = minZ + gz * step;
      for (let gx = 0; gx < stride; gx++) {
        const wx = minX + gx * step;
        const sample = (gz + 1) * padded + gx + 1;
        const h = heights[sample];
        // Clamp underwater terrain skirting slightly below y=0 for clean water intersection
        const y = Math.max(-14, h);

        // Central-difference surface normal from shared heightfield
        let nx = heights[sample - 1] - heights[sample + 1];
        let ny = 2 * step;
        let nz = heights[sample - padded] - heights[sample + padded];
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        const [r, g, b] = getBiomeColor(h, ny);
        const o = (gz * stride + gx) * 10;
        verts[o] = wx;
        verts[o + 1] = y;
        verts[o + 2] = wz;
        verts[o + 3] = nx;
        verts[o + 4] = ny;
        verts[o + 5] = nz;
        verts[o + 6] = r;
        verts[o + 7] = g;
        verts[o + 8] = b;
        verts[o + 9] = -1.0;
      }
    }

    for (let gz = 0; gz < cells; gz++) {
      for (let gx = 0; gx < cells; gx++) {
        const a = gz * stride + gx;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        const sample = (gz + 1) * padded + gx + 1;
        const ha = heights[sample];
        const hb = heights[sample + 1];
        const hc = heights[sample + padded];
        const hd = heights[sample + padded + 1];
        // Skip submerged ocean quads to minimize overdraw
        if (ha <= -1 && hb <= -1 && hc <= -1 && hd <= -1) continue;
        inds.push(a, c, b, b, c, d);
      }
    }

    if (inds.length === 0) return { mesh: null, maxH };
    const indices = inds.length > 65535 ? new Uint32Array(inds) : new Uint16Array(inds);
    return {
      mesh: {
        vertices: verts,
        indices,
        boundingRadius: TERRAIN_CHUNK_SIZE * 0.85 + Math.max(0, maxH)
      },
      maxH
    };
  };

  const halfChunks = Math.floor(WORLD_HALF_SIZE / TERRAIN_CHUNK_SIZE);
  for (let cz = -halfChunks; cz < halfChunks; cz++) {
    for (let cx = -halfChunks; cx < halfChunks; cx++) {
      const minX = cx * TERRAIN_CHUNK_SIZE;
      const minZ = cz * TERRAIN_CHUNK_SIZE;
      const lod0Res = buildChunkGrid(minX, minZ, 40, 30); // 40m grid
      if (!lod0Res.mesh) continue;
      const lod1Res = buildChunkGrid(minX, minZ, 100, 12); // 100m grid LOD
      chunks.push({
        cx,
        cz,
        centerX: minX + TERRAIN_CHUNK_SIZE * 0.5,
        centerZ: minZ + TERRAIN_CHUNK_SIZE * 0.5,
        boundingRadius: lod0Res.mesh.boundingRadius,
        lod0: lod0Res.mesh,
        lod1: lod1Res.mesh ?? lod0Res.mesh
      });

      // Coastal palm groves on the low slopes and cays.
      for (let i = 0; i < 70; i++) {
        const tx = minX + rng.range(40, TERRAIN_CHUNK_SIZE - 40);
        const tz = minZ + rng.range(40, TERRAIN_CHUNK_SIZE - 40);
        if (tx > -1250 && tx < -750 && Math.abs(tz) < 660) continue; // Keep port apron clear
        const ty = getTerrainHeight(tx, tz);
        if (ty > 3 && ty < 120) {
          const hSlope = Math.abs(getTerrainHeight(tx + 12, tz) - ty);
          if (hSlope < 7) {
            trees.push({
              x: tx,
              y: ty - 0.5,
              z: tz,
              scale: rng.range(0.85, 1.45),
              yaw: rng.range(0, Math.PI * 2)
            });
          }
        }
      }
    }
  }

  // Windbreak and trailing palm spit give the beacon island a distinct profile.
  for (const [dx,dz] of [[-64,-16],[-36,-20],[-16,15],[12,27],[35,16],[54,8],[76,5],[91,-3],[103,-5]]) {
    const x = LANTERN_CAY.x + dx, z = LANTERN_CAY.z + dz;
    trees.push({x, y:getTerrainHeight(x,z)-.55, z, scale:rng.range(1.05,1.44), yaw:rng.range(-.6,.6)});
  }
  return { chunks, trees };
}

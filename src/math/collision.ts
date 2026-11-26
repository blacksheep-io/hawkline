import type { Vec3 } from './vec3';

export interface FrustumPlane {
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

/**
 * Extracts 6 normalized view-frustum planes (Left, Right, Bottom, Top, Near, Far)
 * directly from a column-major View-Projection matrix using the Gribb-Hartmann method.
 */
export function extractFrustumPlanes(vp: Float32Array, out: FrustumPlane[] = []): FrustumPlane[] {
  const setPlane = (idx: number, nx: number, ny: number, nz: number, d: number) => {
    const len = Math.hypot(nx, ny, nz) || 1;
    const inv = 1 / len;
    if (!out[idx]) {
      out[idx] = { nx: nx * inv, ny: ny * inv, nz: nz * inv, d: d * inv };
    } else {
      out[idx].nx = nx * inv;
      out[idx].ny = ny * inv;
      out[idx].nz = nz * inv;
      out[idx].d = d * inv;
    }
  };

  // Row vectors of column-major matrix vp
  const r0x = vp[0], r0y = vp[4], r0z = vp[8],  r0w = vp[12];
  const r1x = vp[1], r1y = vp[5], r1z = vp[9],  r1w = vp[13];
  const r2x = vp[2], r2y = vp[6], r2z = vp[10], r2w = vp[14];
  const r3x = vp[3], r3y = vp[7], r3z = vp[11], r3w = vp[15];

  setPlane(0, r3x + r0x, r3y + r0y, r3z + r0z, r3w + r0w); // Left
  setPlane(1, r3x - r0x, r3y - r0y, r3z - r0z, r3w - r0w); // Right
  setPlane(2, r3x + r1x, r3y + r1y, r3z + r1z, r3w + r1w); // Bottom
  setPlane(3, r3x - r1x, r3y - r1y, r3z - r1z, r3w - r1w); // Top
  setPlane(4, r3x + r2x, r3y + r2y, r3z + r2z, r3w + r2w); // Near
  setPlane(5, r3x - r2x, r3y - r2y, r3z - r2z, r3w - r2w); // Far
  return out;
}

/** Tests whether a bounding sphere is at least partially inside all 6 frustum planes. */
export function isSphereInFrustum(planes: readonly FrustumPlane[], x: number, y: number, z: number, radius: number): boolean {
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    if (p.nx * x + p.ny * y + p.nz * z + p.d < -radius) {
      return false;
    }
  }
  return true;
}

/**
 * Computes squared shortest distance between line segment [a, b] and point c.
 * Used for swept projectile collision detection to eliminate bullet tunneling at high airspeeds.
 */
export function segmentPointDistanceSq(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq < 1e-8) {
    return acx * acx + acy * acy + acz * acz;
  }
  let t = (acx * abx + acy * aby + acz * abz) / abLenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const px = ax + abx * t - cx;
  const py = ay + aby * t - cy;
  const pz = az + abz * t - cz;
  return px * px + py * py + pz * pz;
}

/**
 * Computes the intersection of a ray (origin, dir) with horizontal plane y = planeY.
 * Returns null if ray is parallel or points away from the plane.
 */
export function intersectRayHorizontalPlane(
  origin: Readonly<Vec3>,
  dir: Readonly<Vec3>,
  planeY = 0
): { t: number; point: Vec3 } | null {
  if (Math.abs(dir.y) < 1e-6) return null;
  const t = (planeY - origin.y) / dir.y;
  if (t < 0) return null;
  return {
    t,
    point: {
      x: origin.x + dir.x * t,
      y: planeY,
      z: origin.z + dir.z * t
    }
  };
}

/** Axis-aligned bounding box overlap test against a sphere (used for bridge piers, carrier, crates). */
export function sphereIntersectsAABB(
  sx: number,
  sy: number,
  sz: number,
  radius: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number
): boolean {
  const cx = sx < minX ? minX : sx > maxX ? maxX : sx;
  const cy = sy < minY ? minY : sy > maxY ? maxY : sy;
  const cz = sz < minZ ? minZ : sz > maxZ ? maxZ : sz;
  const dx = sx - cx;
  const dy = sy - cy;
  const dz = sz - cz;
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}

import type { Mat4 } from './mat4';
import type { Vec3 } from './vec3';

/**
 * Unit quaternion representation [x, y, z, w] for smooth orientation interpolation (SLERP)
 * and gimbal-lock-free rotation composition.
 */
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const quat = (x = 0, y = 0, z = 0, w = 1): Quat => ({ x, y, z, w });

export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len > 1e-8) {
    const inv = 1 / len;
    q.x *= inv;
    q.y *= inv;
    q.z *= inv;
    q.w *= inv;
  } else {
    q.x = 0;
    q.y = 0;
    q.z = 0;
    q.w = 1;
  }
  return q;
}

export function quatFromAxisAngle(axis: Readonly<Vec3>, angleRad: number, out: Quat = { x: 0, y: 0, z: 0, w: 1 }): Quat {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  const len = Math.hypot(axis.x, axis.y, axis.z) || 1;
  out.x = (axis.x / len) * s;
  out.y = (axis.y / len) * s;
  out.z = (axis.z / len) * s;
  out.w = Math.cos(half);
  return out;
}

export function multiplyQuat(a: Readonly<Quat>, b: Readonly<Quat>, out: Quat = { x: 0, y: 0, z: 0, w: 1 }): Quat {
  const ax = a.x, ay = a.y, az = a.z, aw = a.w;
  const bx = b.x, by = b.y, bz = b.z, bw = b.w;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

/** Spherical linear interpolation (SLERP) along shortest arc. */
export function slerpQuat(a: Readonly<Quat>, b: Readonly<Quat>, t: number, out: Quat = { x: 0, y: 0, z: 0, w: 1 }): Quat {
  let bx = b.x, by = b.y, bz = b.z, bw = b.w;
  let cosHalfTheta = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cosHalfTheta < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
    cosHalfTheta = -cosHalfTheta;
  }
  if (cosHalfTheta > 0.9995) {
    out.x = a.x + (bx - a.x) * t;
    out.y = a.y + (by - a.y) * t;
    out.z = a.z + (bz - a.z) * t;
    out.w = a.w + (bw - a.w) * t;
    return normalizeQuat(out);
  }
  const halfTheta = Math.acos(cosHalfTheta);
  const sinHalfTheta = Math.sqrt(1 - cosHalfTheta * cosHalfTheta);
  const ratioA = Math.sin((1 - t) * halfTheta) / sinHalfTheta;
  const ratioB = Math.sin(t * halfTheta) / sinHalfTheta;
  out.x = a.x * ratioA + bx * ratioB;
  out.y = a.y * ratioA + by * ratioB;
  out.z = a.z * ratioA + bz * ratioB;
  out.w = a.w * ratioA + bw * ratioB;
  return out;
}

export function rotateVec3ByQuat(v: Readonly<Vec3>, q: Readonly<Quat>, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  out.x = v.x + q.w * tx + (q.y * tz - q.z * ty);
  out.y = v.y + q.w * ty + (q.z * tx - q.x * tz);
  out.z = v.z + q.w * tz + (q.x * ty - q.y * tx);
  return out;
}

export function quatToMat4(q: Readonly<Quat>, pos: Readonly<Vec3>, out: Mat4 = new Float32Array(16)): Mat4 {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;

  out[0] = 1 - (yy + zz); out[4] = xy - wz;       out[8] = xz + wy;        out[12] = pos.x;
  out[1] = xy + wz;       out[5] = 1 - (xx + zz); out[9] = yz - wx;        out[13] = pos.y;
  out[2] = xz - wy;       out[6] = yz + wx;       out[10] = 1 - (xx + yy); out[14] = pos.z;
  out[3] = 0;             out[7] = 0;             out[11] = 0;             out[15] = 1;
  return out;
}

/**
 * 3D Vector mathematics utilities (right-handed Y-up coordinate system).
 * Provides both pure allocation-returning helpers and zero-GC mutable variants
 * for the 60 Hz fixed-timestep simulation loop.
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export function setVec3(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function copyVec3(out: Vec3, a: Readonly<Vec3>): Vec3 {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}

export function addVec3(a: Readonly<Vec3>, b: Readonly<Vec3>, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function subVec3(a: Readonly<Vec3>, b: Readonly<Vec3>, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function scaleVec3(a: Readonly<Vec3>, s: number, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  out.x = a.x * s;
  out.y = a.y * s;
  out.z = a.z * s;
  return out;
}

export function addScaledVec3(
  a: Readonly<Vec3>,
  b: Readonly<Vec3>,
  s: number,
  out: Vec3 = { x: 0, y: 0, z: 0 }
): Vec3 {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  out.z = a.z + b.z * s;
  return out;
}

/** Dot product: a · b = |a||b|cos(θ). */
export function dotVec3(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Cross product: a × b perpendicular to both inputs under right-hand rule. */
export function crossVec3(
  a: Readonly<Vec3>,
  b: Readonly<Vec3>,
  out: Vec3 = { x: 0, y: 0, z: 0 }
): Vec3 {
  const ax = a.x, ay = a.y, az = a.z;
  const bx = b.x, by = b.y, bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

export function lengthSqVec3(a: Readonly<Vec3>): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function lengthVec3(a: Readonly<Vec3>): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function distanceVec3(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function distanceSqVec3(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export function normalizeVec3(a: Readonly<Vec3>, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  const len = Math.hypot(a.x, a.y, a.z);
  if (len > 1e-8) {
    const inv = 1 / len;
    out.x = a.x * inv;
    out.y = a.y * inv;
    out.z = a.z * inv;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
  }
  return out;
}

export function lerpVec3(
  a: Readonly<Vec3>,
  b: Readonly<Vec3>,
  t: number,
  out: Vec3 = { x: 0, y: 0, z: 0 }
): Vec3 {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  return out;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Wraps an angle in radians into [-π, π]. */
export function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/**
 * Computes unit forward vector from heading yaw (around +Y) and climb pitch.
 * Convention: yaw = 0 faces -Z; positive yaw turns right (+X on yaw = +π/2? wait:
 * let yaw rotate clockwise looking down +Y so sin(yaw) -> +X, -cos(yaw) -> -Z).
 */
export function forwardFromYawPitch(yaw: number, pitch: number, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  const cp = Math.cos(pitch);
  out.x = Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * cp;
  return out;
}

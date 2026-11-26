import type { Vec3 } from './vec3';

/**
 * 4×4 column-major matrix math stored in Float32Array(16) for zero-copy WebGL2 uniforms.
 * Index layout: col * 4 + row.
 * Homogeneous transformation: v' = M * [x, y, z, 1]^T.
 */
export type Mat4 = Float32Array;

export function createMat4(): Mat4 {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

export function identityMat4(out: Mat4 = new Float32Array(16)): Mat4 {
  out.fill(0);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

/** Multiplies out = a * b (column-major). Safe when out aliases a or b. */
export function multiplyMat4(a: Float32Array, b: Float32Array, out: Mat4 = new Float32Array(16)): Mat4 {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  for (let col = 0; col < 4; col++) {
    const o = col * 4;
    const b0 = b[o], b1 = b[o + 1], b2 = b[o + 2], b3 = b[o + 3];
    out[o]     = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
    out[o + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
    out[o + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
    out[o + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
  }
  return out;
}

/**
 * Standard right-handed perspective projection matrix mapping NDC z to [-1, 1].
 */
export function perspectiveMat4(
  fovYRad: number,
  aspect: number,
  near: number,
  far: number,
  out: Mat4 = new Float32Array(16)
): Mat4 {
  const f = 1.0 / Math.tan(fovYRad * 0.5);
  const nf = 1.0 / (near - far);
  out.fill(0);
  out[0] = f / Math.max(1e-4, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

/**
 * Builds a right-handed view matrix transforming world coordinates into camera space.
 */
export function lookAtMat4(
  eye: Readonly<Vec3>,
  target: Readonly<Vec3>,
  up: Readonly<Vec3>,
  out: Mat4 = new Float32Array(16)
): Mat4 {
  let zx = eye.x - target.x;
  let zy = eye.y - target.y;
  let zz = eye.z - target.z;
  let len = Math.hypot(zx, zy, zz);
  if (len < 1e-8) {
    zz = 1;
    len = 1;
  }
  zx /= len;
  zy /= len;
  zz /= len;

  // right = normalize(up × zAxis)
  let xx = up.y * zz - up.z * zy;
  let xy = up.z * zx - up.x * zz;
  let xz = up.x * zy - up.y * zx;
  len = Math.hypot(xx, xy, xz);
  if (len < 1e-8) {
    // Fallback if view aligns with up vector
    xx = 1;
    xy = 0;
    xz = 0;
  } else {
    xx /= len;
    xy /= len;
    xz /= len;
  }

  // camera up = zAxis × right
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx; out[4] = xy; out[8] = xz;  out[12] = -(xx * eye.x + xy * eye.y + xz * eye.z);
  out[1] = yx; out[5] = yy; out[9] = yz;  out[13] = -(yx * eye.x + yy * eye.y + yz * eye.z);
  out[2] = zx; out[6] = zy; out[10] = zz; out[14] = -(zx * eye.x + zy * eye.y + zz * eye.z);
  out[3] = 0;  out[7] = 0;  out[11] = 0;  out[15] = 1;
  return out;
}

/**
 * Composes a Model matrix from position, aerospace yaw-pitch-roll (YXZ intrinsic), and uniform/per-axis scale.
 * Local aircraft basis: -Z forward, +X right wing, +Y canopy up.
 * - Yaw rotates around +Y: yaw=0 -> forward=(0,0,-1), yaw=+π/2 -> forward=(+1,0,0) (right-turn clockwise from above).
 * - Pitch tilts nose up (+Y) around local +X right wing.
 * - Roll banks right wing down (+roll around forward -Z or -roll around +Z).
 */
export function composeAircraftModelMat4(
  pos: Readonly<Vec3>,
  yaw: number,
  pitch: number,
  roll: number,
  sx = 1,
  sy = 1,
  sz = 1,
  out: Mat4 = new Float32Array(16)
): Mat4 {
  // Forward unit vector (local -Z maps to world +fwd)
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const syaw = Math.sin(yaw);
  const cyaw = Math.cos(yaw);

  const fx = syaw * cp;
  const fy = sp;
  const fz = -cyaw * cp;

  // Unbanked right vector = normalize(fwd × worldUp(0,1,0)) = (cyaw, 0, syaw)
  const ux = cyaw;
  const uy = 0;
  const uz = syaw;

  // Unbanked up vector = right × fwd
  const vx = uy * fz - uz * fy;
  const vy = uz * fx - ux * fz;
  const vz = ux * fy - uy * fx;

  // Apply bank roll around forward vector: positive roll banks right wing DOWN (-up)
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);

  // Local +X (right) = ux*cr - vx*sr
  const rx = ux * cr - vx * sr;
  const ry = uy * cr - vy * sr;
  const rz = uz * cr - vz * sr;

  // Local +Y (up) = ux*sr + vx*cr
  const upx = ux * sr + vx * cr;
  const upy = uy * sr + vy * cr;
  const upz = uz * sr + vz * cr;

  // Local +Z = -fwd
  const bx = -fx;
  const by = -fy;
  const bz = -fz;

  out[0] = rx * sx;  out[4] = upx * sy; out[8] = bx * sz;  out[12] = pos.x;
  out[1] = ry * sx;  out[5] = upy * sy; out[9] = by * sz;  out[13] = pos.y;
  out[2] = rz * sx;  out[6] = upz * sy; out[10] = bz * sz; out[14] = pos.z;
  out[3] = 0;        out[7] = 0;        out[11] = 0;       out[15] = 1;
  return out;
}

/**
 * Composes a standard TRS matrix rotating around Y (yaw) and scaling.
 */
export function composeTRSYawMat4(
  x: number,
  y: number,
  z: number,
  yaw: number,
  sx = 1,
  sy = 1,
  sz = 1,
  out: Mat4 = new Float32Array(16)
): Mat4 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  out[0] = c * sx;  out[4] = 0;  out[8] = s * sz;  out[12] = x;
  out[1] = 0;       out[5] = sy; out[9] = 0;       out[13] = y;
  out[2] = -s * sx; out[6] = 0;  out[10] = c * sz; out[14] = z;
  out[3] = 0;       out[7] = 0;  out[11] = 0;      out[15] = 1;
  return out;
}

/**
 * Projects a 3D world coordinate through a View-Projection matrix into normalized screen coordinates [0..1] + clip depth w.
 */
export function projectWorldToScreen(
  world: Readonly<Vec3>,
  vp: Float32Array,
  viewportW: number,
  viewportH: number
): { x: number; y: number; depth: number; visible: boolean } {
  const cx = vp[0] * world.x + vp[4] * world.y + vp[8] * world.z + vp[12];
  const cy = vp[1] * world.x + vp[5] * world.y + vp[9] * world.z + vp[13];
  const cz = vp[2] * world.x + vp[6] * world.y + vp[10] * world.z + vp[14];
  const cw = vp[3] * world.x + vp[7] * world.y + vp[11] * world.z + vp[15];

  if (cw <= 0.001) {
    // Behind camera: reflect direction for off-screen edge arrow indicators
    const inv = 1 / Math.max(0.001, Math.abs(cw));
    return {
      x: (0.5 - (cx * inv) * 0.5) * viewportW,
      y: (0.5 + (cy * inv) * 0.5) * viewportH,
      depth: cw,
      visible: false
    };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  const sx = (ndcX * 0.5 + 0.5) * viewportW;
  const sy = (0.5 - ndcY * 0.5) * viewportH;
  const visible = ndcX >= -1 && ndcX <= 1 && ndcY >= -1 && ndcY <= 1 && ndcZ >= -1 && ndcZ <= 1;
  return { x: sx, y: sy, depth: cw, visible };
}

import { describe, expect, it } from 'vitest';
import { VoxelGrid } from '../../src/assets/voxelMesh';
import {
  composeAircraftModelMat4,
  createMat4,
  degToRad,
  extractFrustumPlanes,
  forwardFromYawPitch,
  isSphereInFrustum,
  lookAtMat4,
  multiplyMat4,
  perspectiveMat4,
  projectWorldToScreen,
  segmentPointDistanceSq
} from '../../src/math';

describe('3D Math & Graphics Pipeline Foundation', () => {
  it('computes forward vector along -Z at yaw=0, pitch=0', () => {
    const f = forwardFromYawPitch(0, 0);
    expect(f.x).toBeCloseTo(0, 5);
    expect(f.y).toBeCloseTo(0, 5);
    expect(f.z).toBeCloseTo(-1, 5);
  });

  it('projects world point in front of camera to screen center', () => {
    const proj = perspectiveMat4(degToRad(60), 16 / 9, 0.5, 5000);
    const view = lookAtMat4({ x: 0, y: 10, z: 50 }, { x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 });
    const vp = multiplyMat4(proj, view, createMat4());
    const p = projectWorldToScreen({ x: 0, y: 10, z: 0 }, vp, 1280, 720);
    expect(p.visible).toBe(true);
    expect(p.x).toBeCloseTo(640, 1);
    expect(p.y).toBeCloseTo(360, 1);
  });

  it('extracts frustum planes and culls spheres behind camera', () => {
    const proj = perspectiveMat4(degToRad(60), 1, 1, 1000);
    const view = lookAtMat4({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -10 }, { x: 0, y: 1, z: 0 });
    const vp = multiplyMat4(proj, view);
    const planes = extractFrustumPlanes(vp);
    expect(isSphereInFrustum(planes, 0, 0, -50, 5)).toBe(true);
    expect(isSphereInFrustum(planes, 0, 0, 40, 5)).toBe(false);
    expect(isSphereInFrustum(planes, 500, 0, -50, 5)).toBe(false);
  });

  it('swept segment collision detects high-speed projectile passing through target center', () => {
    // Bullet moved from z=-100 to z=+100 in one frame; target sits at (3, 0, 0)
    const dSq = segmentPointDistanceSq(0, 0, -100, 0, 0, 100, 3, 0, 0);
    expect(Math.sqrt(dSq)).toBeCloseTo(3, 5);
  });

  it('composeAircraftModelMat4 builds orthonormal rotation basis', () => {
    const m = composeAircraftModelMat4({ x: 10, y: 20, z: -30 }, 0.4, 0.2, -0.3);
    const dotXY = m[0] * m[4] + m[1] * m[5] + m[2] * m[6];
    const lenX = Math.hypot(m[0], m[1], m[2]);
    expect(dotXY).toBeCloseTo(0, 5);
    expect(lenX).toBeCloseTo(1, 5);
    expect(m[12]).toBe(10);
    expect(m[13]).toBe(20);
    expect(m[14]).toBe(-30);
  });

  it('VoxelGrid culls hidden interior faces between adjacent voxels', () => {
    const g = new VoxelGrid();
    g.set(0, 0, 0, 0xffffff);
    g.set(1, 0, 0, 0xffffff);
    const mesh = g.buildMesh(1);
    // 2 cubes = 12 faces total, 2 shared faces culled => 10 faces * 2 tris = 20 tris = 60 indices
    expect(mesh.indices.length).toBe(60);
  });
});

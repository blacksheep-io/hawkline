import type { MeshGeometryData } from '../renderer';
import { VoxelGrid } from './voxelMesh';
export { buildAircraftGeometry, buildLandingGearGeometry, drawEngineExhaust } from './airframe';

/** Homing missile voxel model. */
export function buildMissileGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(0, 0, -3, 0, 0, 2, 0xf2f5f7);
  g.set(0, 0, -4, 0xff493b); // Seeker nose
  g.setSym(1, 0, 1, 0x5c6878); // Fins
  g.set(0, 1, 1, 0x5c6878);
  g.set(0, 0, 3, 0xffb32c, true); // Rocket motor flame
  return g.buildMesh(0.32, [0, 0, 0]);
}

/** Support drone voxel model (Kill-streak autonomous wingman turret). */
export function buildSupportDroneGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(-1, 0, -2, 1, 1, 2, 0x3b4858);
  g.set(0, 1, -2, 0x38d9ff, true); // Sensor eye
  g.setSym(2, 0, 0, 0xff9f1c);
  g.setSym(2, 0, 1, 0x2a313b);
  g.set(0, 0, 3, 0x38d9ff, true);
  return g.buildMesh(0.38, [0, 0, 0]);
}

/** Ejection pilot + striped canopy parachute voxel model. */
export function buildParachuteGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  // Pilot hanging below
  g.fillBox(0, 0, 0, 0, 2, 0, 0x2c3442); // Flight suit
  g.set(0, 3, 0, 0xf4f6f8); // Helmet
  g.set(0, 3, -1, 0xff7a1f); // Visor trim

  // Shroud lines (voxel struts)
  g.setSym(1, 5, 0, 0xb8c4d0);
  g.setSym(2, 7, 0, 0xb8c4d0);
  g.set(0, 5, 1, 0xb8c4d0);
  g.set(0, 5, -1, 0xb8c4d0);

  // Orange & white striped dome canopy
  for (let x = -4; x <= 4; x++) {
    for (let z = -3; z <= 3; z++) {
      const dist = Math.hypot(x * 0.9, z * 1.1);
      if (dist <= 4.3) {
        const y = Math.round(10 - dist * 0.45);
        const stripe = Math.abs(x) % 2 === 0 ? 0xff6b1a : 0xf4f6f8;
        g.set(x, y, z, stripe);
      }
    }
  }
  return g.buildMesh(0.42, [0, 0, 0]);
}

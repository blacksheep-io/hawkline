import type { AircraftId, LiveryPalette } from '../aircraft/aircraftConfig';
import type { MeshGeometryData } from '../renderer';
import { VoxelGrid } from './voxelMesh';

/**
 * Generates original 3D voxel meshes for each HAWKLINE aircraft class (LOD0 & LOD1),
 * retractable landing gear, missiles, support drone, pilot, and ejection parachute.
 * Coordinate convention: -Z = Nose Forward, +X = Right Wing, +Y = Up.
 */
export function buildAircraftGeometry(
  id: AircraftId,
  palette: LiveryPalette,
  lod: 0 | 1 = 0
): MeshGeometryData {
  const g = new VoxelGrid();
  const { body, bodyDark, trim, canopy, exhaust } = palette;
  const intake = 0x131922;
  const missileWhite = 0xe8eef2;

  if (id === 'falcon') {
    // Central fuselage spine (-Z nose at -12 to +10 tail)
    g.fillBox(-1, 0, -9, 1, 1, 8, body);
    g.fillBox(0, 1, -11, 0, 1, -8, body);
    g.set(0, 0, -12, bodyDark); // Nose cone tip
    g.fillBox(-1, -1, -7, 1, -1, 7, bodyDark); // Lower fuselage + chin intake
    g.set(0, -1, -7, intake);

    // Bubble canopy
    g.fillBox(0, 2, -6, 0, 2, -2, canopy, false);
    g.set(0, 1, -7, canopy, false);

    // Swept delta main wings
    for (let z = -3; z <= 5; z++) {
      const span = Math.min(8, 2 + Math.floor((z + 3) * 0.85));
      for (let x = 2; x <= span; x++) {
        const isEdge = x === span || (z >= 4 && x > 3);
        g.setSym(x, 0, z, isEdge ? trim : body);
        if (lod === 0 && x <= 4 && z >= 0 && z <= 3) {
          g.setSym(x, -1, z, bodyDark);
        }
      }
    }
    // Underwing ordnance
    if (lod === 0) {
      g.fillBoxSym(4, -1, 0, 4, -1, 3, missileWhite);
      g.setSym(4, -1, -1, trim);
    }

    // Horizontal stabilizers
    for (let z = 6; z <= 9; z++) {
      const span = z <= 7 ? 4 : 3;
      for (let x = 2; x <= span; x++) {
        g.setSym(x, 0, z, x === span ? trim : bodyDark);
      }
    }

    // Canted twin tail fins
    for (let y = 1; y <= 4; y++) {
      const x = y <= 2 ? 2 : 3;
      g.setSym(x, y, 6 + Math.floor(y * 0.5), y === 4 ? trim : body);
      g.setSym(x, y, 7 + Math.floor(y * 0.5), y === 4 ? trim : bodyDark);
    }

    // Twin glowing exhausts
    g.setSym(1, 0, 9, bodyDark);
    g.setSym(1, 0, 10, exhaust, true);
    g.set(0, 0, 9, bodyDark);

    return g.buildMesh(0.42, [0, 0, 0]);
  }

  if (id === 'viper') {
    // Sleek needle-nose forward-swept interceptor
    g.fillBox(0, 0, -13, 0, 1, 9, body);
    g.fillBox(-1, 0, -6, 1, 0, 7, body);
    g.fillBox(-1, -1, -5, 1, -1, 6, bodyDark);
    g.set(0, 0, -14, trim);
    g.set(0, -1, -6, intake);

    // Narrow aerodynamic canopy
    g.fillBox(0, 2, -7, 0, 2, -3, canopy);
    g.set(0, 1, -8, canopy);

    // Forward-swept wings (outer wingtips reach forward toward -Z!)
    for (let x = 2; x <= 8; x++) {
      const zCenter = Math.round(3 - (x - 2) * 0.72);
      g.setSym(x, 0, zCenter, x >= 7 ? trim : body);
      g.setSym(x, 0, zCenter + 1, x === 8 ? trim : body);
      if (x <= 5) g.setSym(x, 0, zCenter + 2, bodyDark);
    }

    // Canard foreplanes near nose
    g.setSym(2, 0, -7, trim);
    g.setSym(3, 0, -6, body);

    // Tall dorsal tail fin + ventral strakes
    for (let y = 1; y <= 5; y++) {
      const z = 5 + Math.floor(y * 0.6);
      g.set(0, y, z, y === 5 ? trim : body);
      g.set(0, y, z + 1, bodyDark);
    }
    g.setSym(2, -1, 7, trim);

    // Central high-output afterburner
    g.fillBox(0, 0, 10, 0, 0, 11, exhaust, true);
    g.setSym(1, 0, 9, bodyDark);

    return g.buildMesh(0.4, [0, 0, 0]);
  }

  // BULWARK — heavy twin-boom armored strike jet
  g.fillBox(-1, 0, -10, 1, 1, 6, body);
  g.fillBox(-2, -1, -6, 2, 0, 6, bodyDark);
  g.set(0, 0, -11, bodyDark);
  g.set(0, 1, -10, trim);
  g.setSym(2, 0, -6, intake);

  // Armored twin-seat canopy
  g.fillBox(-1, 2, -6, 1, 2, -2, canopy);
  g.set(0, 2, -7, canopy);

  // Broad armored straight/tapered wings
  for (let z = -3; z <= 4; z++) {
    const span = z < -1 ? 5 + (z + 3) * 2 : 9;
    for (let x = 2; x <= span; x++) {
      const wingCol = x === span ? trim : z === 4 ? bodyDark : body;
      g.setSym(x, 0, z, wingCol);
      if (lod === 0 && x <= 6) g.setSym(x, -1, z, bodyDark);
    }
  }

  // Twin engine pods / booms extending aft
  g.fillBoxSym(3, 0, 4, 4, 1, 9, bodyDark);
  g.fillBoxSym(3, 1, 9, 4, 1, 10, exhaust, true);
  g.fillBoxSym(3, 0, 10, 4, 0, 10, exhaust, true);

  // Twin vertical fins on engine booms + bridge tailplane
  for (let y = 2; y <= 4; y++) {
    g.setSym(3, y, 7, y === 4 ? trim : body);
    g.setSym(3, y, 8, bodyDark);
  }
  g.fillBox(-2, 1, 8, 2, 1, 9, bodyDark);

  // Heavy underwing missile pods
  if (lod === 0) {
    g.fillBoxSym(6, -1, -1, 6, -1, 3, missileWhite);
    g.setSym(6, -1, -2, trim);
    g.fillBoxSym(8, -1, 0, 8, -1, 3, missileWhite);
  }

  return g.buildMesh(0.45, [0, 0, 0]);
}

/** Retractable landing gear struts + wheels rendered on carrier deck. */
export function buildLandingGearGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  const strut = 0x8f9aa6;
  const tire = 0x16191f;
  // Nose gear
  g.fillBox(0, -3, -6, 0, -2, -6, strut);
  g.set(0, -4, -6, tire);
  // Main gears
  g.fillBoxSym(3, -3, 1, 3, -2, 1, strut);
  g.fillBoxSym(3, -4, 0, 3, -4, 1, tire);
  return g.buildMesh(0.42, [0, 0, 0]);
}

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

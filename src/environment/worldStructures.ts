import { VoxelGrid } from '../assets/voxelMesh';
import type { MeshGeometryData } from '../renderer';
import { getTerrainHeight, LANTERN_CAY } from '../terrain/worldTerrain';

export interface ColliderBox {
  id: string;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface StaticStructureInstance {
  id: string;
  meshKey:
    | 'carrier'
    | 'bridge'
    | 'portQuay'
    | 'lighthouse'
    | 'cargoShip'
    | 'crane'
    | 'smokestack';
  x: number;
  y: number;
  z: number;
  yaw: number;
  boundingRadius: number;
}

export interface InstancedPropPlacement {
  kind: 'container' | 'buoy' | 'tree';
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
  tint: [number, number, number, number];
}

export const CARRIER_ORIGIN = { x: 0, y: 0, z: -260, yaw: 0 }; // Facing -Z (north) along channel
export const CARRIER_DECK_Y = 14.0;

/** Builds CVN-07 HAWKLINE aircraft carrier voxel mesh. */
export function buildCarrierGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  const hull = 0x36414f;
  const hullDark = 0x222933;
  const deck = 0x515965;
  const stripeWhite = 0xebeff2;
  const hazardYellow = 0xffb703;
  const hazardBlack = 0x16191f;
  const towerCol = 0x566475;
  const glass = 0x45d6ff;
  const deckLight = 0xff9a1f;

  // Lower hull (z from -42 bow to +42 stern)
  for (let z = -42; z <= 42; z++) {
    const halfW = z < -28 ? Math.max(3, Math.round(9 - (-28 - z) * 0.42)) : 9;
    g.fillBox(-halfW, 0, z, halfW, 3, z, z % 6 === 0 ? hullDark : hull);
  }
  // Waterline red boot-top
  g.fillBox(-9, 0, -28, 9, 0, 42, 0x8d2b24);

  // Flight deck overhang. Keep the launch lane flush with the flight physics surface.
  for (let z = -43; z <= 43; z++) {
    const leftW = z < -30 ? Math.max(4, 11 - Math.round((-30 - z) * 0.5)) : 12;
    const rightW = z < -30 ? Math.max(4, 10 - Math.round((-30 - z) * 0.45)) : 10;
    g.fillBox(-leftW, 4, z, rightW, 4, z, z % 13 === 0 ? 0x49515c : deck);
    // Deck edge hazard markings
    if (z % 2 === 0) {
      g.set(-leftW, 4, z, hazardYellow);
      g.set(rightW, 4, z, hazardYellow);
    } else {
      g.set(-leftW, 4, z, hazardBlack);
      g.set(rightW, 4, z, hazardBlack);
    }
  }

  // Amber lights along both sides of the bow and stern.
  g.setSym(5, 4, -40, deckLight, true);
  g.setSym(6, 4, 41, deckLight, true);

  // Starboard island tower (+X side)
  g.fillBox(7, 5, -6, 10, 10, 10, towerCol);
  g.fillBox(7, 11, -4, 9, 13, 6, hull);
  g.fillBox(6, 11, -3, 6, 11, 3, glass); // Bridge windows
  g.fillBox(8, 14, 0, 8, 18, 1, hullDark); // Radar mast
  g.fillBox(7, 17, 0, 9, 17, 0, stripeWhite);
  g.set(8, 19, 0, 0xff493b, true); // Mast beacon
  for (const z of [-4, 0, 4, 8]) g.set(7, 9, z, 0x85b7c9, true);
  g.fillBox(7, 9, 10, 9, 9, 10, 0x85b7c9, true);
  g.set(10, 9, 10, 0x485e75);
  g.fillBox(8, 5, 10, 9, 6, 10, 0x374655);
  g.set(10, 7, 10, deckLight, true);
  g.fillBox(6, 10, -5, 10, 10, 9, 0x36414f);
  g.fillBox(6, 13, -3, 10, 13, 5, 0x77868c);
  g.fillBox(8, 15, 3, 8, 17, 3, 0x394450);
  g.fillBox(6, 17, 3, 10, 17, 3, 0x8997a0);

  // The upper face of y=4 sits at (4 + 0.5 + 0.5) * 2.8 = 14 m.
  const hullMesh = g.buildMesh(2.8, [0, 0.5, 0]);
  // Identify the flat steel deck in the shared material's dusk light pass.
  for (let i = 0; i < hullMesh.vertices.length; i += 10) {
    if (Math.abs(hullMesh.vertices[i + 1] - CARRIER_DECK_Y) < .01 && hullMesh.vertices[i + 4] > .99) {
      hullMesh.vertices[i + 9] = 1.035;
    }
  }
  const paint: number[] = [];
  const paintIndices: number[] = [];
  const baseIndex = hullMesh.vertices.length / 10;

  // A thin, metre-scaled overlay lets paint span steel panels at any angle.
  function stripe(x1: number, z1: number, x2: number, z2: number, width: number, color: number): void {
    const halfWidth = width * .5 / Math.hypot(x2 - x1, z2 - z1);
    const dx = (z2 - z1) * halfWidth;
    const dz = (x1 - x2) * halfWidth;
    const start = baseIndex + paint.length / 10;
    for (const [x, z] of [
      [x1 - dx, z1 - dz], [x2 - dx, z2 - dz], [x2 + dx, z2 + dz], [x1 + dx, z1 + dz]
    ]) {
      paint.push(x, CARRIER_DECK_Y + .025, z, 0, 1, 0,
        (color >> 16) / 255, (color >> 8 & 255) / 255, (color & 255) / 255, 1);
    }
    paintIndices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  for (const x of [-12.8, 12.8]) stripe(x, -88, x, 109, .48, stripeWhite);
  for (let z = -76; z < 93; z += 12) stripe(0, z, 0, z + 6, .98, stripeWhite);
  for (const x of [-7.4, -4.4, 4.4, 7.4]) {
    stripe(x, -102, x, -91, 1.35, stripeWhite);
    stripe(x, 100, x, 110, 1.35, stripeWhite);
  }
  // Approach-side safety line and apron bays for the parked squadron.
  for (let z = -82; z < 100; z += 8) {
    const x = -14.8 - (z + 82) * .032;
    stripe(x, z, x - .16, z + 5, .46, hazardYellow);
  }
  for (const z of [34, 67]) {
    stripe(-31, z - 7.5, -18.5, z - 7.5, .38, stripeWhite);
    stripe(-31, z + 7.5, -18.5, z + 7.5, .38, stripeWhite);
    stripe(-31, z - 7.5, -31, z + 7.5, .38, stripeWhite);
  }
  // Split-stencil "07" on the bow and a broken inspection circle at bay 07.
  const glyphs = ['111101101101111','111001010010010'];
  for (const [digit, bitmap] of glyphs.entries()) {
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 3; col++) {
        if (bitmap[row*3+col] !== '1') continue;
        const x = 4.5 + digit * 3.65 + col, z = -82.8 + row * 1.34;
        stripe(x, z, x, z+1.20, .93, 0xdadfd9);
      }
    }
  }
  for (let i = 0; i < 32; i++) {
    if (i % 8 >= 5) continue;
    const a = i*Math.PI/16, b = (i+1)*Math.PI/16;
    stripe(Math.cos(a)*6.8, -74+Math.sin(a)*6.8, Math.cos(b)*6.8, -74+Math.sin(b)*6.8, .24, 0xe5b763);
  }
  for (const x of [-12,12]) {
    for (const z of [-87,-63]) {
      stripe(x,z,x,z+1.2,.95,hazardBlack);
      stripe(x,z+.16,x,z+.96,.38,0xffd386);
    }
  }
  const vertices = new Float32Array(hullMesh.vertices.length + paint.length);
  vertices.set(hullMesh.vertices);
  vertices.set(paint, hullMesh.vertices.length);
  const Index = vertices.length / 10 > 65535 ? Uint32Array : Uint16Array;
  const indices = new Index(hullMesh.indices.length + paintIndices.length);
  indices.set(hullMesh.indices);
  indices.set(paintIndices, hullMesh.indices.length);
  return { vertices, indices, boundingRadius: hullMesh.boundingRadius };
}

/** Builds multi-span red suspension bridge connecting southern harbor headlands (z = +1350). */
export function buildSuspensionBridgeGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  const redSteel = 0xa83228;
  const redHighlight = 0xd14738;
  const pierConcrete = 0x4b5563;
  const roadDeck = 0x262d36;
  const lamp = 0xffc857;

  // Span x in [-105 .. +105] at voxelSize = 8 -> 1680m total span!
  // Road deck at y = 6 -> 48m clearance above ocean!
  g.fillBox(-105, 6, -2, 105, 6, 2, roadDeck);
  g.fillBox(-105, 5, -2, 105, 5, 2, redSteel);

  // Truss sides & deck street lights
  for (let x = -104; x <= 104; x += 2) {
    g.set(x, 7, -2, redHighlight);
    g.set(x, 7, 2, redHighlight);
    if (x % 12 === 0) {
      g.set(x, 8, -2, lamp, true);
      g.set(x, 8, 2, lamp, true);
    }
  }

  // Twin main suspension towers at x = -46 and x = +46
  for (const tx of [-46, 46]) {
    // Underwater + water piers
    g.fillBox(tx - 2, -2, -4, tx + 2, 5, 4, pierConcrete);
    // Steel towers rising to y = 26 (208m tall!)
    g.fillBox(tx - 1, 6, -3, tx + 1, 26, -2, redSteel);
    g.fillBox(tx - 1, 6, 2, tx + 1, 26, 3, redSteel);
    // Cross-bracing portals
    g.fillBox(tx, 14, -2, tx, 15, 2, redHighlight);
    g.fillBox(tx, 23, -2, tx, 24, 2, redHighlight);
    g.set(tx, 27, -2, lamp, true);
    g.set(tx, 27, 2, lamp, true);
  }

  // Catenary main cables & vertical suspender cables
  for (let x = -102; x <= 102; x++) {
    let cableY = 8;
    if (Math.abs(x) <= 46) {
      const t = x / 46;
      cableY = Math.round(9 + 17 * t * t);
    } else {
      const t = (Math.abs(x) - 46) / 56;
      cableY = Math.round(26 - 18 * t);
    }
    g.set(x, cableY, -2, redHighlight);
    g.set(x, cableY, 2, redHighlight);
    if (x % 4 === 0 && cableY > 7) {
      for (let sy = 7; sy < cableY; sy++) {
        g.set(x, sy, -2, redSteel);
        g.set(x, sy, 2, redSteel);
      }
    }
  }

  return g.buildMesh(8.0, [0, 0, 0]);
}

export function buildPortQuayGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  const concrete = 0x586270;
  const edge = 0x9aa4b2;
  const lamp = 0xffb703;
  // Concrete quay wall along western harbor waterfront
  g.fillBox(-14, -1, -48, 14, 2, 48, concrete);
  g.fillBox(13, 2, -48, 14, 2, 48, edge);
  for (let z = -44; z <= 44; z += 8) {
    g.set(13, 3, z, lamp, true);
  }
  return g.buildMesh(6.0, [0, 0, 0]);
}

export function buildCraneGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  const yellow = 0xeab308;
  const dark = 0x374151;
  // Gantry legs + boom overhanging harbor water
  g.fillBox(-2, 0, -3, -2, 12, -3, yellow);
  g.fillBox(-2, 0, 3, -2, 12, 3, yellow);
  g.fillBox(2, 0, -3, 2, 12, -3, yellow);
  g.fillBox(2, 0, 3, 2, 12, 3, yellow);
  g.fillBox(-2, 12, -3, 2, 13, 3, yellow);
  g.fillBox(-4, 14, -1, 14, 14, 1, yellow); // Long horizontal jib boom
  g.fillBox(0, 15, 0, 0, 19, 0, dark);
  g.set(14, 15, 0, 0xff493b, true);
  return g.buildMesh(3.4, [0, 0, 0]);
}

export function buildCargoContainerGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(-1, 0, -3, 1, 1, 3, 0xffffff);
  return g.buildMesh(3.2, [0, 0, 0]);
}

export function buildBuoyGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(-1, 0, -1, 1, 0, 1, 0xc92a2a);
  g.fillBox(0, 1, 0, 0, 2, 0, 0xe03131);
  g.set(0, 3, 0, 0xffd43b, true);
  return g.buildMesh(1.4, [0, 0, 0]);
}

export function buildTreeGeometry(): MeshGeometryData {
  type Point = [number, number, number];
  const vertices: number[] = [];
  const indices: number[] = [];
  function face(a: Point, b: Point, c: Point, color: number): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    for (const p of [a, b, c]) {
      indices.push(vertices.length / 10);
      vertices.push(...p, nx / len, ny / len, nz / len,
        (color >> 16) / 255, (color >> 8 & 255) / 255, (color & 255) / 255, 1);
    }
  }
  const trunkRing = (side: number, height: number): Point => {
    const angle = side * Math.PI * .4;
    const radius = 1.15 - height * .035;
    return [height * height * .009 + Math.cos(angle) * radius, height, Math.sin(angle) * radius];
  };
  for (let i = 0; i < 5; i++) {
    for (const h of [0, 6]) {
      const a = trunkRing(i, h), b = trunkRing(i + 1, h);
      const c = trunkRing(i, h + 6), d = trunkRing(i + 1, h + 6);
      face(a, c, b, 0x99764e);
      face(c, d, b, 0x95704e);
    }
  }
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4 + Math.sin(i * 7) * .12;
    const length = 7.4 + 1.5 * Math.sin(i * 11);
    const leaf = (forward: number, side: number, y: number): Point =>
      [1.3 + Math.cos(angle) * forward - Math.sin(angle) * side, y,
        Math.sin(angle) * forward + Math.cos(angle) * side];
    const root = leaf(0, 0, 12), ridge = leaf(length * .46, 0, 14.8);
    const left = leaf(length * .54, -1.45, 13.3), right = leaf(length * .54, 1.45, 13.3);
    const tip = leaf(length, 0, 9.0 + (i % 3));
    for (const [a, b, c, color] of [
      [root, ridge, left, 0x528b44], [ridge, tip, left, 0x529340],
      [root, right, ridge, 0x387b41], [ridge, right, tip, 0x46873d]
    ] as const) {
      face(a, b, c, color);
      face(c, b, a, 0x285b3e);
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices), boundingRadius: 18 };
}

export function buildLighthouseGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(-2, 0, -2, 2, 2, 2, 0x4b5563);
  for (let y = 3; y <= 13; y++) {
    const col = y >= 6 && y <= 8 || y >= 11 ? 0xd95c39 : 0xf2dfbb;
    g.fillBox(-1, y, -1, 1, y, 1, col);
  }
  g.fillBox(-2, 14, -2, 2, 14, 2, 0x334854);
  g.fillBox(-1, 15, -1, 1, 16, 1, 0xffda79, true);
  for (const x of [-1,1]) for (const z of [-1,1]) g.fillBox(x,15,z,x,16,z,0x384754);
  g.fillBox(-2,17,-2,2,17,2,0xba5233);
  g.fillBox(-1,18,-1,1,18,1,0xb95132);
  g.set(0,19,0,0x273a47);
  // A keeper's house at the foot of the light gives low passes a scale reference.
  g.fillBox(-5,0,2,-2,2,5,0xe3d4ad);
  g.fillBox(-6,3,2,-1,3,5,0x9d5038);
  g.fillBox(-5,4,3,-2,4,4,0xbd6e4c);
  g.set(-4,1,2,0x548b9d);
  g.set(-2,1,3,0x614a3c);
  return g.buildMesh(3.2, [0, 0, 0]);
}

export function buildCargoShipGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(-3, 0, -14, 3, 2, 14, 0x2b3545);
  g.fillBox(-3, 0, -14, 3, 0, 14, 0x9b2c2c);
  g.fillBox(-2, 3, 8, 2, 7, 12, 0xe2e8f0);
  g.set(0, 8, 10, 0xff9a1f, true);
  g.fillBox(-2, 3, -10, 0, 4, -4, 0xc93b2b);
  g.fillBox(1, 3, -10, 2, 4, -4, 0x2b6cb0);
  g.fillBox(-2, 3, -2, 2, 4, 4, 0xd69e2e);
  return g.buildMesh(3.8, [0, 0, 0]);
}

export function buildSmokestackGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(-2, 0, -2, 2, 3, 2, 0x3b4454);
  for (let y = 4; y <= 18; y++) {
    const col = y >= 15 && y <= 16 ? 0xe63946 : 0x8b95a5;
    g.fillBox(-1, y, -1, 1, y, 1, col);
  }
  g.set(0, 19, 0, 0xff6b1a, true);
  return g.buildMesh(3.5, [0, 0, 0]);
}

/**
 * Original Raid Boss: AEGIS CITADEL — Type IX Twin-Hull Armored Sea Fortress.
 * Distinct silhouette with central reactor citadel and 4 turret mounts.
 */
export function buildRaidBossGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  const armor = 0x2e3540;
  const armorTrim = 0x525e70;
  const crimson = 0xc92a2a;
  const coreGlow = 0x38d9ff;
  const furnace = 0xff7a1f;

  // Twin armored catamaran hulls
  g.fillBoxSym(6, 0, -24, 11, 4, 24, armor);
  g.fillBoxSym(6, 0, -24, 11, 0, 24, crimson);
  // Central citadel bridge deck
  g.fillBox(-6, 3, -16, 6, 7, 16, armorTrim);
  g.fillBox(-4, 8, -10, 4, 13, 10, armor);
  // Command reactor spire + glowing core
  g.fillBox(-2, 14, -4, 2, 19, 4, armorTrim);
  g.fillBox(-1, 15, -5, 1, 17, 5, coreGlow, true);
  g.fillBox(-3, 15, -1, 3, 17, 1, coreGlow, true);
  // Stern thruster bays
  g.fillBoxSym(7, 2, 25, 10, 3, 25, furnace, true);
  // Fore armor ram
  g.fillBox(-3, 2, -26, 3, 4, -17, armor);
  g.set(0, 4, -27, crimson);

  return g.buildMesh(4.5, [0, 0, 0]);
}

export function buildRaidTurretGeometry(): MeshGeometryData {
  const g = new VoxelGrid();
  g.fillBox(-2, 0, -2, 2, 1, 2, 0x454f5e);
  g.fillBox(-1, 2, -1, 1, 3, 1, 0xc92a2a);
  g.fillBox(0, 2, -5, 0, 2, -1, 0xd8e2ec);
  g.set(0, 2, -6, 0xff9a1f, true);
  return g.buildMesh(3.2, [0, 0, 0]);
}

/**
 * Generates static harbor structures, colliders, and instanced props consistently.
 */
export function buildWorldLayout(): {
  structures: StaticStructureInstance[];
  colliders: ColliderBox[];
  props: InstancedPropPlacement[];
} {
  const structures: StaticStructureInstance[] = [];
  const colliders: ColliderBox[] = [];
  const props: InstancedPropPlacement[] = [];

  // 1. Aircraft Carrier CVN-07 HAWKLINE
  structures.push({
    id: 'carrier-main',
    meshKey: 'carrier',
    x: CARRIER_ORIGIN.x,
    y: CARRIER_ORIGIN.y,
    z: CARRIER_ORIGIN.z,
    yaw: CARRIER_ORIGIN.yaw,
    boundingRadius: 150
  });
  // Carrier island tower collider (right side of deck)
  colliders.push({
    id: 'carrier-island',
    minX: 16,
    minY: CARRIER_DECK_Y,
    minZ: CARRIER_ORIGIN.z - 22,
    maxX: 34,
    maxY: 56,
    maxZ: CARRIER_ORIGIN.z + 32
  });

  // 2. Red Harbor Suspension Bridge at z = 1350 spanning [-840..840]
  const bridgeZ = 1350;
  structures.push({
    id: 'harbor-bridge',
    meshKey: 'bridge',
    x: 0,
    y: 0,
    z: bridgeZ,
    yaw: 0,
    boundingRadius: 920
  });
  // Bridge road deck (players can fly UNDER y < 40 or OVER y > 56!)
  colliders.push({
    id: 'bridge-deck',
    minX: -840,
    minY: 40,
    minZ: bridgeZ - 16,
    maxX: 840,
    maxY: 56,
    maxZ: bridgeZ + 16
  });
  // Twin bridge towers (-368 and +368)
  for (const tx of [-368, 368]) {
    colliders.push({
      id: `bridge-tower-${tx}`,
      minX: tx - 16,
      minY: 0,
      minZ: bridgeZ - 26,
      maxX: tx + 16,
      maxY: 215,
      maxZ: bridgeZ + 26
    });
  }

  // 3. Western Shipping Port Quay & Cranes
  const portX = -880;
  structures.push({
    id: 'port-quay',
    meshKey: 'portQuay',
    x: portX,
    y: 0,
    z: 0,
    yaw: 0,
    boundingRadius: 340
  });
  colliders.push({
    id: 'port-quay-box',
    minX: portX - 84,
    minY: 0,
    minZ: -290,
    maxX: portX + 84,
    maxY: 14,
    maxZ: 290
  });

  for (const cz of [-200, -50, 100, 230]) {
    structures.push({
      id: `crane-${cz}`,
      meshKey: 'crane',
      x: portX + 44,
      y: 12,
      z: cz,
      yaw: 0,
      boundingRadius: 55
    });
    colliders.push({
      id: `crane-box-${cz}`,
      minX: portX + 34,
      minY: 12,
      minZ: cz - 12,
      maxX: portX + 54,
      maxY: 64,
      maxZ: cz + 12
    });
  }

  // Smokestacks behind industrial port
  for (const sz of [-240, -180, 210]) {
    const sx = portX - 105;
    structures.push({
      id: `stack-${sz}`,
      meshKey: 'smokestack',
      x: sx,
      y: Math.max(8, getTerrainHeight(sx, sz)),
      z: sz,
      yaw: 0,
      boundingRadius: 65
    });
  }

  // Harbor lighthouse on eastern headland overlooking the channel
  const lhX = 760;
  const lhZ = 1040;
  const lhY = Math.max(8, getTerrainHeight(lhX, lhZ));
  structures.push({
    id: 'east-lighthouse',
    meshKey: 'lighthouse',
    x: lhX,
    y: lhY,
    z: lhZ,
    yaw: 0,
    boundingRadius: 60
  });
  const lanternY = getTerrainHeight(LANTERN_CAY.x, LANTERN_CAY.z);
  structures.push({id:'lantern-cay-beacon', meshKey:'lighthouse', ...LANTERN_CAY, y:lanternY, yaw:-.3, boundingRadius:62});
  colliders.push({
    id: 'lantern-cay-beacon', minX: LANTERN_CAY.x - 6, maxX: LANTERN_CAY.x + 6,
    minY: lanternY, maxY: lanternY + 62.4, minZ: LANTERN_CAY.z - 6, maxZ: LANTERN_CAY.z + 6
  });
  colliders.push({
    id: 'lantern-keeper-house', minX: LANTERN_CAY.x - 21, maxX: LANTERN_CAY.x - 7,
    minY: lanternY, maxY: lanternY + 14.4, minZ: LANTERN_CAY.z + 2, maxZ: LANTERN_CAY.z + 16
  });

  // Anchored cargo ships in harbor & sea lane
  for (const [id, x, z, yaw] of [
    ['cargo-1', -490, 480, 0.25],
    ['cargo-2', 420, -680, -0.4],
    ['cargo-3', -274, -1100, 0.1]
  ] as const) {
    structures.push({
      id,
      meshKey: 'cargoShip',
      x,
      y: 0,
      z,
      yaw,
      boundingRadius: 70
    });
    colliders.push({
      id: `${id}-box`,
      minX: x - 16,
      minY: 0,
      minZ: z - 52,
      maxX: x + 16,
      maxY: 28,
      maxZ: z + 52
    });
  }

  // Shipping containers stacked neatly on the port quay
  const containerColors: Array<[number, number, number, number]> = [
    [0.85, 0.24, 0.18, 1],
    [0.16, 0.45, 0.78, 1],
    [0.92, 0.62, 0.14, 1],
    [0.21, 0.61, 0.36, 1],
    [0.88, 0.89, 0.91, 1]
  ];
  let cIdx = 0;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 3; col++) {
      const stacks = ((row + col) % 2) + 1;
      for (let h = 0; h < stacks; h++) {
        props.push({
          kind: 'container',
          x: portX - 45 + col * 24,
          y: 12 + h * 6.4,
          z: -230 + row * 62,
          yaw: 0,
          sx: 1,
          sy: 1,
          sz: 1,
          tint: containerColors[cIdx++ % containerColors.length]
        });
      }
    }
  }

  // Channel marker buoys along shipping lane
  for (let z = -1400; z <= 1150; z += 360) {
    props.push({ kind: 'buoy', x: -240, y: 0, z, yaw: 0, sx: 1, sy: 1, sz: 1, tint: [0, 0, 0, 0] });
    props.push({ kind: 'buoy', x: 240, y: 0, z, yaw: 0, sx: 1, sy: 1, sz: 1, tint: [0, 0, 0, 0] });
  }

  return { structures, colliders, props };
}

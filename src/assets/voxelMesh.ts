import type { MeshGeometryData } from '../renderer';

export interface VoxelCell {
  r: number;
  g: number;
  b: number;
  emissive: boolean;
}

/**
 * Sparse 3D integer voxel grid that compiles into an optimized triangle mesh
 * with hidden-face culling and per-vertex voxel corner Ambient Occlusion (AO).
 */
export class VoxelGrid {
  private readonly cells = new Map<string, VoxelCell>();
  private readonly raw = new Map<string, { x: number; y: number; z: number; cell: VoxelCell }>();

  private key(x: number, y: number, z: number): string {
    return `${x}|${y}|${z}`;
  }

  set(x: number, y: number, z: number, hexColor: number, emissive = false): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const iz = Math.round(z);
    const r = ((hexColor >> 16) & 255) / 255;
    const g = ((hexColor >> 8) & 255) / 255;
    const b = (hexColor & 255) / 255;
    const k = this.key(ix, iy, iz);
    const cell = { r, g, b, emissive };
    this.cells.set(k, cell);
    this.raw.set(k, { x: ix, y: iy, z: iz, cell });
  }

  /** Sets voxel symmetrically across X=0 (both +x and -x). */
  setSym(x: number, y: number, z: number, hexColor: number, emissive = false): void {
    this.set(x, y, z, hexColor, emissive);
    if (x !== 0) this.set(-x, y, z, hexColor, emissive);
  }

  clear(x: number, y: number, z: number): void {
    const k = this.key(Math.round(x), Math.round(y), Math.round(z));
    this.cells.delete(k);
    this.raw.delete(k);
  }

  fillBox(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    hexColor: number,
    emissive = false
  ): void {
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const minZ = Math.min(z0, z1);
    const maxZ = Math.max(z0, z1);
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          this.set(x, y, z, hexColor, emissive);
        }
      }
    }
  }

  fillBoxSym(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    hexColor: number,
    emissive = false
  ): void {
    this.fillBox(x0, y0, z0, x1, y1, z1, hexColor, emissive);
    this.fillBox(-x1, y0, z0, -x0, y1, z1, hexColor, emissive);
  }

  private has(x: number, y: number, z: number): boolean {
    return this.cells.has(this.key(x, y, z));
  }

  /**
   * Builds indexed WebGL geometry scaled by `voxelSize` and centered around `originOffset`.
   */
  buildMesh(
    voxelSize: number,
    originOffset: [number, number, number] = [0, 0, 0]
  ): MeshGeometryData {
    const verts: number[] = [];
    const inds: number[] = [];
    let maxRadiusSq = 0;

    // 6 cardinal faces with CCW outward winding and tangent basis (u, v) for corner AO
    const faces: Array<{
      n: [number, number, number];
      u: [number, number, number];
      v: [number, number, number];
      corners: Array<[number, number, number, number, number]>; // dx, dy, dz, su, sv
    }> = [
      // +X
      {
        n: [1, 0, 0],
        u: [0, 0, -1],
        v: [0, 1, 0],
        corners: [
          [1, 0, 1, -1, -1],
          [1, 1, 1, -1, 1],
          [1, 1, 0, 1, 1],
          [1, 0, 0, 1, -1]
        ]
      },
      // -X
      {
        n: [-1, 0, 0],
        u: [0, 0, 1],
        v: [0, 1, 0],
        corners: [
          [0, 0, 0, -1, -1],
          [0, 1, 0, -1, 1],
          [0, 1, 1, 1, 1],
          [0, 0, 1, 1, -1]
        ]
      },
      // +Y
      {
        n: [0, 1, 0],
        u: [1, 0, 0],
        v: [0, 0, 1],
        corners: [
          [0, 1, 0, -1, -1],
          [1, 1, 0, 1, -1],
          [1, 1, 1, 1, 1],
          [0, 1, 1, -1, 1]
        ]
      },
      // -Y
      {
        n: [0, -1, 0],
        u: [1, 0, 0],
        v: [0, 0, -1],
        corners: [
          [0, 0, 1, -1, -1],
          [1, 0, 1, 1, -1],
          [1, 0, 0, 1, 1],
          [0, 0, 0, -1, 1]
        ]
      },
      // +Z
      {
        n: [0, 0, 1],
        u: [1, 0, 0],
        v: [0, 1, 0],
        corners: [
          [0, 0, 1, -1, -1],
          [0, 1, 1, -1, 1],
          [1, 1, 1, 1, 1],
          [1, 0, 1, 1, -1]
        ]
      },
      // -Z
      {
        n: [0, 0, -1],
        u: [-1, 0, 0],
        v: [0, 1, 0],
        corners: [
          [1, 0, 0, -1, -1],
          [1, 1, 0, -1, 1],
          [0, 1, 0, 1, 1],
          [0, 0, 0, 1, -1]
        ]
      }
    ];

    const [ox, oy, oz] = originOffset;

    for (const { x, y, z, cell } of this.raw.values()) {
      for (const face of faces) {
        const [nx, ny, nz] = face.n;
        if (this.has(x + nx, y + ny, z + nz)) continue;

        const baseVert = verts.length / 10;
        const aoValues: number[] = [];

        for (const [dx, dy, dz, su, sv] of face.corners) {
          const px = (x + dx - 0.5 + ox) * voxelSize;
          const py = (y + dy - 0.5 + oy) * voxelSize;
          const pz = (z + dz - 0.5 + oz) * voxelSize;

          const rSq = px * px + py * py + pz * pz;
          if (rSq > maxRadiusSq) maxRadiusSq = rSq;

          let ao = 1.0;
          if (cell.emissive) {
            ao = 2.0; // Emissive flag > 1.25 in fragment shader
          } else {
            const side1 = this.has(
              x + nx + face.u[0] * su,
              y + ny + face.u[1] * su,
              z + nz + face.u[2] * su
            )
              ? 1
              : 0;
            const side2 = this.has(
              x + nx + face.v[0] * sv,
              y + ny + face.v[1] * sv,
              z + nz + face.v[2] * sv
            )
              ? 1
              : 0;
            const corner = this.has(
              x + nx + face.u[0] * su + face.v[0] * sv,
              y + ny + face.u[1] * su + face.v[1] * sv,
              z + nz + face.u[2] * su + face.v[2] * sv
            )
              ? 1
              : 0;
            const occ = side1 && side2 ? 3 : side1 + side2 + corner;
            ao = 1.0 - occ * 0.17;
          }
          aoValues.push(ao);
          verts.push(px, py, pz, nx, ny, nz, cell.r, cell.g, cell.b, ao);
        }

        // Flip diagonal to avoid AO interpolation anisotropy artifacts
        if (aoValues[0] + aoValues[2] > aoValues[1] + aoValues[3]) {
          inds.push(baseVert, baseVert + 2, baseVert + 1, baseVert, baseVert + 3, baseVert + 2);
        } else {
          inds.push(baseVert + 1, baseVert + 3, baseVert + 2, baseVert + 1, baseVert, baseVert + 3);
        }
      }
    }

    const vertCount = verts.length / 10;
    const indices = vertCount > 65535 ? new Uint32Array(inds) : new Uint16Array(inds);

    return {
      vertices: new Float32Array(verts),
      indices,
      boundingRadius: Math.sqrt(maxRadiusSq) + voxelSize
    };
  }
}

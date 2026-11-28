import type { AircraftId } from './aircraftConfig';

/** Local coordinates, with the nose along -Z. Shared by the mesh and its effects. */
export const AIRFRAME_MOUNTS = {
  falcon: { tipX: 4.52, tipZ: 2.22, nozzleX: [-0.64, 0.64], nozzleZ: 3.82, nozzleRadius: 0.49 },
  viper: { tipX: 4.12, tipZ: -1.37, nozzleX: [0], nozzleZ: 4.25, nozzleRadius: 0.64 },
  bulwark: { tipX: 5.16, tipZ: 1.52, nozzleX: [-1.32, 1.32], nozzleZ: 3.94, nozzleRadius: 0.57 }
} satisfies Record<AircraftId, {tipX: number; tipZ: number; nozzleX: number[]; nozzleZ: number; nozzleRadius: number}>;

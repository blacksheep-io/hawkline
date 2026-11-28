import { VoxelGrid } from '../assets/voxelMesh';

/** A flight-deck signaler in a flotation vest and a cranial helmet with ear defenders. */
export function buildDeckCrew(signaler: boolean) {
  const grid = new VoxelGrid();
  const vest = signaler ? 0xf6ad30 : 0x6ab757;
  const helmet = signaler ? 0xffce55 : 0xdae9d5;
  const navy = 0x293a50;
  for (const side of [-1, 1]) {
    grid.fillBox(side * 2, 0, -1, side * 2 + 1, 0, 1, 0x172539);
    grid.fillBox(side * 2, 1, 0, side * 2 + 1, 3, 1, navy);
    const x = side < 0 ? -3 : 3;
    grid.fillBox(x, 5, 0, x, 6, 1, navy);
    if (signaler) {
      grid.set(x + side, 7, 0, 0xffe4aa);
      grid.fillBox(x + side, 8, 0, x + side, 10, 0, 0xff8531, true);
    } else {
      grid.set(x, 4, 0, 0xc4895b);
    }
  }
  grid.fillBox(-2, 4, 0, 2, 7, 1, vest);
  grid.fillBox(-2, 5, 0, 2, 5, 1, 0xf2eed1);
  grid.fillBox(-1, 8, 0, 1, 9, 1, 0xac704c);
  grid.fillBox(-1, 9, 0, 1, 10, 1, helmet);
  grid.fillBox(-1, 9, -1, 1, 9, -1, 0x223f51);
  grid.setSym(2, 9, 0, 0x394455);
  return grid.buildMesh(0.185, [0, 0.5, 0]);
}

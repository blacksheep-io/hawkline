import { CARRIER_ORIGIN } from '../environment/worldStructures';
import { BREAKWATER_CONTACTS } from '../modes/breakwater';
import { getTerrainHeight } from '../terrain/worldTerrain';

/** Print the launch corridor from the terrain sampled by the flight simulation. */
export function createSortieChart(): HTMLCanvasElement {
  const chart = document.createElement('canvas');
  chart.width = 132;
  chart.height = 112;
  chart.setAttribute('aria-label', 'Northbound route from the carrier via Lantern Cay to Split Crown');
  chart.setAttribute('role', 'img');
  const ctx = chart.getContext('2d')!;
  const originX = -2046, originZ = -3300, metersPerPixel = 31;
  for (let y = 0; y < chart.height; y++) {
    for (let x = 0; x < chart.width; x++) {
      const h = getTerrainHeight(originX + x * metersPerPixel, originZ + y * metersPerPixel);
      ctx.fillStyle = h > 135 ? '#568578' : h > 25 ? '#375e59' : h > 1 ? '#78968a' :
        x % 16 === 0 || y % 16 === 0 ? '#284459' : '#162d42';
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const points = [CARRIER_ORIGIN, ...BREAKWATER_CONTACTS].map(p => ({
    x: Math.round((p.x - originX) / metersPerPixel), y: Math.round((p.z - originZ) / metersPerPixel)
  }));
  ctx.strokeStyle = '#ffe7b9';
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  for (const [index, p] of points.entries()) {
    if (index === 0) ctx.moveTo(p.x + .5, p.y + .5);
    else ctx.lineTo(p.x + .5, p.y + .5);
  }
  ctx.stroke();
  ctx.font = 'bold 8px monospace';
  ctx.textBaseline = 'middle';
  points.forEach((p, i) => {
    ctx.fillStyle = '#12243b';
    ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
    ctx.strokeStyle = i ? '#ff9d51' : '#8adee3';
    ctx.setLineDash([]);
    ctx.strokeRect(p.x - 3.5, p.y - 3.5, 7, 7);
    ctx.fillStyle = '#fff1d4';
    ctx.fillText(i === 0 ? 'CV' : '0' + i, p.x + 7, p.y);
  });
  ctx.fillText('N', 4, 7);
  return chart;
}

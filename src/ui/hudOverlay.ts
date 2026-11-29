import type { CameraMode } from '../camera/cameraController';
import type { CombatSystem, RaidBossState } from '../combat/combatSystem';
import { TARGETING, TARGETING_CONE_HALF_RAD } from '../combat/targetingConfig';
import { CARRIER_ORIGIN } from '../environment/worldStructures';
import type { InputActions } from '../input/inputManager';
import { clamp, forwardFromYawPitch, projectWorldToScreen, radToDeg } from '../math';
import type { AircraftEntity } from '../physics/flightPhysics';
import { getTerrainHeight } from '../terrain/worldTerrain';

export interface HudOverlayContext {
  player: AircraftEntity;
  aircraft: readonly AircraftEntity[];
  raidBoss: RaidBossState | null;
  combat: CombatSystem;
  viewProj: Float32Array;
  cameraMode: CameraMode;
  input: InputActions;
  modeId: string;
}

interface ScreenTarget {
  id: string;
  x: number;
  y: number;
}

interface TrackMarker extends ScreenTarget {
  distance: number;
  health: number;
  progress: number;
  priority: boolean;
  acquiring: boolean;
  retained: boolean;
}

/**
 * Renders razor-sharp native-resolution 2D tactical overlays over the WebGL canvas:
 * - Coastline radar minimap
 * - 3D target lock-on brackets & Raid boss markers
 * - Off-screen threat edge arrows
 * - Converging timed missile evasion rings
 * - Cockpit cyan holographic pitch ladder, tapes, and heading indicator
 * - Touch drag reticle
 */
export class HudOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly radarBgCanvas: HTMLCanvasElement;
  private readonly visibleTargets: ScreenTarget[] = [];
  private readonly trackMarkers: TrackMarker[] = [];
  private readonly trackLabels: ScreenTarget[] = [];

  get targetMarkers(): readonly ScreenTarget[] {
    return this.visibleTargets;
  }

  pickTargetAt(x: number, y: number): string | null {
    let best: string | null = null;
    let distance = 24 * 24;
    for (const marker of this.visibleTargets) {
      const delta = (marker.x - x) ** 2 + (marker.y - y) ** 2;
      if (delta < distance) {
        distance = delta;
        best = marker.id;
      }
    }
    if (distance <= 8 * 8) return best;
    for (const label of this.trackLabels) {
      if (Math.abs(label.x - x) <= 33 && y >= label.y && y <= label.y + 24) return label.id;
    }
    return best;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D HUD canvas context unavailable');
    this.ctx = ctx;

    // Pre-bake coastline terrain silhouette for radar background
    this.radarBgCanvas = document.createElement('canvas');
    this.radarBgCanvas.width = 96;
    this.radarBgCanvas.height = 96;
    this.bakeRadarTerrain();
  }

  private bakeRadarTerrain(): void {
    const rctx = this.radarBgCanvas.getContext('2d');
    if (!rctx) return;
    const sz = 96;
    const img = rctx.createImageData(sz, sz);
    for (let y = 0; y < sz; y++) {
      const wz = ((y / (sz - 1)) - 0.5) * 6800;
      for (let x = 0; x < sz; x++) {
        const wx = ((x / (sz - 1)) - 0.5) * 6800;
        const h = getTerrainHeight(wx, wz);
        const idx = (y * sz + x) * 4;
        if (h > 2) {
          img.data[idx] = 28;
          img.data[idx + 1] = 74;
          img.data[idx + 2] = 56;
          img.data[idx + 3] = 255;
        } else {
          img.data[idx] = 8;
          img.data[idx + 1] = 24;
          img.data[idx + 2] = 42;
          img.data[idx + 3] = 255;
        }
      }
    }
    rctx.putImageData(img, 0, 0);
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.visibleTargets.length = 0;
    this.trackLabels.length = 0;
  }

  draw(hud: HudOverlayContext): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.scale(dpr, dpr);

    const vw = this.canvas.clientWidth || window.innerWidth;
    const vh = this.canvas.clientHeight || window.innerHeight;
    const { player, aircraft, raidBoss, viewProj, cameraMode, input } = hud;
    this.visibleTargets.length = 0;
    this.trackLabels.length = 0;

    // 1. Cockpit Holographic Frame & Flight Instruments
    if (cameraMode === 'cockpit' && (player.phase === 'airborne' || player.phase === 'stalled')) {
      this.drawCockpitHologram(ctx, vw, vh, player);
    }

    // 2. 3D Target Brackets & Lock-On Indicator
    if (player.phase === 'airborne' || player.phase === 'stalled') {
      if (cameraMode === 'behind' && hud.modeId !== 'freeflight') {
        const sight = forwardFromYawPitch(player.yaw, player.pitch);
        sight.x = player.x + sight.x * 500;
        sight.y = player.y + sight.y * 500;
        sight.z = player.z + sight.z * 500;
        const mark = projectWorldToScreen(sight, viewProj, vw, vh);
        if (mark.visible) {
          const x = Math.round(mark.x), y = Math.round(mark.y);
          ctx.fillStyle = '#1c3646';
          ctx.fillRect(x - 9, y - 1, 6, 3);
          ctx.fillRect(x + 4, y - 1, 6, 3);
          ctx.fillRect(x - 1, y + 4, 3, 5);
          ctx.fillStyle = '#fff0cc';
          ctx.fillRect(x - 8, y, 4, 1);
          ctx.fillRect(x + 5, y, 4, 1);
          ctx.fillRect(x, y + 5, 1, 3);
        }
      }
      this.drawTargetMarkers(ctx, vw, vh, player, aircraft, raidBoss, viewProj);
      this.drawOffscreenIndicators(ctx, vw, vh, player, aircraft, raidBoss, viewProj);
      this.drawEvasionRings(ctx, vw, vh, player, viewProj);
    }

    // 3. Touch Virtual Joystick Visual Feedback
    if (input.touchActive) {
      ctx.fillStyle = 'rgba(19, 33, 57, 0.5)';
      ctx.strokeStyle = 'rgba(245, 241, 214, 0.72)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(input.touchOriginX, input.touchOriginY, 36, 0, 2 * Math.PI);
      ctx.fill();
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      const knobX = Math.round(input.touchOriginX + input.touchVecX * 32);
      const knobY = Math.round(input.touchOriginY - input.touchVecY * 32);
      ctx.fillStyle = '#202d44';
      ctx.fillRect(knobX - 8, knobY - 8, 16, 16);
      ctx.fillStyle = '#ffb46a';
      ctx.fillRect(knobX - 5, knobY - 5, 10, 10);
    }

    // 4. Upper-Left Tactical Radar
    this.drawRadar(ctx, player, aircraft, raidBoss);

    ctx.restore();
  }

  private drawCockpitHologram(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    player: AircraftEntity
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.48;
    const hudCol = '#4ef2ff';

    // Dark cockpit canopy struts frame
    ctx.strokeStyle = '#111924';
    ctx.lineWidth = Math.max(8, w * 0.012);
    ctx.beginPath();
    ctx.moveTo(w * 0.14, h);
    ctx.lineTo(w * 0.25, h * 0.14);
    ctx.lineTo(w * 0.75, h * 0.14);
    ctx.lineTo(w * 0.86, h);
    ctx.stroke();

    // Lower dashboard sill
    ctx.fillStyle = '#0c1520';
    ctx.fillRect(0, h * 0.8, w, h * 0.2);
    ctx.strokeStyle = '#2c465c';
    ctx.lineWidth = 3;
    ctx.strokeRect(-2, h * 0.8, w + 4, 4);

    // Center gun bore crosshair
    ctx.strokeStyle = hudCol;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx - 4, cy);
    ctx.moveTo(cx + 4, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx, cy - 4);
    ctx.moveTo(cx, cy + 4);
    ctx.lineTo(cx, cy + 12);
    ctx.stroke();

    // Rotating Pitch Ladder inside clip region
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - 130, cy - 115, 260, 230);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-player.roll);
    const pitchPx = radToDeg(player.pitch) * 3.8;
    ctx.font = 'bold 11px "Courier New", monospace';
    ctx.fillStyle = hudCol;
    ctx.strokeStyle = hudCol;
    ctx.lineWidth = 1.5;

    for (let deg = -40; deg <= 40; deg += 10) {
      const y = -deg * 3.8 + pitchPx;
      const half = deg === 0 ? 74 : 42;
      ctx.beginPath();
      if (deg < 0) ctx.setLineDash([4, 4]);
      else ctx.setLineDash([]);
      ctx.moveTo(-half, y);
      ctx.lineTo(-16, y);
      ctx.moveTo(16, y);
      ctx.lineTo(half, y);
      ctx.stroke();
      if (deg !== 0) {
        ctx.fillText(String(deg), half + 5, y + 4);
      }
    }
    ctx.setLineDash([]);
    ctx.restore();

    // Left vertical Speed Tape + Right vertical Altitude Tape
    ctx.font = 'bold 12px "Courier New", monospace';
    ctx.fillStyle = hudCol;
    ctx.strokeStyle = hudCol;
    ctx.lineWidth = 1.5;

    const tapeTop = cy - 90;
    const tapeBot = cy + 90;
    const spdKts = Math.round(player.speed * 1.65);
    const altFt = Math.max(0, Math.round(player.y * 3.28));

    // Speed tape (left)
    const lx = cx - Math.min(185, w * 0.28);
    ctx.beginPath();
    ctx.moveTo(lx, tapeTop);
    ctx.lineTo(lx, tapeBot);
    ctx.stroke();
    ctx.fillText(`SPD ${spdKts}`, lx - 56, cy + 4);

    // Altitude tape (right)
    const rx = cx + Math.min(185, w * 0.28);
    ctx.beginPath();
    ctx.moveTo(rx, tapeTop);
    ctx.lineTo(rx, tapeBot);
    ctx.stroke();
    ctx.fillText(`ALT ${altFt}`, rx + 10, cy + 4);

    // Bottom Heading Tape
    const hdgDeg = ((Math.round(radToDeg(player.yaw)) % 360) + 360) % 360;
    const hy = h * 0.75;
    ctx.beginPath();
    ctx.moveTo(cx - 110, hy);
    ctx.lineTo(cx + 110, hy);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillText(String(hdgDeg).padStart(3, '0'), cx, hy - 8);
    ctx.textAlign = 'left';
  }

  private drawTargetMarkers(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    player: AircraftEntity,
    aircraft: readonly AircraftEntity[],
    raidBoss: RaidBossState | null,
    vp: Float32Array
  ): void {
    const markers = this.trackMarkers;
    markers.length = 0;
    const mark = (
      id: string, wx: number, wy: number, wz: number, health: number, selectable: boolean
    ) => {
      const point = projectWorldToScreen({x: wx, y: wy, z: wz}, vp, w, h);
      if (!point.visible || point.depth <= 1) return;
      const x = Math.round(point.x), y = Math.round(point.y);
      const distance = Math.hypot(wx - player.x, wy - player.y, wz - player.z);
      if (selectable && distance >= TARGETING.minEngageRange && distance <= TARGETING.acquisitionRange) {
        this.visibleTargets.push({id, x, y});
      }
      const slot = player.lockIds.indexOf(id);
      const priority = id === player.lockedTargetId;
      if (slot < 0 && !priority) {
        ctx.strokeStyle = 'rgba(255, 78, 62, 0.82)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 6.5, y - 6.5, 13, 13);
        return;
      }
      markers.push({
        id, x, y, distance, health,
        progress: player.lockProgresses[slot] ?? 0,
        priority,
        acquiring: slot >= 0,
        retained: slot >= 0 && player.lockGraceTimers[slot] < TARGETING.retentionGraceSec - 0.02
      });
    };

    for (const enemy of aircraft) {
      if (enemy.team === player.team || (enemy.phase !== 'airborne' && enemy.phase !== 'stalled')) continue;
      mark(enemy.id, enemy.x, enemy.y, enemy.z, enemy.hp / enemy.spec.maxHp, enemy.jammerTimer <= 0);
    }
    if (raidBoss && raidBoss.active) {
      for (const t of raidBoss.turrets) {
        if (!t.alive) continue;
        mark(t.id, t.worldX, t.worldY + 4, t.worldZ, t.hp / t.maxHp, true);
      }
      if (raidBoss.phase === 2) {
        mark('raid-core', raidBoss.x, raidBoss.y + 70, raidBoss.z, raidBoss.coreHp / raidBoss.coreMaxHp, true);
      }
    }

    // Place the priority label first, with room for lesser contacts in a tight formation.
    markers.sort((a, b) => Number(b.priority) - Number(a.priority) || a.distance - b.distance);
    const labels = this.trackLabels;
    ctx.save();
    ctx.font = '11px "Flight Deck", monospace';
    ctx.textAlign = 'center';
    for (const marker of markers) {
      const { x, y, progress, priority, acquiring, retained, distance, health } = marker;
      const locked = progress >= 1;
      const inRange = distance <= TARGETING.missileRange;
      const size = priority ? 15 : 10;
      const color = !acquiring ? '#ff8a7b' : locked && inRange ? '#a9f8ae' : '#75d7a2';
      ctx.lineWidth = priority ? 2 : 1;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.beginPath();
      const corner = locked ? size : size - 5;
      ctx.moveTo(x - size, y - size + corner);
      ctx.lineTo(x - size, y - size);
      ctx.lineTo(x - size + corner, y - size);
      ctx.moveTo(x + size - corner, y - size);
      ctx.lineTo(x + size, y - size);
      ctx.lineTo(x + size, y - size + corner);
      ctx.moveTo(x - size, y + size - corner);
      ctx.lineTo(x - size, y + size);
      ctx.lineTo(x - size + corner, y + size);
      ctx.moveTo(x + size - corner, y + size);
      ctx.lineTo(x + size, y + size);
      ctx.lineTo(x + size, y + size - corner);
      ctx.stroke();
      if (locked) ctx.fillRect(x - 2, y - 2, 4, 4);

      const labelX = Math.round(clamp(x, 36, w - 36));
      let labelY = Math.round(clamp(y - size - 30, 3, h - 30));
      while (labelY + 28 < h - 30 && labels.some(other => Math.abs(other.x - labelX) < 69 && Math.abs(other.y - labelY) < 28)) {
        labelY += 28;
      }
      labels.push({ id: marker.id, x: labelX, y: labelY });
      ctx.strokeStyle = '#547783';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(labelX + 0.5, labelY + 24.5);
      ctx.lineTo(x + 0.5, y - size);
      ctx.stroke();

      ctx.fillStyle = '#121b30';
      ctx.fillRect(labelX - 33, labelY, 66, 25);
      ctx.fillStyle = color;
      const label = !acquiring ? 'PRIORITY' : retained ? 'TRACK' : locked ? inRange ? 'LOCK' : 'RANGE' : 'ACQ';
      ctx.fillText(label, labelX, labelY + 10);
      ctx.fillStyle = '#fff0cc';
      ctx.fillText(`${Math.round(distance)} M`, labelX, labelY + 21);
      ctx.fillStyle = '#273d50';
      ctx.fillRect(labelX - 31, labelY + 23, 62, 2);
      ctx.fillStyle = color;
      ctx.fillRect(labelX - 31, labelY + 23, Math.round(62 * clamp(progress, 0, 1)), 2);
      if (priority) {
        ctx.fillStyle = '#111b31';
        ctx.fillRect(x - 18, y + size + 2, 36, 4);
        ctx.fillStyle = '#82cdf6';
        ctx.fillRect(x - 17, y + size + 3, Math.round(34 * clamp(health, 0, 1)), 2);
      }
    }
    ctx.restore();
  }

  private drawOffscreenIndicators(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    player: AircraftEntity,
    aircraft: readonly AircraftEntity[],
    raidBoss: RaidBossState | null,
    vp: Float32Array
  ): void {
    ctx.fillStyle = '#ff493b';
    const margin = 16;

    const drawArrowFor = (wx: number, wy: number, wz: number, color: string) => {
      const p = projectWorldToScreen({ x: wx, y: wy, z: wz }, vp, w, h);
      if (p.visible && p.depth > 1) return;
      let dx = p.x - w * 0.5;
      let dy = p.y - h * 0.5;
      const a = Math.atan2(dy, dx);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const k = Math.min(
        (w * 0.5 - margin) / Math.max(1e-3, Math.abs(ca)),
        (h * 0.5 - margin) / Math.max(1e-3, Math.abs(sa))
      );
      const ex = w * 0.5 + ca * k;
      const ey = h * 0.5 + sa * k;
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(ex - 4), Math.round(ey - 4), 8, 8);
    };

    for (const e of aircraft) {
      if (e.team === player.team || (e.phase !== 'airborne' && e.phase !== 'stalled')) continue;
      drawArrowFor(e.x, e.y, e.z, '#ff493b');
    }
    if (raidBoss && raidBoss.active) {
      drawArrowFor(raidBoss.x, 40, raidBoss.z, '#ffb703');
    }
  }

  private drawEvasionRings(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    player: AircraftEntity,
    vp: Float32Array
  ): void {
    if (!player.incomingMissileId || player.incomingRingProgress <= 0) return;
    const p = projectWorldToScreen(player, vp, w, h);
    const cx = p.visible ? p.x : w * 0.5;
    const cy = p.visible ? p.y : h * 0.52;

    const targetR = 44;
    const outerR = Math.max(targetR, 145 * (1 - player.incomingRingProgress * 0.72));
    const inWindow = player.incomingRingProgress >= 0.56 && player.incomingRingProgress <= 0.96;

    // Inner red target ring
    ctx.strokeStyle = inWindow ? '#ff2a2a' : '#ff5a44';
    ctx.lineWidth = inWindow ? 3 : 2;
    ctx.beginPath();
    ctx.arc(cx, cy, targetR, 0, Math.PI * 2);
    ctx.stroke();

    // Shrinking outer yellow/green convergence ring
    ctx.strokeStyle = inWindow ? '#3ddc84' : '#ffd23f';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawRadar(
    ctx: CanvasRenderingContext2D,
    player: AircraftEntity,
    aircraft: readonly AircraftEntity[],
    raidBoss: RaidBossState | null
  ): void {
    const pad = 10;
    const size = this.canvas.clientWidth < 600 ? 64 : 88;
    const x0 = pad;
    const y0 = pad;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#071522';
    ctx.fillRect(x0 - 2, y0 - 2, size + 4, size + 4);
    ctx.strokeStyle = '#3f7a8c';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0 - 2, y0 - 2, size + 4, size + 4);

    ctx.beginPath();
    ctx.rect(x0, y0, size, size);
    ctx.clip();

    // Rotate terrain radar backdrop relative to player heading
    const cx = x0 + size * 0.5;
    const cy = y0 + size * 0.5;
    const rangeMeters = 3200;
    const scale = (size * 0.5) / rangeMeters;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-player.yaw);
    const mapPxSize = 6800 * scale;
    const mapOffX = (-player.x / 6800) * mapPxSize - mapPxSize * 0.5;
    const mapOffZ = (-player.z / 6800) * mapPxSize - mapPxSize * 0.5;
    ctx.drawImage(this.radarBgCanvas, mapOffX, mapOffZ, mapPxSize, mapPxSize);
    ctx.restore();

    // Crosshairs
    ctx.strokeStyle = 'rgba(63, 122, 140, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, cy);
    ctx.lineTo(x0 + size, cy);
    ctx.moveTo(cx, y0);
    ctx.lineTo(cx, y0 + size);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(117, 215, 162, 0.42)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, TARGETING.acquisitionRange * scale,
      -Math.PI / 2 - TARGETING_CONE_HALF_RAD, -Math.PI / 2 + TARGETING_CONE_HALF_RAD);
    ctx.closePath();
    ctx.stroke();

    const cosY = Math.cos(player.yaw);
    const sinY = Math.sin(player.yaw);
    const toRadar = (wx: number, wz: number): [number, number] => {
      const dx = wx - player.x;
      const dz = wz - player.z;
      let rx = (dx * cosY + dz * sinY) * scale;
      let rz = (-dx * sinY + dz * cosY) * scale;
      const d = Math.hypot(rx, rz);
      const maxR = size * 0.45;
      if (d > maxR) {
        rx *= maxR / d;
        rz *= maxR / d;
      }
      return [cx + rx, cy + rz];
    };

    // Carrier marker
    const [crx, cry] = toRadar(CARRIER_ORIGIN.x, CARRIER_ORIGIN.z);
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(crx - 2, cry - 3, 4, 6);

    // Aircraft blips
    for (const j of aircraft) {
      if (j.id === player.id || (j.phase !== 'airborne' && j.phase !== 'stalled')) continue;
      if (j.jammerTimer > 0) continue;
      const [bx, by] = toRadar(j.x, j.z);
      const slot = player.lockIds.indexOf(j.id);
      const locked = slot >= 0 && player.lockProgresses[slot] >= 1;
      ctx.fillStyle = j.team === player.team ? '#5aa9ff' : locked ? '#a9f8ae' : '#ff4d3a';
      const x = Math.round(bx), y = Math.round(by);
      ctx.fillRect(x - 2, y - 2, 4, 4);
      if (player.lockedTargetId === j.id) {
        ctx.strokeStyle = '#a9f8ae';
        ctx.strokeRect(x - 3.5, y - 3.5, 7, 7);
      }
    }

    // Raid boss marker
    if (raidBoss && raidBoss.active) {
      const [rx, ry] = toRadar(raidBoss.x, raidBoss.z);
      ctx.fillStyle = '#ff9f1c';
      ctx.fillRect(Math.round(rx - 3), Math.round(ry - 3), 6, 6);
    }

    // Player triangle at center
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx + 3, cy + 3);
    ctx.lineTo(cx - 3, cy + 3);
    ctx.closePath();
    ctx.fill();

    // North indicator
    const [nx, ny] = toRadar(player.x, player.z - 2500);
    ctx.fillStyle = '#eef4f8';
    ctx.font = 'bold 9px "Courier New", monospace';
    ctx.fillText('N', clamp(nx - 3, x0 + 3, x0 + size - 9), clamp(ny + 3, y0 + 9, y0 + size - 3));

    ctx.restore();
  }
}

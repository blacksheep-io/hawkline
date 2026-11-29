import {
  clamp,
  createMat4,
  degToRad,
  forwardFromYawPitch,
  lerp,
  lookAtMat4,
  multiplyMat4,
  perspectiveMat4,
  wrapAngle,
  type Vec3
} from '../math';
import type { CameraFrameParams } from '../renderer';
import { getTerrainHeight } from '../terrain/worldTerrain';
import type { AircraftEntity } from '../physics/flightPhysics';
import { AIRFRAME_MOUNTS } from '../aircraft/airframeMounts';

export type CameraMode = 'behind' | 'above' | 'cockpit';

/**
 * Smooth arcade flight camera supporting Chase (BEHIND), Overhead (ABOVE),
 * First-Person Cockpit (COCKPIT), Parachute Ejection Orbit, and Menu Demo Flyby.
 */
export class CameraController {
  mode: CameraMode = 'behind';
  readonly pos: Vec3 = { x: 0, y: 120, z: 300 };
  readonly forward: Vec3 = { x: 0, y: 0, z: -1 };
  readonly right: Vec3 = { x: 1, y: 0, z: 0 };
  readonly up: Vec3 = { x: 0, y: 1, z: 0 };

  private smoothYaw = 0;
  private smoothPitch = 0;
  private smoothRoll = 0;
  private currentFovDeg = 62;
  private shakeAmp = 0;
  private shakeTime = 0;

  private readonly viewMat = createMat4();
  private readonly projMat = createMat4();
  private readonly vpMat = createMat4();

  snapToAircraft(ent: AircraftEntity): void {
    this.smoothYaw = ent.yaw;
    this.smoothPitch = ent.pitch;
    this.smoothRoll = ent.roll * 0.35;
    this.pos.x = ent.x - Math.sin(ent.yaw) * 28;
    this.pos.z = ent.z + Math.cos(ent.yaw) * 28;
    this.pos.y = Math.max(ent.y + 6, getTerrainHeight(this.pos.x, this.pos.z) + 5);
  }

  addShake(amount: number): void {
    this.shakeAmp = Math.min(3.5, Math.max(this.shakeAmp, amount));
  }

  cycleMode(): CameraMode {
    this.mode = this.mode === 'behind' ? 'above' : this.mode === 'above' ? 'cockpit' : 'behind';
    return this.mode;
  }

  update(
    target: AircraftEntity,
    alpha: number,
    realDt: number,
    aspect: number
  ): CameraFrameParams {
    const dt = Math.min(0.05, Math.max(0.001, realDt));
    this.shakeTime += dt * 42;
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 5.2);

    // Interpolated aircraft state between physics ticks
    const ix = lerp(target.prevX, target.x, alpha);
    const iy = lerp(target.prevY, target.y, alpha);
    const iz = lerp(target.prevZ, target.z, alpha);
    const iyaw = wrapAngle(target.prevYaw + wrapAngle(target.yaw - target.prevYaw) * alpha);
    const ipitch = lerp(target.prevPitch, target.pitch, alpha);
    const iroll = wrapAngle(target.prevRoll + wrapAngle(target.roll - target.prevRoll) * alpha);

    // Dynamic FOV widens smoothly with afterburner speed
    const speedRatio = clamp((target.speed - target.spec.baseSpeed) / (target.spec.baseSpeed * 0.55), 0, 1);
    const desiredFov = this.mode === 'cockpit' ? 68 + speedRatio * 9 : 60 + speedRatio * 14;
    this.currentFovDeg += (desiredFov - this.currentFovDeg) * Math.min(1, dt * 6);

    const shakeX = Math.sin(this.shakeTime * 1.7) * this.shakeAmp;
    const shakeY = Math.cos(this.shakeTime * 2.3) * this.shakeAmp;

    if (target.phase === 'ejected' || target.phase === 'destroyed') {
      // Dramatic parachute / wreck orbit camera
      const orbitA = iyaw + target.ejectTimer * 0.55 + 0.5;
      const dist = target.phase === 'ejected' ? 24 : 36;
      const lookY = target.phase === 'ejected' ? iy + 4.5 : iy;
      this.pos.x = ix + Math.sin(orbitA) * dist + shakeX;
      this.pos.z = iz + Math.cos(orbitA) * dist;
      this.pos.y = Math.max(lookY + 7, getTerrainHeight(this.pos.x, this.pos.z) + 5) + shakeY;
      this.buildBasisAndMatrices(this.pos, { x: ix, y: lookY, z: iz }, 0, aspect);
      return this.pack(aspect);
    }

    if (this.mode === 'cockpit') {
      // First-person cockpit camera positioned at pilot canopy height
      const fwd = forwardFromYawPitch(iyaw, ipitch);
      this.pos.x = ix + fwd.x * 1.6 + shakeX * 0.15;
      this.pos.y = iy + 1.15 + fwd.y * 1.6 + shakeY * 0.15;
      this.pos.z = iz + fwd.z * 1.6;
      const lookTarget: Vec3 = {
        x: this.pos.x + fwd.x * 100,
        y: this.pos.y + fwd.y * 100,
        z: this.pos.z + fwd.z * 100
      };
      this.buildBasisAndMatrices(this.pos, lookTarget, iroll, aspect);
      return this.pack(aspect);
    }

    // Smooth camera orientation lag for BEHIND and ABOVE views
    this.smoothYaw = wrapAngle(this.smoothYaw + wrapAngle(iyaw - this.smoothYaw) * Math.min(1, dt * 7.5));
    this.smoothPitch += (ipitch * 0.65 - this.smoothPitch) * Math.min(1, dt * 5.5);
    const targetCamRoll = this.mode === 'behind' ? iroll * 0.34 : 0;
    this.smoothRoll = wrapAngle(this.smoothRoll + wrapAngle(targetCamRoll - this.smoothRoll) * Math.min(1, dt * 7.0));

    const fwd = forwardFromYawPitch(this.smoothYaw, this.smoothPitch);
    const above = this.mode === 'above';
    const onDeck = target.phase === 'carrier_ready' || target.phase === 'carrier_roll';
    const baseDist = above ? 38 : onDeck ? 21 : 25;
    const baseHeight = above ? 34 : onDeck ? 5.4 : 6.2;
    const halfSpan = AIRFRAME_MOUNTS[target.spec.id].tipX;
    const horizontalFovScale = Math.tan(degToRad(this.currentFovDeg) * 0.5) * aspect;
    const maxWidthFraction = onDeck ? 0.59 : 0.46;
    const camDist = Math.max(baseDist, halfSpan / (horizontalFovScale * maxWidthFraction) + 2);
    const camHeight = baseHeight * camDist / baseDist;

    const desiredX = ix - fwd.x * camDist + shakeX;
    const desiredZ = iz - fwd.z * camDist;
    const terrainFloor = Math.max(0, getTerrainHeight(desiredX, desiredZ)) + 4.5;
    const desiredY = Math.max(terrainFloor, iy + camHeight - fwd.y * camDist * 0.55) + shakeY;

    this.pos.x = desiredX;
    this.pos.y = desiredY;
    this.pos.z = desiredZ;

    const lookAhead: Vec3 = {
      x: ix + fwd.x * (this.mode === 'above' ? 14 : 28),
      y: iy + fwd.y * (this.mode === 'above' ? 0 : 12) + (this.mode === 'above' ? 0 : 1.5),
      z: iz + fwd.z * (this.mode === 'above' ? 14 : 28)
    };

    this.buildBasisAndMatrices(this.pos, lookAhead, this.smoothRoll, aspect);
    return this.pack(aspect);
  }

  /** Updates a cinematic showcase camera around a stationary hangar jet or bridge flyby. */
  updateShowcase(target: Vec3, orbitAngle: number, view: 'hangar' | 'menu', aspect: number): CameraFrameParams {
    const portrait = aspect < 1;
    const hangar = view === 'hangar';
    const centerX = portrait ? 0.50 : hangar ? 0.32 : 0.70;
    const centerY = portrait ? (hangar ? 0.32 : 0.44) : 0.48;
    this.currentFovDeg = 43;
    const tangent = Math.tan(degToRad(this.currentFovDeg) / 2);
    const viewWidth = hangar ? (portrait ? 12.6 : 21.5) : (portrait ? 16 : 30);
    const distance = Math.max(14, viewWidth / (2 * tangent * aspect));
    const elevation = hangar ? 0.38 : 0.07;
    const sin = Math.sin(orbitAngle), cos = Math.cos(orbitAngle);
    const rise = Math.sin(elevation), run = Math.cos(elevation);
    const slide = (0.5 - centerX) * 2 * distance * tangent * aspect;
    const lift = (centerY - 0.5) * 2 * distance * tangent;
    const look = {
      x: target.x + slide * cos - lift * sin * rise,
      y: target.y + lift * run,
      z: target.z - slide * sin - lift * cos * rise
    };
    this.pos.x = look.x + sin * distance * run;
    this.pos.z = look.z + cos * distance * run;
    this.pos.y = look.y + distance * rise;
    this.buildBasisAndMatrices(this.pos, look, 0, aspect);
    return this.pack(aspect);
  }

  private buildBasisAndMatrices(eye: Vec3, target: Vec3, bankRoll: number, aspect: number): void {
    // Forward
    let fx = target.x - eye.x;
    let fy = target.y - eye.y;
    let fz = target.z - eye.z;
    const fLen = Math.hypot(fx, fy, fz) || 1;
    fx /= fLen;
    fy /= fLen;
    fz /= fLen;
    this.forward.x = fx;
    this.forward.y = fy;
    this.forward.z = fz;

    // World up rotated by bank roll around forward axis
    const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
    // Unbanked right = normalize(fwd × worldUp)
    let rx = fy * worldUp.z - fz * worldUp.y;
    let ry = fz * worldUp.x - fx * worldUp.z;
    let rz = fx * worldUp.y - fy * worldUp.x;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;

    // Unbanked up = right × fwd
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    // Apply camera roll
    const cr = Math.cos(bankRoll);
    const sr = Math.sin(bankRoll);
    this.right.x = rx * cr - ux * sr;
    this.right.y = ry * cr - uy * sr;
    this.right.z = rz * cr - uz * sr;

    this.up.x = rx * sr + ux * cr;
    this.up.y = ry * sr + uy * cr;
    this.up.z = rz * sr + uz * cr;

    const fovRad = degToRad(this.currentFovDeg);
    perspectiveMat4(fovRad, aspect, 0.8, 12500, this.projMat);
    lookAtMat4(eye, target, this.up, this.viewMat);
    multiplyMat4(this.projMat, this.viewMat, this.vpMat);
  }

  private pack(aspect: number): CameraFrameParams {
    return {
      pos: this.pos,
      forward: this.forward,
      right: this.right,
      up: this.up,
      tanHalfFov: Math.tan(degToRad(this.currentFovDeg) * 0.5),
      aspect,
      viewProj: this.vpMat
    };
  }
}

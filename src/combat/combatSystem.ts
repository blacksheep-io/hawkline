import { clamp, forwardFromYawPitch, segmentPointDistanceSq, type Vec3 } from '../math';
import type { AircraftEntity } from '../physics/flightPhysics';
import { TARGETING, TARGETING_CONE_HALF_RAD } from './targetingConfig';
import { getTerrainHeight } from '../terrain/worldTerrain';

export type StreakId = 'shield' | 'drone' | 'repair' | 'jammer';

export interface StreakDefinition {
  id: StreakId;
  name: string;
  costKills: number;
  cooldownSec: number;
  shortDesc: string;
}

export const STREAK_CATALOG: Record<StreakId, StreakDefinition> = {
  shield: {
    id: 'shield',
    name: 'AEGIS SHIELD',
    costKills: 2,
    cooldownSec: 18,
    shortDesc: '10s energy barrier absorbing 80% incoming damage'
  },
  drone: {
    id: 'drone',
    name: 'WINGMAN DRONE',
    costKills: 3,
    cooldownSec: 22,
    shortDesc: '18s autonomous escort firing at nearby threats'
  },
  repair: {
    id: 'repair',
    name: 'NANITE REPAIR',
    costKills: 2,
    cooldownSec: 16,
    shortDesc: 'Restores 65 hull points over 4 seconds'
  },
  jammer: {
    id: 'jammer',
    name: 'RADAR JAMMER',
    costKills: 4,
    cooldownSec: 24,
    shortDesc: '8s ECM pulse breaking locks & scrambling missiles'
  }
};

export interface BulletEntity {
  active: boolean;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  ownerId: string;
  team: 0 | 1;
  damage: number;
  isPlayerShot: boolean;
}

export interface MissileEntity {
  active: boolean;
  id: string;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  speed: number;
  life: number;
  ownerId: string;
  team: 0 | 1;
  targetId: string | null;
  damage: number;
  isPlayerShot: boolean;
  trailAccum: number;
  /** Set after the missile has re-acquired a replacement target exactly once. */
  reassigned: boolean;
}

export interface ParticleEntity {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
  a: number;
  gravity: number;
}

export interface KillFeedItem {
  killer: string;
  killerTeam: 0 | 1;
  victim: string;
  victimTeam: 0 | 1;
  weapon: 'GUN' | 'MSL' | 'CRASH' | 'RAID';
  age: number;
}

export interface RaidTurretState {
  id: string;
  localX: number;
  localY: number;
  localZ: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  fireCooldown: number;
  yaw: number;
}

export interface RaidBossState {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: 1 | 2;
  coreHp: number;
  coreMaxHp: number;
  hitFlash: number;
  missileCooldown: number;
  turrets: RaidTurretState[];
}

export interface CombatEvents {
  playerFiredGun: boolean;
  playerFiredMissile: boolean;
  playerHitConfirm: boolean;
  playerGotKill: boolean;
  playerDamaged: boolean;
  playerDodgedMissile: boolean;
  playerCounterReady: boolean;
  playerEjectedOrDied: boolean;
  lockCompleted: boolean;
  explosionNearby: boolean;
}

export interface LockStepEvents {
  /** Lock slots that reached full lock during this step. */
  completed: number;
  /** Lock slots dropped during this step (destroyed, jammed, out of range, grace expired). */
  lost: number;
}

interface TrackPoint {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

interface RadarContact {
  id: string;
  distance: number;
  inCone: boolean;
}

const tmpFwd: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Manages pooled bullets, homing missiles, particles, radar-assisted multi-target
 * lock-on, staggered multi-lock missile salvos, timed missile evasion + 3x
 * counter-volley, kill-streak abilities, and Raid boss turrets.
 */
export class CombatSystem {
  readonly bullets: BulletEntity[] = [];
  readonly missiles: MissileEntity[] = [];
  readonly particles: ParticleEntity[] = [];
  readonly killFeed: KillFeedItem[] = [];

  private nextMissileSeq = 1;
  // Latest simulation participants, cached for lock queries that happen outside
  // step() (gun assistance, manual pinning). Refreshed every step.
  private trackedAircraft: readonly AircraftEntity[] = [];
  private trackedRaidBoss: RaidBossState | null = null;

  constructor(maxBullets = 380, maxMissiles = 64, maxParticles = 1400) {
    for (let i = 0; i < maxBullets; i++) {
      this.bullets.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        prevX: 0,
        prevY: 0,
        prevZ: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        ownerId: '',
        team: 0,
        damage: 0,
        isPlayerShot: false
      });
    }
    for (let i = 0; i < maxMissiles; i++) {
      this.missiles.push({
        active: false,
        id: '',
        x: 0,
        y: 0,
        z: 0,
        prevX: 0,
        prevY: 0,
        prevZ: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        pitch: 0,
        speed: 0,
        life: 0,
        ownerId: '',
        team: 0,
        targetId: null,
        damage: 45,
        isPlayerShot: false,
        trailAccum: 0,
        reassigned: false
      });
    }
    for (let i = 0; i < maxParticles; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size: 1,
        life: 0,
        maxLife: 1,
        r: 1,
        g: 1,
        b: 1,
        a: 1,
        gravity: 0
      });
    }
  }

  clearAll(): void {
    for (const b of this.bullets) b.active = false;
    for (const m of this.missiles) m.active = false;
    for (const p of this.particles) p.active = false;
    this.killFeed.length = 0;
  }

  spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
    r: number,
    g: number,
    b: number,
    a = 1,
    gravity = 0
  ): void {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = vx;
        p.vy = vy;
        p.vz = vz;
        p.size = size;
        p.life = life;
        p.maxLife = life;
        p.r = r;
        p.g = g;
        p.b = b;
        p.a = a;
        p.gravity = gravity;
        return;
      }
    }
  }

  spawnExplosion(x: number, y: number, z: number, count = 28, scale = 1): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.3) * 1.4;
      const spd = (18 + Math.random() * 68) * scale;
      const mode = i % 4;
      const col: [number, number, number] =
        mode === 0
          ? [1.0, 0.96, 0.68]
          : mode === 1
            ? [1.0, 0.65, 0.16]
            : mode === 2
              ? [0.98, 0.28, 0.12]
              : [0.22, 0.24, 0.28];
      this.spawnParticle(
        x,
        y,
        z,
        Math.cos(a) * spd,
        Math.sin(elev) * spd,
        Math.sin(a) * spd,
        (mode === 3 ? 3.5 : 2.2) * scale,
        (mode === 3 ? 1.15 : 0.65) * (0.7 + Math.random() * 0.5),
        col[0],
        col[1],
        col[2],
        1.0,
        mode === 3 ? 6 : -14
      );
    }
  }

  spawnWaterSplash(x: number, z: number, count = 16): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 8 + Math.random() * 26;
      this.spawnParticle(
        x,
        1.2,
        z,
        Math.cos(a) * spd,
        16 + Math.random() * 28,
        Math.sin(a) * spd,
        1.8,
        0.55 + Math.random() * 0.35,
        0.84,
        0.95,
        1.0,
        0.95,
        -48
      );
    }
  }

  fireCannon(ent: AircraftEntity, spreadScale = 1): boolean {
    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') return false;
    if (ent.cannonCooldown > 0 || ent.cannonReloadTimer > 0 || ent.ammo <= 0) return false;

    ent.cannonCooldown = ent.isBot ? ent.spec.cannonCooldown * 1.35 : ent.spec.cannonCooldown;
    ent.ammo = Math.max(0, ent.ammo - 1);
    if (ent.ammo === 0) ent.cannonReloadTimer = 5.0;

    forwardFromYawPitch(ent.yaw, ent.pitch, tmpFwd);
    // Moderate aim assistance toward nearby acquired targets. The blend is partial
    // and deviation-capped, so tracers trend toward the lead point without
    // guaranteeing hits — raw forward fire stays fully intact otherwise.
    const aim = ent.isPlayer ? this.applyGunAssist(ent, tmpFwd) : null;
    const dirX = aim ? aim.x : tmpFwd.x;
    const dirY = aim ? aim.y : tmpFwd.y;
    const dirZ = aim ? aim.z : tmpFwd.z;
    const speed = ent.speed + 840;
    const spread = (ent.isBot ? 0.026 : 0.009) * spreadScale;

    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) {
        b.active = true;
        b.x = ent.x + tmpFwd.x * 8;
        b.y = ent.y + tmpFwd.y * 8;
        b.z = ent.z + tmpFwd.z * 8;
        b.prevX = b.x;
        b.prevY = b.y;
        b.prevZ = b.z;
        b.vx = (dirX + (Math.random() - 0.5) * spread) * speed;
        b.vy = (dirY + (Math.random() - 0.5) * spread) * speed;
        b.vz = (dirZ + (Math.random() - 0.5) * spread) * speed;
        b.life = 1.05;
        b.ownerId = ent.id;
        b.team = ent.team;
        b.damage = ent.isBot ? Math.max(3, ent.spec.cannonDamage - 2) : ent.spec.cannonDamage;
        b.isPlayerShot = ent.isPlayer;
        return true;
      }
    }
    return false;
  }

  /**
   * Blends the firing direction partway toward a lead-predicted intercept on the
   * best acquired target near the boresight. Returns null when no assist applies.
   */
  private applyGunAssist(ent: AircraftEntity, fwd: Readonly<Vec3>): Vec3 | null {
    const cfg = TARGETING.gunAssist;
    let bestAngle = cfg.coneHalfRad;
    let best: TrackPoint | null = null;
    let bestDist = 0;
    for (let s = 0; s < ent.lockIds.length; s++) {
      if (ent.lockProgresses[s] < 0.5) continue;
      const t = this.resolveTrack(ent, ent.lockIds[s]);
      if (!t) continue;
      const dx = t.x - ent.x;
      const dy = t.y - ent.y;
      const dz = t.z - ent.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > cfg.range || dist < 1) continue;
      const dot = clamp((dx * fwd.x + dy * fwd.y + dz * fwd.z) / dist, -1, 1);
      const angle = Math.acos(dot);
      if (angle < bestAngle) {
        bestAngle = angle;
        best = t;
        bestDist = dist;
      }
    }
    if (!best) return null;

    // Lead the target by the shell's approximate time of flight.
    const shellSpeed = ent.speed + 840;
    const tof = bestDist / shellSpeed;
    const leadX = best.x + best.vx * tof - ent.x;
    const leadY = best.y + best.vy * tof - ent.y;
    const leadZ = best.z + best.vz * tof - ent.z;
    const leadLen = Math.hypot(leadX, leadY, leadZ) || 1;
    // Strongest correction dead-centre in the cone, tapering toward its edge.
    const coneFactor = 1 - bestAngle / cfg.coneHalfRad;
    const blend = cfg.leadBlend * coneFactor;
    let mx = fwd.x + (leadX / leadLen - fwd.x) * blend;
    let my = fwd.y + (leadY / leadLen - fwd.y) * blend;
    let mz = fwd.z + (leadZ / leadLen - fwd.z) * blend;
    let mLen = Math.hypot(mx, my, mz) || 1;
    mx /= mLen;
    my /= mLen;
    mz /= mLen;
    // Hard cap: assisted tracers never stray further than maxDeviationRad.
    const dev = Math.acos(clamp(mx * fwd.x + my * fwd.y + mz * fwd.z, -1, 1));
    if (dev > cfg.maxDeviationRad) {
      const back = cfg.maxDeviationRad / (dev || 1e-6);
      mx = fwd.x + (mx - fwd.x) * back;
      my = fwd.y + (my - fwd.y) * back;
      mz = fwd.z + (mz - fwd.z) * back;
      mLen = Math.hypot(mx, my, mz) || 1;
      mx /= mLen;
      my /= mLen;
      mz /= mLen;
    }
    return { x: mx, y: my, z: mz };
  }

  /** Resolves a tracked id to a world point plus velocity (jets move, emplacements don't). */
  private resolveTrack(ent: AircraftEntity, id: string): TrackPoint | null {
    const jet = this.trackedAircraft.find((a) => a.id === id);
    if (jet) {
      if (!this.isHostileFlight(jet, ent.team) || jet.jammerTimer > 0) return null;
      const f = forwardFromYawPitch(jet.yaw, jet.pitch);
      return { x: jet.x, y: jet.y, z: jet.z, vx: f.x * jet.speed, vy: f.y * jet.speed, vz: f.z * jet.speed };
    }
    const boss = this.trackedRaidBoss;
    if (boss?.active && ent.team === 0) {
      if (id === 'raid-core' && boss.phase === 2 && boss.coreHp > 0) {
        return { x: boss.x, y: boss.y + 72, z: boss.z, vx: 0, vy: 0, vz: 0 };
      }
      const t = boss.turrets.find((tr) => tr.id === id && tr.alive);
      if (t) return { x: t.worldX, y: t.worldY + 4, z: t.worldZ, vx: 0, vy: 0, vz: 0 };
    }
    return null;
  }

  fireMissile(ent: AircraftEntity, targetId: string | null, forceFreeCount = 0): boolean {
    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') return false;
    const isCounterSalvo = forceFreeCount > 0 || ent.counterWindowTimer > 0;
    if (!isCounterSalvo && (ent.missiles <= 0 || ent.missileCooldown > 0 || ent.salvoQueue.length > 0)) return false;
    const count = forceFreeCount > 0 ? forceFreeCount : ent.counterWindowTimer > 0 ? 3 : 1;
    if (targetId && this.lockTargetDistance(ent, targetId) > TARGETING.missileRange) {
      if (ent.isBot) return false;
      targetId = null;
    }
    if (!this.launchMissiles(ent, targetId, count)) return false;

    if (!isCounterSalvo) {
      ent.missiles--;
      ent.missileCooldown = ent.isBot ? 6.5 : 0.9;
    } else {
      ent.counterWindowTimer = 0;
      ent.missileCooldown = 1.1;
    }
    return true;
  }

  private launchMissiles(ent: AircraftEntity, targetId: string | null, count = 1, rail = 0): boolean {
    forwardFromYawPitch(ent.yaw, ent.pitch, tmpFwd);
    const rx = Math.cos(ent.yaw);
    const rz = Math.sin(ent.yaw);
    const mSpeed = ent.speed + 290;

    let launched = 0;
    for (let s = 0; s < count; s++) {
      const lateral = count === 1 ? rail : (s - 1) * 4.5;
      for (let i = 0; i < this.missiles.length; i++) {
        const m = this.missiles[i];
        if (!m.active) {
          m.active = true;
          m.id = `msl-${this.nextMissileSeq++}`;
          m.x = ent.x + rx * lateral + tmpFwd.x * 5;
          m.y = ent.y - 1.5;
          m.z = ent.z + rz * lateral + tmpFwd.z * 5;
          m.prevX = m.x;
          m.prevY = m.y;
          m.prevZ = m.z;
          m.vx = (tmpFwd.x + rx * lateral * 0.02) * mSpeed;
          m.vy = tmpFwd.y * mSpeed;
          m.vz = (tmpFwd.z + rz * lateral * 0.02) * mSpeed;
          m.yaw = ent.yaw;
          m.pitch = ent.pitch;
          m.speed = mSpeed;
          m.life = 5.6;
          m.ownerId = ent.id;
          m.team = ent.team;
          m.targetId = targetId;
          m.damage = 46;
          m.isPlayerShot = ent.isPlayer;
          m.trailAccum = 0;
          m.reassigned = false;
          launched++;
          break;
        }
      }
    }
    return launched > 0;
  }

  /**
   * Missile-release handler. A completed multi-lock rack launches one staggered
   * guided missile per locked target inside missile range (deduplicated, ammo
   * permitting); otherwise a single standard missile fires at the priority lock.
   * During a timed-evasion counter window this stays a free 3x salvo.
   */
  fireMissileSalvo(ent: AircraftEntity, multi = true): boolean {
    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') return false;
    const targets = this.launchReadyTargets(ent);
    if (ent.counterWindowTimer > 0) {
      return this.fireMissile(ent, targets[0] ?? null, 3);
    }
    if (!this.fireMissile(ent, targets[0] ?? null)) return false;
    if (multi && targets.length > 1 && ent.missiles > 0) {
      ent.salvoQueue.push(...targets.slice(1, 1 + ent.missiles));
      ent.salvoTimer = TARGETING.salvoStaggerSec;
    }
    return true;
  }

  hasLaunchReadyLock(ent: AircraftEntity): boolean {
    return ent.lockIds.some((id, i) => this.isLaunchReady(ent, id, i));
  }

  private isLaunchReady(ent: AircraftEntity, id: string, index: number): boolean {
    return ent.lockProgresses[index] >= TARGETING.missileReadyProgress &&
      this.lockTargetDistance(ent, id) <= TARGETING.missileRange;
  }

  private launchReadyTargets(ent: AircraftEntity): string[] {
    const ids = [...new Set(ent.lockIds.filter((id, i) => this.isLaunchReady(ent, id, i)))];
    const priority = ent.lockedTargetId === null ? -1 : ids.indexOf(ent.lockedTargetId);
    if (priority > 0) ids.unshift(...ids.splice(priority, 1));
    return ids;
  }

  /** Drains staggered multi-lock salvo queues, one missile per tick window. */
  private processSalvoQueues(aircraft: readonly AircraftEntity[], events: CombatEvents, dt: number): void {
    for (const ent of aircraft) {
      if (!ent.salvoQueue.length) continue;
      if ((ent.phase !== 'airborne' && ent.phase !== 'stalled') || ent.missiles <= 0) {
        ent.salvoQueue.length = 0;
        continue;
      }
      ent.salvoTimer = Math.max(0, ent.salvoTimer - dt);
      if (ent.salvoTimer > 1e-6) continue;
      const targetId = ent.salvoQueue.shift()!;
      if (!this.isLaunchReady(ent, targetId, ent.lockIds.indexOf(targetId))) continue;
      if (!this.launchMissiles(ent, targetId, 1, ent.salvoQueue.length % 2 === 0 ? -3 : 3)) continue;
      ent.missiles--;
      ent.salvoTimer = TARGETING.salvoStaggerSec;
      if (ent.isPlayer) events.playerFiredMissile = true;
    }
  }

  /** Current distance to a tracked id, or Infinity when it can no longer be tracked. */
  private lockTargetDistance(ent: AircraftEntity, id: string): number {
    const track = this.resolveTrack(ent, id);
    return track ? Math.hypot(track.x - ent.x, track.y - ent.y, track.z - ent.z) : Infinity;
  }

  private isHostileFlight(jet: AircraftEntity, team: AircraftEntity['team']): boolean {
    return jet.team !== team && (jet.phase === 'airborne' || jet.phase === 'stalled') && jet.hp > 0;
  }

  /** Nearest valid hostile within retarget range and ~60° of the missile heading. */
  private findMissileRetarget(m: MissileEntity, byId: Map<string, AircraftEntity>): AircraftEntity | null {
    const speed = Math.hypot(m.vx, m.vy, m.vz) || 1;
    const hx = m.vx / speed;
    const hy = m.vy / speed;
    const hz = m.vz / speed;
    let best: AircraftEntity | null = null;
    let bestDist: number = TARGETING.missileRetargetRange;
    for (const jet of byId.values()) {
      if (!this.isHostileFlight(jet, m.team) || jet.jammerTimer > 0) continue;
      if (byId.get(m.ownerId)?.salvoQueue.includes(jet.id)) continue;
      if (this.missiles.some(other => other !== m && other.active && other.ownerId === m.ownerId && other.targetId === jet.id)) continue;
      const dx = jet.x - m.x;
      const dy = jet.y - m.y;
      const dz = jet.z - m.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > bestDist || d < 1) continue;
      if ((dx * hx + dy * hy + dz * hz) / d < 0.5) continue;
      bestDist = d;
      best = jet;
    }
    return best;
  }

  /** Fires a surface-to-air missile from a Raid Boss turret at an airborne player. */
  fireTurretMissile(turret: RaidTurretState, targetId: string, tx: number, ty: number, tz: number): void {
    const dx = tx - turret.worldX;
    const dy = ty - turret.worldY;
    const dz = tz - turret.worldZ;
    const dist = Math.hypot(dx, dy, dz) || 1;
    const spd = 250;
    for (let i = 0; i < this.missiles.length; i++) {
      const m = this.missiles[i];
      if (!m.active) {
        m.active = true;
        m.id = `msl-${this.nextMissileSeq++}`;
        m.x = turret.worldX;
        m.y = turret.worldY + 4;
        m.z = turret.worldZ;
        m.prevX = m.x;
        m.prevY = m.y;
        m.prevZ = m.z;
        m.vx = (dx / dist) * spd;
        m.vy = (dy / dist) * spd;
        m.vz = (dz / dist) * spd;
        m.yaw = Math.atan2(m.vx, -m.vz);
        m.pitch = Math.asin(clamp(m.vy / spd, -1, 1));
        m.speed = spd;
        m.life = 5.8;
        m.ownerId = turret.id;
        m.team = 1;
        m.targetId = targetId;
        m.damage = 38;
        m.isPlayerShot = false;
        m.trailAccum = 0;
        m.reassigned = false;
        return;
      }
    }
  }

  activateStreak(ent: AircraftEntity, slotIdx: 0 | 1, streakId: StreakId): boolean {
    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') return false;
    const def = STREAK_CATALOG[streakId];
    if (ent.streakKills < def.costKills || ent.slotCooldowns[slotIdx] > 0) return false;

    ent.streakKills -= def.costKills;
    ent.slotCooldowns[slotIdx] = def.cooldownSec;

    if (streakId === 'shield') ent.shieldTimer = 10;
    else if (streakId === 'drone') ent.droneTimer = 18;
    else if (streakId === 'repair') ent.repairTimer = 4;
    else if (streakId === 'jammer') ent.jammerTimer = 8;
    return true;
  }

  /**
   * Radar-assisted multi-lock acquisition. Targets inside the forward cone and
   * acquisition range become eligible automatically and fill lock slots closest-
   * threat-first. Existing locks survive briefly outside the cone (grace period)
   * and drop immediately when a target is destroyed, jammed or out of range.
   * `lockedTargetId`/`lockProgress` keep mirroring the priority slot for the HUD,
   * audio and netcode.
   */
  updateTargetLock(
    ent: AircraftEntity,
    aircraft: readonly AircraftEntity[],
    raidBoss: RaidBossState | null,
    dt: number
  ): LockStepEvents {
    const events: LockStepEvents = { completed: 0, lost: 0 };
    this.trackedAircraft = aircraft;
    this.trackedRaidBoss = raidBoss;

    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') {
      events.lost = ent.lockIds.length;
      ent.lockIds.length = 0;
      ent.lockProgresses.length = 0;
      ent.lockGraceTimers.length = 0;
      ent.pinnedTargetId = null;
      ent.lockedTargetId = null;
      ent.lockProgress = 0;
      return events;
    }

    const contacts = this.radarContacts(ent);
    const seen = new Map(contacts.map(contact => [contact.id, contact]));
    if (ent.pinnedTargetId && !seen.has(ent.pinnedTargetId)) ent.pinnedTargetId = null;
    const rate = (TARGETING.lockSpeed[ent.spec.id] ?? 1) / TARGETING.lockDurationSec;
    const slots: Array<RadarContact & {progress: number; grace: number; wasComplete: boolean}> = [];
    for (let i = 0; i < ent.lockIds.length; i++) {
      const contact = seen.get(ent.lockIds[i]);
      const grace = contact?.inCone ? TARGETING.retentionGraceSec : ent.lockGraceTimers[i] - dt;
      if (!contact || grace <= 1e-6) {
        events.lost++;
        continue;
      }
      const progress = ent.lockProgresses[i] + (contact.inCone ? dt * rate : 0);
      slots.push({...contact, progress, grace, wasComplete: ent.lockProgresses[i] === 1});
    }

    for (const contact of contacts) {
      if (!contact.inCone || slots.some(slot => slot.id === contact.id)) continue;
      if (slots.length < TARGETING.maxLocks) {
        slots.push({...contact, progress: dt * rate, grace: TARGETING.retentionGraceSec, wasComplete: false});
        continue;
      }
      let farthest = -1;
      let distance = 0;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (!slot.inCone || slot.id === ent.pinnedTargetId || slot.distance <= distance) continue;
        farthest = i;
        distance = slot.distance;
      }
      const pinned = contact.id === ent.pinnedTargetId;
      if (farthest >= 0 && (pinned || contact.distance < distance * TARGETING.replacementDistanceRatio)) {
        slots[farthest] = {...contact, progress: dt * rate, grace: TARGETING.retentionGraceSec, wasComplete: false};
        events.lost++;
      }
    }

    slots.sort((a, b) => a.distance - b.distance);
    ent.lockIds.length = ent.lockProgresses.length = ent.lockGraceTimers.length = slots.length;
    slots.forEach((slot, i) => {
      const progress = slot.progress >= 1 - 1e-6 ? 1 : slot.progress;
      if (progress === 1 && !slot.wasComplete) events.completed++;
      ent.lockIds[i] = slot.id;
      ent.lockProgresses[i] = progress;
      ent.lockGraceTimers[i] = slot.grace;
    });
    this.updatePriority(ent);
    return events;
  }

  private radarContacts(ent: AircraftEntity): RadarContact[] {
    forwardFromYawPitch(ent.yaw, ent.pitch, tmpFwd);
    const coneDot = Math.cos(TARGETING_CONE_HALF_RAD);
    const contacts: RadarContact[] = [];
    const consider = (id: string, x: number, y: number, z: number) => {
      const dx = x - ent.x, dy = y - ent.y, dz = z - ent.z;
      const distance = Math.hypot(dx, dy, dz);
      if (distance > TARGETING.acquisitionRange || distance < TARGETING.minEngageRange) return;
      const inCone = (dx * tmpFwd.x + dy * tmpFwd.y + dz * tmpFwd.z) >= coneDot * distance;
      if (inCone && TARGETING.terrainOcclusion) {
        const samples = Math.ceil(distance / TARGETING.terrainSampleSpacing);
        for (let i = 1; i < samples; i++) {
          const t = i / samples;
          if (getTerrainHeight(ent.x + dx * t, ent.z + dz * t) >= ent.y + dy * t) return;
        }
      }
      if (!contacts.some(contact => contact.id === id)) contacts.push({id, distance, inCone});
    };
    for (const jet of this.trackedAircraft) {
      if (this.isHostileFlight(jet, ent.team) && jet.jammerTimer <= 0) consider(jet.id, jet.x, jet.y, jet.z);
    }
    const boss = this.trackedRaidBoss;
    if (boss?.active && ent.team === 0) {
      for (const turret of boss.turrets) {
        if (turret.alive) consider(turret.id, turret.worldX, turret.worldY + 4, turret.worldZ);
      }
      if (boss.phase === 2 && boss.coreHp > 0) consider('raid-core', boss.x, boss.y + 72, boss.z);
    }
    return contacts.sort((a, b) => a.distance - b.distance);
  }

  private updatePriority(ent: AircraftEntity): void {
    const pinned = ent.pinnedTargetId ? ent.lockIds.indexOf(ent.pinnedTargetId) : -1;
    const index = ent.pinnedTargetId ? pinned : 0;
    ent.lockedTargetId = ent.pinnedTargetId ?? ent.lockIds[0] ?? null;
    ent.lockProgress = ent.lockProgresses[index] ?? 0;
  }

  /**
   * Manually prioritizes a target (target-cycle key or a tapped HUD indicator).
   * A contact outside the cone acts as a steering cue. Only in-cone contacts
   * can occupy a lock slot and start acquiring.
   */
  pinTarget(ent: AircraftEntity, targetId: string): boolean {
    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') return false;
    const contact = this.radarContacts(ent).find(candidate => candidate.id === targetId);
    if (!contact) return false;
    const currentIndex = ent.lockIds.indexOf(targetId);
    if (currentIndex === -1 && contact.inCone) {
      let slot = ent.lockIds.length;
      if (slot >= TARGETING.maxLocks) {
        slot = 0;
        let farDist = -1;
        for (let s = 0; s < ent.lockIds.length; s++) {
          const d = this.lockTargetDistance(ent, ent.lockIds[s]);
          if (d > farDist) {
            farDist = d;
            slot = s;
          }
        }
      }
      ent.lockIds[slot] = targetId;
      ent.lockProgresses[slot] = 0;
      ent.lockGraceTimers[slot] = TARGETING.retentionGraceSec;
    }
    ent.pinnedTargetId = targetId;
    this.updatePriority(ent);
    return true;
  }

  cycleTarget(ent: AircraftEntity, aircraft: readonly AircraftEntity[], raidBoss: RaidBossState | null): void {
    this.trackedAircraft = aircraft;
    this.trackedRaidBoss = raidBoss;
    const candidates = this.radarContacts(ent).filter(contact =>
      contact.inCone || contact.id === ent.pinnedTargetId || ent.lockIds.includes(contact.id)
    );
    if (candidates.length === 0) return;
    const current = ent.pinnedTargetId ?? ent.lockedTargetId;
    const curIdx = candidates.findIndex((c) => c.id === current);
    const next = candidates[(curIdx + 1) % candidates.length];
    this.pinTarget(ent, next.id);
  }

  private applyAircraftDamage(
    victim: AircraftEntity,
    rawDmg: number,
    attacker: AircraftEntity | null,
    attackerName: string,
    weapon: KillFeedItem['weapon'],
    score: [number, number],
    events: CombatEvents
  ): void {
    if (victim.phase !== 'airborne' && victim.phase !== 'stalled') return;
    if (victim.spawnInvuln > 0) return;

    const dmg = victim.shieldTimer > 0 ? rawDmg * 0.2 : rawDmg;
    victim.hp -= dmg;
    victim.hitFlash = 1.0;

    if (victim.isPlayer) events.playerDamaged = true;
    if (attacker?.isPlayer) events.playerHitConfirm = true;

    if (victim.hp <= 0) {
      victim.hp = 0;
      victim.phase = victim.isPlayer ? 'ejected' : 'destroyed';
      victim.ejectTimer = 0;
      victim.chuteVy = 12;
      victim.respawnTimer = 3.5;
      victim.deaths++;
      victim.killedBy = attackerName;
      this.spawnExplosion(victim.x, victim.y, victim.z, 40, 1.35);
      events.explosionNearby = true;

      const scoringTeam: 0 | 1 = attacker ? attacker.team : victim.team === 0 ? 1 : 0;
      score[scoringTeam]++;
      if (attacker) {
        attacker.kills++;
        attacker.streakKills++;
        if (attacker.isPlayer) events.playerGotKill = true;
      }
      if (victim.isPlayer) events.playerEjectedOrDied = true;

      this.killFeed.unshift({
        killer: attackerName,
        killerTeam: scoringTeam,
        victim: victim.callsign,
        victimTeam: victim.team,
        weapon,
        age: 0
      });
      if (this.killFeed.length > 5) this.killFeed.length = 5;
    }
  }

  step(
    aircraft: readonly AircraftEntity[],
    raidBoss: RaidBossState | null,
    score: [number, number],
    dt: number
  ): CombatEvents {
    this.trackedAircraft = aircraft;
    this.trackedRaidBoss = raidBoss;
    const events: CombatEvents = {
      playerFiredGun: false,
      playerFiredMissile: false,
      playerHitConfirm: false,
      playerGotKill: false,
      playerDamaged: false,
      playerDodgedMissile: false,
      playerCounterReady: false,
      playerEjectedOrDied: false,
      lockCompleted: false,
      explosionNearby: false
    };

    const byId = new Map<string, AircraftEntity>();
    for (const a of aircraft) {
      byId.set(a.id, a);
      a.incomingMissileId = null;
      a.incomingRingProgress = 0;

      // Damaged smoke trail when HP < 45%
      if ((a.phase === 'airborne' || a.phase === 'stalled') && a.hp < a.spec.maxHp * 0.45) {
        if (Math.random() < 0.45) {
          this.spawnParticle(
            a.x + (Math.random() - 0.5) * 2,
            a.y,
            a.z + (Math.random() - 0.5) * 2,
            0,
            2,
            0,
            2.4,
            0.7,
            0.22,
            0.24,
            0.28,
            0.75,
            4
          );
        }
      }

      // Autonomous Wingman Drone fires at locked or nearest enemy
      if (a.droneTimer > 0 && a.droneFireTimer <= 0 && (a.phase === 'airborne' || a.phase === 'stalled')) {
        let bestTarget: AircraftEntity | null = null;
        let bestDist = 920;
        for (const e of aircraft) {
          if (e.team === a.team || (e.phase !== 'airborne' && e.phase !== 'stalled')) continue;
          const d = Math.hypot(e.x - a.x, e.y - a.y, e.z - a.z);
          if (d < bestDist) {
            bestDist = d;
            bestTarget = e;
          }
        }
        if (bestTarget) {
          a.droneFireTimer = 0.22;
          const droneX = a.x + Math.cos(a.droneAngle) * 10;
          const droneY = a.y + 4;
          const droneZ = a.z + Math.sin(a.droneAngle) * 10;
          const dx = bestTarget.x - droneX;
          const dy = bestTarget.y - droneY;
          const dz = bestTarget.z - droneZ;
          const len = Math.hypot(dx, dy, dz) || 1;
          for (const b of this.bullets) {
            if (!b.active) {
              b.active = true;
              b.x = droneX;
              b.y = droneY;
              b.z = droneZ;
              b.prevX = droneX;
              b.prevY = droneY;
              b.prevZ = droneZ;
              b.vx = (dx / len) * 950;
              b.vy = (dy / len) * 950;
              b.vz = (dz / len) * 950;
              b.life = 0.95;
              b.ownerId = a.id;
              b.team = a.team;
              b.damage = 5;
              b.isPlayerShot = a.isPlayer;
              break;
            }
          }
        }
      }
    }

    // Age kill feed items
    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      this.killFeed[i].age += dt;
      if (this.killFeed[i].age > 6.5) this.killFeed.splice(i, 1);
    }

    // Staggered multi-lock missile racks
    this.processSalvoQueues(aircraft, events, dt);

    // --- BULLETS (SWEPT SEGMENT COLLISION) ---
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;
      b.prevX = b.x;
      b.prevY = b.y;
      b.prevZ = b.z;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      b.life -= dt;

      if (b.life <= 0) {
        b.active = false;
        continue;
      }

      // Ocean / terrain hit check
      const groundY = getTerrainHeight(b.x, b.z);
      if (b.y <= Math.max(0, groundY)) {
        if (groundY <= 0) this.spawnWaterSplash(b.x, b.z, 4);
        else this.spawnExplosion(b.x, b.y, b.z, 4, 0.35);
        b.active = false;
        continue;
      }

      const attacker = byId.get(b.ownerId) ?? null;

      // Swept check against enemy aircraft
      for (let j = 0; j < aircraft.length; j++) {
        const target = aircraft[j];
        if (target.team === b.team) continue;
        if (target.phase !== 'airborne' && target.phase !== 'stalled') continue;
        const dSq = segmentPointDistanceSq(
          b.prevX,
          b.prevY,
          b.prevZ,
          b.x,
          b.y,
          b.z,
          target.x,
          target.y,
          target.z
        );
        if (dSq <= 9.2 * 9.2) {
          this.applyAircraftDamage(
            target,
            b.damage,
            attacker,
            attacker?.callsign ?? 'DRONE',
            'GUN',
            score,
            events
          );
          this.spawnExplosion(b.x, b.y, b.z, 5, 0.35);
          b.active = false;
          break;
        }
      }

      // Swept check against Raid Boss turrets & reactor core
      if (b.active && raidBoss && raidBoss.active && b.team === 0) {
        let hitRaid = false;
        for (const t of raidBoss.turrets) {
          if (!t.alive) continue;
          const dSq = segmentPointDistanceSq(
            b.prevX,
            b.prevY,
            b.prevZ,
            b.x,
            b.y,
            b.z,
            t.worldX,
            t.worldY + 4,
            t.worldZ
          );
          if (dSq <= 15 * 15) {
            t.hp -= b.damage;
            if (b.isPlayerShot) events.playerHitConfirm = true;
            this.spawnExplosion(b.x, b.y, b.z, 5, 0.4);
            if (t.hp <= 0) {
              t.hp = 0;
              t.alive = false;
              this.spawnExplosion(t.worldX, t.worldY + 6, t.worldZ, 32, 1.2);
              if (attacker) {
                attacker.kills++;
                attacker.streakKills++;
              }
            }
            b.active = false;
            hitRaid = true;
            break;
          }
        }
        if (!hitRaid && raidBoss.phase === 2) {
          const dSq = segmentPointDistanceSq(
            b.prevX,
            b.prevY,
            b.prevZ,
            b.x,
            b.y,
            b.z,
            raidBoss.x,
            raidBoss.y + 72,
            raidBoss.z
          );
          if (dSq <= 26 * 26) {
            raidBoss.coreHp = Math.max(0, raidBoss.coreHp - b.damage);
            raidBoss.hitFlash = 0.8;
            if (b.isPlayerShot) events.playerHitConfirm = true;
            this.spawnExplosion(b.x, b.y, b.z, 6, 0.45);
            b.active = false;
          }
        }
      }
    }

    // --- HOMING MISSILES + TIMED EVASION RINGS ---
    for (let i = 0; i < this.missiles.length; i++) {
      const m = this.missiles[i];
      if (!m.active) continue;
      m.prevX = m.x;
      m.prevY = m.y;
      m.prevZ = m.z;

      let tx = 0;
      let ty = 0;
      let tz = 0;
      let hasTarget = false;
      let targetJet: AircraftEntity | null = null;
      let targetTurret: RaidTurretState | null = null;
      let targetCore = false;

      if (m.targetId) {
        const jet = byId.get(m.targetId);
        if (jet && this.isHostileFlight(jet, m.team) && jet.jammerTimer <= 0) {
          targetJet = jet;
          tx = jet.x;
          ty = jet.y;
          tz = jet.z;
          hasTarget = true;
        } else if (raidBoss?.active && m.team === 0) {
          if (m.targetId === 'raid-core' && raidBoss.phase === 2 && raidBoss.coreHp > 0) {
            targetCore = true;
            tx = raidBoss.x;
            ty = raidBoss.y + 72;
            tz = raidBoss.z;
            hasTarget = true;
          } else {
            const tr = raidBoss.turrets.find((t) => t.id === m.targetId && t.alive);
            if (tr) {
              targetTurret = tr;
              tx = tr.worldX;
              ty = tr.worldY + 4;
              tz = tr.worldZ;
              hasTarget = true;
            }
          }
        }
      }

      // A lost airframe can trigger one reassignment. Jamming breaks guidance
      // entirely and never causes the missile to snap to a second aircraft.
      if (!hasTarget && m.targetId && !m.reassigned) {
        const lost = byId.get(m.targetId);
        const raidTarget = m.targetId === 'raid-core' || raidBoss?.turrets.some(t => t.id === m.targetId);
        if (!raidTarget && (!lost || lost.phase === 'destroyed' || lost.phase === 'ejected')) {
          m.reassigned = true;
          const cand = this.findMissileRetarget(m, byId);
          if (cand) {
            m.targetId = cand.id;
            targetJet = cand;
            tx = cand.x;
            ty = cand.y;
            tz = cand.z;
            hasTarget = true;
          }
        }
      }

      const trackDistance = hasTarget ? Math.hypot(tx - m.x, ty - m.y, tz - m.z) : 0;
      const beyondSeeker = trackDistance > TARGETING.missileRange && !m.ownerId.startsWith('turret');
      if (!hasTarget || beyondSeeker) {
        hasTarget = false;
        m.targetId = null;
        targetJet = null;
        targetTurret = null;
        targetCore = false;
      }
      if (hasTarget) {
        if (targetJet) {
          const t = Math.min(TARGETING.missileLeadSeconds, trackDistance / m.speed * 0.65);
          const forward = forwardFromYawPitch(targetJet.yaw, targetJet.pitch, tmpFwd);
          tx += forward.x * targetJet.speed * t;
          ty += forward.y * targetJet.speed * t;
          tz += forward.z * targetJet.speed * t;
        }
        const dx = tx - m.x;
        const dy = ty - m.y;
        const dz = tz - m.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const turnGain = 1 - Math.exp(-TARGETING.missileTurnGain * dt);
        m.vx += ((dx / dist) * m.speed - m.vx) * turnGain;
        m.vy += ((dy / dist) * m.speed - m.vy) * turnGain;
        m.vz += ((dz / dist) * m.speed - m.vz) * turnGain;
        const nSpd = Math.hypot(m.vx, m.vy, m.vz) || 1;
        m.vx = (m.vx / nSpd) * m.speed;
        m.vy = (m.vy / nSpd) * m.speed;
        m.vz = (m.vz / nSpd) * m.speed;
      }

      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.z += m.vz * dt;
      m.yaw = Math.atan2(m.vx, -m.vz);
      m.pitch = Math.asin(clamp(m.vy / Math.max(1, m.speed), -1, 1));
      m.life -= dt;

      // Smoke plume trail
      m.trailAccum += dt;
      if (m.trailAccum >= 0.025) {
        m.trailAccum = 0;
        this.spawnParticle(m.x, m.y, m.z, 0, 1.5, 0, 1.75, 0.55, 0.88, 0.9, 0.94, 0.85, 2);
      }

      if (m.life <= 0 || m.y <= Math.max(0, getTerrainHeight(m.x, m.z))) {
        this.spawnExplosion(m.x, Math.max(2, m.y), m.z, 12, 0.7);
        m.active = false;
        continue;
      }

      if (targetJet) {
        const dist = Math.hypot(targetJet.x - m.x, targetJet.y - m.y, targetJet.z - m.z);

        // Timed Evasion Ring Calculation within 650m
        if (dist < 650) {
          const ringProgress = clamp(1 - dist / 650, 0.05, 1.0);
          if (ringProgress > targetJet.incomingRingProgress) {
            targetJet.incomingRingProgress = ringProgress;
            targetJet.incomingMissileId = m.id;
          }

          // Successful timed Snap Roll inside convergence window [0.56 .. 0.96]
          if (targetJet.rollTimer > 0 && ringProgress >= 0.56 && ringProgress <= 0.96) {
            m.active = false;
            this.spawnExplosion(m.x, m.y, m.z, 14, 0.65);
            targetJet.incomingMissileId = null;
            targetJet.incomingRingProgress = 0;
            targetJet.evadeCooldown = 0.8;
            targetJet.counterWindowTimer = 3.2;
            if (targetJet.isPlayer) {
              events.playerDodgedMissile = true;
              events.playerCounterReady = true;
            }
            continue;
          }
        }
      }

      // An unguided round can still score a real hit when its straight path
      // crosses an enemy. It never acquires a target or triggers evasion rings.
      const hitAircraft = hasTarget ? (
        targetJet && this.missileHitsAircraft(m, targetJet, 16) ? targetJet : null
      ) : aircraft.find(jet => this.isHostileFlight(jet, m.team) && this.missileHitsAircraft(m, jet, 12));
      if (hitAircraft) {
        const attacker = byId.get(m.ownerId) ?? null;
        this.applyAircraftDamage(
          hitAircraft,
          m.damage,
          attacker,
          attacker?.callsign ?? (m.ownerId.startsWith('turret') ? 'AEGIS CITADEL' : 'HOSTILE'),
          'MSL',
          score,
          events
        );
        this.spawnExplosion(m.x, m.y, m.z, 26, 1.05);
        m.active = false;
        events.explosionNearby = true;
      } else if (targetTurret) {
        const dist = Math.hypot(targetTurret.worldX - m.x, targetTurret.worldY + 4 - m.y, targetTurret.worldZ - m.z);
        if (dist <= 20) {
          targetTurret.hp = Math.max(0, targetTurret.hp - 85);
          if (m.isPlayerShot) events.playerHitConfirm = true;
          this.spawnExplosion(m.x, m.y, m.z, 24, 1.0);
          if (targetTurret.hp <= 0) {
            targetTurret.alive = false;
            this.spawnExplosion(targetTurret.worldX, targetTurret.worldY + 6, targetTurret.worldZ, 34, 1.25);
            const attacker = byId.get(m.ownerId);
            if (attacker) {
              attacker.kills++;
              attacker.streakKills++;
              if (attacker.isPlayer) events.playerGotKill = true;
            }
          }
          m.active = false;
        }
      } else if (targetCore && raidBoss) {
        const dist = Math.hypot(raidBoss.x - m.x, raidBoss.y + 72 - m.y, raidBoss.z - m.z);
        if (dist <= 30) {
          raidBoss.coreHp = Math.max(0, raidBoss.coreHp - 90);
          raidBoss.hitFlash = 1.0;
          if (m.isPlayerShot) events.playerHitConfirm = true;
          this.spawnExplosion(m.x, m.y, m.z, 28, 1.2);
          m.active = false;
        }
      }
    }

    // --- PARTICLE KINEMATICS ---
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }

    return events;
  }

  private missileHitsAircraft(m: MissileEntity, jet: AircraftEntity, radius: number): boolean {
    return segmentPointDistanceSq(m.prevX, m.prevY, m.prevZ, m.x, m.y, m.z, jet.x, jet.y, jet.z) <= radius * radius;
  }
}

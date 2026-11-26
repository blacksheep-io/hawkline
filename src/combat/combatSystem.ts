import { clamp, forwardFromYawPitch, segmentPointDistanceSq, type Vec3 } from '../math';
import type { AircraftEntity } from '../physics/flightPhysics';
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

const tmpFwd: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Manages pooled bullets, homing missiles, particles, target lock-on,
 * timed missile evasion + 3x counter-volley, kill-streak abilities, and Raid boss turrets.
 */
export class CombatSystem {
  readonly bullets: BulletEntity[] = [];
  readonly missiles: MissileEntity[] = [];
  readonly particles: ParticleEntity[] = [];
  readonly killFeed: KillFeedItem[] = [];

  private nextMissileSeq = 1;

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
        trailAccum: 0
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
        b.vx = (tmpFwd.x + (Math.random() - 0.5) * spread) * speed;
        b.vy = (tmpFwd.y + (Math.random() - 0.5) * spread) * speed;
        b.vz = (tmpFwd.z + (Math.random() - 0.5) * spread) * speed;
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

  fireMissile(ent: AircraftEntity, targetId: string | null, forceFreeCount = 0): boolean {
    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') return false;
    if (forceFreeCount === 0 && (ent.missileCooldown > 0 || ent.missiles <= 0)) return false;

    const isCounterSalvo = forceFreeCount > 0 || ent.counterWindowTimer > 0;
    const count = forceFreeCount > 0 ? forceFreeCount : ent.counterWindowTimer > 0 ? 3 : 1;

    if (!isCounterSalvo) {
      ent.missiles--;
      ent.missileCooldown = ent.isBot ? 6.5 : 0.9;
    } else {
      ent.counterWindowTimer = 0;
      ent.missileCooldown = 1.1;
    }

    forwardFromYawPitch(ent.yaw, ent.pitch, tmpFwd);
    const rx = Math.cos(ent.yaw);
    const rz = Math.sin(ent.yaw);
    const mSpeed = ent.speed + 290;

    let launched = 0;
    for (let s = 0; s < count; s++) {
      const lateral = count === 1 ? 0 : (s - 1) * 4.5;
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
          launched++;
          break;
        }
      }
    }
    return launched > 0;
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

  /** Updates lock-on acquisition for an aircraft against enemy jets and Raid turrets. */
  updateTargetLock(
    ent: AircraftEntity,
    aircraft: readonly AircraftEntity[],
    raidBoss: RaidBossState | null,
    dt: number
  ): boolean {
    if (ent.phase !== 'airborne' && ent.phase !== 'stalled') {
      ent.lockedTargetId = null;
      ent.lockProgress = 0;
      return false;
    }

    forwardFromYawPitch(ent.yaw, ent.pitch, tmpFwd);
    let bestId: string | null = null;
    let bestAngle = 0.34; // ~19.5 degree cone

    const consider = (id: string, tx: number, ty: number, tz: number, jammed: boolean) => {
      if (jammed) return;
      const dx = tx - ent.x;
      const dy = ty - ent.y;
      const dz = tz - ent.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 1650 || d < 20) return;
      const dot = clamp((dx * tmpFwd.x + dy * tmpFwd.y + dz * tmpFwd.z) / d, -1, 1);
      const angle = Math.acos(dot);
      if (angle < bestAngle) {
        bestAngle = angle;
        bestId = id;
      }
    };

    for (let i = 0; i < aircraft.length; i++) {
      const other = aircraft[i];
      if (other.team === ent.team) continue;
      if (other.phase !== 'airborne' && other.phase !== 'stalled') continue;
      consider(other.id, other.x, other.y, other.z, other.jammerTimer > 0);
    }

    if (raidBoss && raidBoss.active && ent.team === 0) {
      let aliveTurrets = 0;
      for (const t of raidBoss.turrets) {
        if (!t.alive) continue;
        aliveTurrets++;
        consider(t.id, t.worldX, t.worldY + 4, t.worldZ, false);
      }
      if (raidBoss.phase === 2 || aliveTurrets <= 2) {
        consider('raid-core', raidBoss.x, raidBoss.y + 70, raidBoss.z, false);
      }
    }

    const wasLocked = ent.lockProgress >= 1.0;
    if (bestId && bestId === ent.lockedTargetId) {
      const lockSpeed = ent.spec.id === 'viper' ? 1.55 : 1.35;
      ent.lockProgress = Math.min(1, ent.lockProgress + lockSpeed * dt);
    } else {
      ent.lockedTargetId = bestId;
      ent.lockProgress = bestId ? 0.05 : 0;
    }

    return !wasLocked && ent.lockProgress >= 1.0;
  }

  cycleTarget(ent: AircraftEntity, aircraft: readonly AircraftEntity[], raidBoss: RaidBossState | null): void {
    const candidates: Array<{ id: string; dist: number }> = [];
    for (const other of aircraft) {
      if (other.team === ent.team) continue;
      if (other.phase !== 'airborne' && other.phase !== 'stalled') continue;
      if (other.jammerTimer > 0) continue;
      const d = Math.hypot(other.x - ent.x, other.y - ent.y, other.z - ent.z);
      if (d < 2400) candidates.push({ id: other.id, dist: d });
    }
    if (raidBoss && raidBoss.active && ent.team === 0) {
      for (const t of raidBoss.turrets) {
        if (t.alive) {
          candidates.push({
            id: t.id,
            dist: Math.hypot(t.worldX - ent.x, t.worldY - ent.y, t.worldZ - ent.z)
          });
        }
      }
      if (raidBoss.phase === 2) {
        candidates.push({
          id: 'raid-core',
          dist: Math.hypot(raidBoss.x - ent.x, raidBoss.y + 70 - ent.y, raidBoss.z - ent.z)
        });
      }
    }
    if (candidates.length === 0) return;
    candidates.sort((a, b) => a.dist - b.dist);
    const curIdx = candidates.findIndex((c) => c.id === ent.lockedTargetId);
    const next = candidates[(curIdx + 1) % candidates.length];
    ent.lockedTargetId = next.id;
    ent.lockProgress = 0.25;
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
        if (jet && (jet.phase === 'airborne' || jet.phase === 'stalled') && jet.jammerTimer <= 0) {
          targetJet = jet;
          tx = jet.x;
          ty = jet.y;
          tz = jet.z;
          hasTarget = true;
        } else if (raidBoss && raidBoss.active) {
          if (m.targetId === 'raid-core' && raidBoss.phase === 2) {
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

      if (hasTarget) {
        const dx = tx - m.x;
        const dy = ty - m.y;
        const dz = tz - m.z;
        const dist = Math.hypot(dx, dy, dz) || 1;
        const turnGain = Math.min(1, 2.75 * dt);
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

        // Direct impact check via swept segment
        const hitDistSq = segmentPointDistanceSq(
          m.prevX,
          m.prevY,
          m.prevZ,
          m.x,
          m.y,
          m.z,
          targetJet.x,
          targetJet.y,
          targetJet.z
        );
        if (hitDistSq <= 16 * 16) {
          const attacker = byId.get(m.ownerId) ?? null;
          this.applyAircraftDamage(
            targetJet,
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
        }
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
}

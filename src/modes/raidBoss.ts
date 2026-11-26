import type { AircraftEntity } from '../physics/flightPhysics';
import type { CombatSystem, RaidBossState } from '../combat/combatSystem';
import { clamp, wrapAngle } from '../math';

export function createRaidBoss(): RaidBossState {
  const bx = 180;
  const bz = -1850;
  return {
    active: true,
    x: bx,
    y: 0,
    z: bz,
    yaw: Math.PI * 0.5,
    phase: 1,
    coreHp: 1100,
    coreMaxHp: 1100,
    hitFlash: 0,
    missileCooldown: 3.5,
    turrets: [
      { id: 'turret-nw', localX: -36, localY: 22, localZ: -55, worldX: 0, worldY: 22, worldZ: 0, hp: 220, maxHp: 220, alive: true, fireCooldown: 1.5, yaw: 0 },
      { id: 'turret-ne', localX: 36, localY: 22, localZ: -55, worldX: 0, worldY: 22, worldZ: 0, hp: 220, maxHp: 220, alive: true, fireCooldown: 2.3, yaw: 0 },
      { id: 'turret-sw', localX: -36, localY: 22, localZ: 55, worldX: 0, worldY: 22, worldZ: 0, hp: 220, maxHp: 220, alive: true, fireCooldown: 3.0, yaw: 0 },
      { id: 'turret-se', localX: 36, localY: 22, localZ: 55, worldX: 0, worldY: 22, worldZ: 0, hp: 220, maxHp: 220, alive: true, fireCooldown: 1.9, yaw: 0 }
    ]
  };
}

/**
 * Updates AEGIS CITADEL movement along northern bay, turret world positions,
 * phase transitions (Phase 1 turrets -> Phase 2 core), and defensive flak/SAM fire.
 */
export function stepRaidBoss(
  boss: RaidBossState,
  player: AircraftEntity,
  combat: CombatSystem,
  timeSec: number,
  dt: number
): void {
  if (!boss.active) return;

  boss.hitFlash = Math.max(0, boss.hitFlash - dt * 3.0);

  // Slow patrol figure/arc in northern bay
  const patrolCenterX = 0;
  const patrolCenterZ = -1750;
  boss.x = patrolCenterX + Math.sin(timeSec * 0.045) * 480;
  boss.z = patrolCenterZ + Math.cos(timeSec * 0.045) * 180;
  boss.yaw = Math.atan2(Math.cos(timeSec * 0.045) * 480, -Math.sin(timeSec * 0.045) * 180);

  const cy = Math.cos(boss.yaw);
  const sy = Math.sin(boss.yaw);

  let aliveTurrets = 0;
  for (const t of boss.turrets) {
    t.worldX = boss.x + t.localX * cy + t.localZ * sy;
    t.worldY = t.localY;
    t.worldZ = boss.z - t.localX * sy + t.localZ * cy;

    if (!t.alive) continue;
    aliveTurrets++;

    const dx = player.x - t.worldX;
    const dy = player.y - t.worldY;
    const dz = player.z - t.worldZ;
    const dist = Math.hypot(dx, dy, dz);
    t.yaw = wrapAngle(Math.atan2(dx, -dz));

    if (dist < 1650 && (player.phase === 'airborne' || player.phase === 'stalled')) {
      t.fireCooldown -= dt;
      if (t.fireCooldown <= 0) {
        t.fireCooldown = boss.phase === 2 ? 2.4 : 3.2;
        if (Math.random() < 0.45 && dist > 320) {
          combat.fireTurretMissile(t, player.id, player.x, player.y, player.z);
        } else {
          // Burst of glowing AA flak tracers
          const spd = 620;
          const len = dist || 1;
          for (const b of combat.bullets) {
            if (!b.active) {
              b.active = true;
              b.x = t.worldX;
              b.y = t.worldY + 6;
              b.z = t.worldZ;
              b.prevX = b.x;
              b.prevY = b.y;
              b.prevZ = b.z;
              b.vx = ((dx / len) + (Math.random() - 0.5) * 0.08) * spd;
              b.vy = ((dy / len) + (Math.random() - 0.5) * 0.08) * spd;
              b.vz = ((dz / len) + (Math.random() - 0.5) * 0.08) * spd;
              b.life = 1.6;
              b.ownerId = t.id;
              b.team = 1;
              b.damage = 7;
              b.isPlayerShot = false;
              break;
            }
          }
        }
      }
    }
  }

  // Transition to Phase 2 when at least 2 outer turrets are destroyed
  if (boss.phase === 1 && aliveTurrets <= 2) {
    boss.phase = 2;
    combat.spawnExplosion(boss.x, 45, boss.z, 36, 1.4);
  }

  if (boss.phase === 2 && boss.coreHp <= 0) {
    boss.active = false;
    combat.spawnExplosion(boss.x, 48, boss.z, 70, 2.2);
  }

  void clamp;
}

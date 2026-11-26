import type { ColliderBox } from '../environment/worldStructures';
import { clamp, forwardFromYawPitch, sphereIntersectsAABB, wrapAngle } from '../math';
import type { AircraftEntity, PilotInput } from '../physics/flightPhysics';
import { getTerrainHeight } from '../terrain/worldTerrain';
import type { CombatSystem } from '../combat/combatSystem';

export type AiDifficulty = 'recruit' | 'veteran' | 'ace';

/**
 * Tactical finite-state AI pilot sharing exact flight & combat rules with the player.
 */
export function computeAiPilotInput(
  bot: AircraftEntity,
  aircraft: readonly AircraftEntity[],
  colliders: readonly ColliderBox[],
  combat: CombatSystem,
  difficulty: AiDifficulty,
  combatEnabled: boolean,
  dt: number
): PilotInput {
  const input: PilotInput = {
    steerX: 0,
    steerY: 0,
    boost: false,
    snapRoll: false,
    fireCannon: false,
    fireMissile: false,
    eject: false
  };

  if (bot.phase !== 'airborne' && bot.phase !== 'stalled') {
    if (bot.phase === 'carrier_ready' || bot.phase === 'carrier_roll') {
      input.boost = true;
      input.steerY = 0.35;
    }
    return input;
  }

  // Difficulty multipliers (never cheat physics — adjust reaction, aim lead, and evasion timing)
  const aimPrecision = difficulty === 'ace' ? 0.95 : difficulty === 'veteran' ? 0.65 : 0.35;
  const engageRange = difficulty === 'ace' ? 1150 : difficulty === 'veteran' ? 920 : 720;
  const evadeChance = difficulty === 'ace' ? 0.85 : difficulty === 'veteran' ? 0.45 : 0.12;

  bot.aiRollCooldown = Math.max(0, bot.aiRollCooldown - dt);
  bot.aiRetargetTimer -= dt;

  // 1. Incoming missile evasion (EVADE state)
  if (bot.incomingMissileId && bot.incomingRingProgress > 0.62 && bot.aiRollCooldown <= 0) {
    bot.aiState = 'evade';
    bot.aiRollCooldown = difficulty === 'ace' ? 4.2 : 7.0;
    if (Math.random() < evadeChance) {
      input.snapRoll = true;
    }
    input.steerX = bot.aiPersonality === 'cautious' ? -1 : 1;
    input.boost = true;
    return input;
  }

  // 2. Terrain & structure forward whisker avoidance (TERRAIN_AVOID state)
  const fwd = forwardFromYawPitch(bot.yaw, bot.pitch);
  const probe1Dist = bot.speed * 0.9;
  const probe2Dist = bot.speed * 1.7;
  const p1x = bot.x + fwd.x * probe1Dist;
  const p1z = bot.z + fwd.z * probe1Dist;
  const p2x = bot.x + fwd.x * probe2Dist;
  const p2z = bot.z + fwd.z * probe2Dist;
  const groundAhead = Math.max(
    0,
    getTerrainHeight(bot.x, bot.z),
    getTerrainHeight(p1x, p1z),
    getTerrainHeight(p2x, p2z)
  );

  let colliderAhead = false;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (sphereIntersectsAABB(p1x, bot.y, p1z, 26, c.minX, c.minY, c.minZ, c.maxX, c.maxY, c.maxZ)) {
      colliderAhead = true;
      break;
    }
  }

  if (bot.y < groundAhead + 58 || colliderAhead) {
    bot.aiState = 'terrain_avoid';
    input.steerY = 1.0;
    // Check left vs right terrain clearance to bank away from cliffs
    const leftY = getTerrainHeight(bot.x - Math.cos(bot.yaw) * 140, bot.z - Math.sin(bot.yaw) * 140);
    const rightY = getTerrainHeight(bot.x + Math.cos(bot.yaw) * 140, bot.z + Math.sin(bot.yaw) * 140);
    input.steerX = leftY < rightY ? -0.75 : 0.75;
    input.boost = bot.speed < bot.spec.stallSpeed * 1.2;
    return input;
  }

  // Altitude ceiling & map boundary containment
  if (bot.y > 540) {
    input.steerY = -0.6;
  }
  if (Math.hypot(bot.x, bot.z) > 2900) {
    const centerYaw = Math.atan2(-bot.x, bot.z);
    const err = wrapAngle(centerYaw - bot.yaw);
    input.steerX = clamp(err * 2.4, -1, 1);
    return input;
  }

  // 3. Retreat / defensive break-off when critically damaged
  if (bot.hp < bot.spec.maxHp * 0.24 && bot.aiPersonality === 'cautious') {
    bot.aiState = 'retreat';
    bot.aiPatrolAngle += dt * 0.7;
    input.steerX = Math.sin(bot.aiPatrolAngle) * 0.85;
    input.steerY = bot.y < 240 ? 0.5 : -0.15;
    input.boost = bot.boostFuel > 0.35;
    return input;
  }

  // 4. Target selection
  let target: AircraftEntity | null = null;
  if (bot.aiTargetId) {
    const found = aircraft.find((a) => a.id === bot.aiTargetId);
    if (found && (found.phase === 'airborne' || found.phase === 'stalled') && found.jammerTimer <= 0) {
      target = found;
    }
  }

  if (!target || bot.aiRetargetTimer <= 0) {
    bot.aiRetargetTimer = 1.4;
    let bestScore = Infinity;
    for (const e of aircraft) {
      if (e.team === bot.team || (e.phase !== 'airborne' && e.phase !== 'stalled')) continue;
      if (e.jammerTimer > 0) continue;
      const d = Math.hypot(e.x - bot.x, e.y - bot.y, e.z - bot.z);
      // Interceptors favor damaged/close targets; Wingmen prioritize threats near player
      const score = d + (e.hp / e.spec.maxHp) * 260;
      if (score < bestScore) {
        bestScore = score;
        target = e;
      }
    }
    bot.aiTargetId = target ? target.id : null;
  }

  if (!target || !combatEnabled) {
    bot.aiState = 'patrol';
    bot.aiPatrolAngle += dt * 0.35;
    input.steerX = Math.sin(bot.aiPatrolAngle) * 0.45;
    input.steerY = bot.y < 180 ? 0.35 : bot.y > 320 ? -0.35 : 0;
    return input;
  }

  // 5. Pursue & Attack with lead prediction
  const dx = target.x - bot.x;
  const dy = target.y - bot.y;
  const dz = target.z - bot.z;
  const horiz = Math.hypot(dx, dz) || 1;
  const dist = Math.hypot(horiz, dy);

  const leadTime = clamp((dist / 850) * aimPrecision, 0, 0.9);
  const tFwd = forwardFromYawPitch(target.yaw, target.pitch);
  const aimX = target.x + tFwd.x * target.speed * leadTime;
  const aimY = target.y + tFwd.y * target.speed * leadTime;
  const aimZ = target.z + tFwd.z * target.speed * leadTime;

  const adx = aimX - bot.x;
  const ady = aimY - bot.y;
  const adz = aimZ - bot.z;
  const aHoriz = Math.hypot(adx, adz) || 1;

  // Note: yaw=0 -> -Z, so target yaw is atan2(adx, -adz)
  const desiredYaw = Math.atan2(adx, -adz);
  const yawErr = wrapAngle(desiredYaw - bot.yaw);
  const desiredPitch = clamp(Math.atan2(ady, aHoriz), -0.62, 0.62);
  const pitchErr = desiredPitch - bot.pitch;

  input.steerX = clamp(yawErr * 2.5, -1, 1);
  input.steerY = clamp(pitchErr * 3.0, -1, 1);
  input.boost = dist > 1100 && bot.boostFuel > 0.45 && bot.aiPersonality !== 'cautious';

  if (Math.abs(yawErr) < 0.22 && dist < engageRange) {
    bot.aiState = 'attack';
    if (Math.abs(yawErr) < 0.11 && Math.abs(pitchErr) < 0.14) {
      combat.fireCannon(bot, 2.0 - aimPrecision);
    }
    if (
      Math.abs(yawErr) < 0.22 &&
      dist > 260 &&
      dist < 1350 &&
      bot.missileCooldown <= 0 &&
      Math.random() < (difficulty === 'ace' ? 0.12 : 0.04)
    ) {
      combat.fireMissile(bot, target.id);
    }
  } else {
    bot.aiState = 'pursue';
  }

  return input;
}

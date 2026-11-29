import type { BulletEntity, KillFeedItem, MissileEntity, ParticleEntity } from '../combat/combatSystem';
import type { AircraftEntity } from '../physics/flightPhysics';

// Send only the state needed to draw a remote aircraft and drive its cockpit instruments.
export function sampleAircraft(jet: AircraftEntity) {
  const tenth = (n: number) => Math.round(n * 10) / 10;
  const hundredth = (n: number) => Math.round(n * 100) / 100;
  return {
    id: jet.id, callsign: jet.callsign, team: jet.team, specIndex: jet.spec.index, liveryIndex: jet.liveryIndex, isBot: jet.isBot,
    phase: jet.phase, x: tenth(jet.x), y: tenth(jet.y), z: tenth(jet.z),
    yaw: hundredth(jet.yaw), pitch: hundredth(jet.pitch), roll: hundredth(jet.roll), speed: tenth(jet.speed),
    boosting: jet.boosting, boostFuel: hundredth(jet.boostFuel), gearDeployed: hundredth(jet.gearDeployed),
    throttleCharge: hundredth(jet.throttleCharge), hp: Math.ceil(jet.hp), ammo: jet.ammo, missiles: jet.missiles,
    kills: jet.kills, deaths: jet.deaths, streakKills: jet.streakKills, slotCooldowns: jet.slotCooldowns,
    counterWindowTimer: tenth(jet.counterWindowTimer), cannonReloadTimer: tenth(jet.cannonReloadTimer),
    missileReloadTimer: tenth(jet.missileReloadTimer), shieldTimer: tenth(jet.shieldTimer),
    droneTimer: tenth(jet.droneTimer), droneAngle: hundredth(jet.droneAngle), hitFlash: hundredth(jet.hitFlash),
    lockedTargetId: jet.lockedTargetId, lockProgress: hundredth(jet.lockProgress), killedBy: jet.killedBy,
    incomingMissileId: jet.incomingMissileId, incomingRingProgress: hundredth(jet.incomingRingProgress)
  };
}

// Full radar data travels only to the pilot it belongs to.
export function sampleRadar(jet: AircraftEntity) {
  return {
    lockIds: jet.lockIds, lockProgresses: jet.lockProgresses.map(progress => Math.floor(progress * 100) / 100),
    lockGraceTimers: jet.lockGraceTimers, pinnedTargetId: jet.pinnedTargetId,
    missileCooldown: jet.missileCooldown, salvoQueue: jet.salvoQueue
  };
}

export interface RoomFrame {
  type: 'snapshot';
  players: ReturnType<typeof sampleAircraft>[];
  score: [number, number];
  timeRemaining: number;
  complete: boolean;
  feed: KillFeedItem[];
  bullets: Pick<BulletEntity, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'team'>[];
  missiles: Pick<MissileEntity, 'id' | 'ownerId' | 'targetId' | 'x' | 'y' | 'z' | 'yaw' | 'pitch'>[];
  particles: Pick<ParticleEntity, 'x' | 'y' | 'z' | 'size' | 'r' | 'g' | 'b' | 'a'>[];
  radar?: ReturnType<typeof sampleRadar>;
}

import { AIRCRAFT_SPECS, type AircraftSpec } from '../aircraft/aircraftConfig';
import { AIRFRAME_MOUNTS } from '../aircraft/airframeMounts';
import type { ColliderBox } from '../environment/worldStructures';
import { CARRIER_DECK_Y, CARRIER_ORIGIN } from '../environment/worldStructures';
import { clamp, composeAircraftModelMat4, createMat4, forwardFromYawPitch, sphereIntersectsAABB, wrapAngle } from '../math';
import { getTerrainHeight } from '../terrain/worldTerrain';

export type AssistMode = 'easy' | 'auto' | 'expert';
export type FlightPhase =
  | 'carrier_ready'
  | 'carrier_roll'
  | 'airborne'
  | 'stalled'
  | 'ejected'
  | 'destroyed';

export interface PilotInput {
  steerX: number; // -1 (left) .. +1 (right)
  steerY: number; // -1 (down/dive) .. +1 (up/climb)
  boost: boolean;
  snapRoll: boolean;
  fireCannon: boolean;
  fireMissile: boolean;
  missileHeld?: boolean;
  fireMultiMissile?: boolean;
  eject: boolean;
}

export interface ContrailNode {
  lx: number;
  ly: number;
  lz: number;
  rx: number;
  ry: number;
  rz: number;
  age: number;
}

export interface AircraftEntity {
  id: string;
  callsign: string;
  team: 0 | 1; // 0 = Blue (Player side), 1 = Red (Hostile)
  isPlayer: boolean;
  isBot: boolean;
  spec: AircraftSpec;
  liveryIndex: number;

  // Spatial kinematics (plus prev state for fixed-timestep render interpolation)
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;

  yaw: number;
  pitch: number;
  roll: number;
  prevYaw: number;
  prevPitch: number;
  prevRoll: number;

  yawRate: number;
  pitchRate: number;
  speed: number;
  boostFuel: number;
  boosting: boolean;
  gearDeployed: number; // 1 = extended, 0 = retracted
  throttleCharge: number; // 0..1 carrier launch charge

  phase: FlightPhase;
  respawnTimer: number;
  spawnInvuln: number;

  // Advanced maneuvers
  rollTimer: number;
  rollDir: number;
  rollCooldown: number;
  flipHoldTime: number;
  flipDir: number; // +1 backflip, -1 frontflip, 0 none
  flipProgress: number;

  // Ejection parachute state
  ejectTimer: number;
  chuteVy: number;
  killedBy: string;

  // Combat & weapons
  hp: number;
  ammo: number;
  cannonReloadTimer: number; // > 0 when 5s reload in progress
  cannonCooldown: number;
  missiles: number;
  missileCooldown: number;
  missileReloadTimer: number;

  // Multi-lock radar acquisition (see combat/targetingConfig.ts for balance values).
  // lockIds/lockProgresses/lockGraceTimers are parallel arrays, one entry per lock slot.
  lockIds: string[];
  lockProgresses: number[]; // 0..1 per slot
  lockGraceTimers: number[]; // seconds remaining outside the cone per slot
  pinnedTargetId: string | null; // manual priority target (cycle key / HUD tap)
  salvoQueue: string[]; // targets awaiting staggered multi-lock missile launch
  salvoTimer: number; // countdown to next staggered launch
  // lockedTargetId/lockProgress mirror the priority slot for HUD, audio and netcode.
  lockedTargetId: string | null;
  lockProgress: number; // 0..1
  hitFlash: number;

  // Timed missile evasion & counterattack
  incomingMissileId: string | null;
  incomingRingProgress: number; // 0..1 (1 = impact; [0.68..0.94] = dodge window)
  evadeCooldown: number;
  counterWindowTimer: number; // > 0 => next missile shot is free 3x salvo

  // Kill streaks (2 slots)
  streakKills: number;
  shieldTimer: number;
  jammerTimer: number;
  repairTimer: number;
  droneTimer: number;
  droneAngle: number;
  droneFireTimer: number;
  slotCooldowns: [number, number];

  // Match score
  kills: number;
  deaths: number;

  // Contrail history ring
  trails: ContrailNode[];
  trailSampleTimer: number;

  // AI state fields
  aiState: 'patrol' | 'pursue' | 'attack' | 'evade' | 'retreat' | 'terrain_avoid';
  aiPersonality: 'aggressive' | 'cautious' | 'interceptor' | 'wingman';
  aiTargetId: string | null;
  aiRetargetTimer: number;
  aiRollCooldown: number;
  aiPatrolAngle: number;
}

export interface FlightStepEvents {
  tookOff: boolean;
  stalledNow: boolean;
  startedSnapRoll: boolean;
  startedFlip: boolean;
  crashed: boolean;
  ejected: boolean;
  reloadedCannon: boolean;
}

export function createAircraftEntity(opts: {
  id: string;
  callsign: string;
  team: 0 | 1;
  isPlayer: boolean;
  isBot: boolean;
  specIndex: number;
  liveryIndex?: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  onCarrier?: boolean;
  personality?: AircraftEntity['aiPersonality'];
}): AircraftEntity {
  const spec = AIRCRAFT_SPECS[opts.specIndex] ?? AIRCRAFT_SPECS[0];
  const onCarrier = Boolean(opts.onCarrier);
  return {
    id: opts.id,
    callsign: opts.callsign,
    team: opts.team,
    isPlayer: opts.isPlayer,
    isBot: opts.isBot,
    spec,
    liveryIndex: opts.liveryIndex ?? 0,

    x: opts.x,
    y: opts.y,
    z: opts.z,
    prevX: opts.x,
    prevY: opts.y,
    prevZ: opts.z,

    yaw: opts.yaw,
    pitch: 0,
    roll: 0,
    prevYaw: opts.yaw,
    prevPitch: 0,
    prevRoll: 0,

    yawRate: 0,
    pitchRate: 0,
    speed: onCarrier ? 0 : spec.baseSpeed,
    boostFuel: 1,
    boosting: false,
    gearDeployed: onCarrier ? 1 : 0,
    throttleCharge: 0,

    phase: onCarrier ? 'carrier_ready' : 'airborne',
    respawnTimer: 0,
    spawnInvuln: onCarrier ? 0 : 2.5,

    rollTimer: 0,
    rollDir: 1,
    rollCooldown: 0,
    flipHoldTime: 0,
    flipDir: 0,
    flipProgress: 0,

    ejectTimer: 0,
    chuteVy: -18,
    killedBy: '',

    hp: spec.maxHp,
    ammo: spec.maxAmmo,
    cannonReloadTimer: 0,
    cannonCooldown: 0,
    missiles: spec.maxMissiles,
    missileCooldown: 0,
    missileReloadTimer: 0,

    lockIds: [],
    lockProgresses: [],
    lockGraceTimers: [],
    pinnedTargetId: null,
    salvoQueue: [],
    salvoTimer: 0,

    lockedTargetId: null,
    lockProgress: 0,
    hitFlash: 0,

    incomingMissileId: null,
    incomingRingProgress: 0,
    evadeCooldown: 0,
    counterWindowTimer: 0,

    streakKills: 0,
    shieldTimer: 0,
    jammerTimer: 0,
    repairTimer: 0,
    droneTimer: 0,
    droneAngle: 0,
    droneFireTimer: 0,
    slotCooldowns: [0, 0],

    kills: 0,
    deaths: 0,

    trails: [],
    trailSampleTimer: 0,

    aiState: 'patrol',
    aiPersonality: opts.personality ?? 'aggressive',
    aiTargetId: null,
    aiRetargetTimer: 0,
    aiRollCooldown: 1.5,
    aiPatrolAngle: Math.random() * Math.PI * 2
  };
}

/**
 * Places an aircraft onto the CVN-07 carrier catapult deck or airborne spawn lane.
 */
export function placeAircraftForSpawn(
  ent: AircraftEntity,
  onCarrier: boolean,
  offsetSlot = 0
): void {
  const { spec } = ent;
  ent.hp = spec.maxHp;
  ent.ammo = spec.maxAmmo;
  ent.cannonReloadTimer = 0;
  ent.cannonCooldown = 0;
  ent.missiles = spec.maxMissiles;
  ent.missileCooldown = 0;
  ent.missileReloadTimer = 0;
  ent.boostFuel = 1;
  ent.boosting = false;
  ent.lockIds.length = 0;
  ent.lockProgresses.length = 0;
  ent.lockGraceTimers.length = 0;
  ent.pinnedTargetId = null;
  ent.salvoQueue.length = 0;
  ent.salvoTimer = 0;
  ent.lockedTargetId = null;
  ent.lockProgress = 0;
  ent.hitFlash = 0;
  ent.rollTimer = 0;
  ent.rollCooldown = 0;
  ent.flipDir = 0;
  ent.flipProgress = 0;
  ent.flipHoldTime = 0;
  ent.counterWindowTimer = 0;
  ent.incomingMissileId = null;
  ent.incomingRingProgress = 0;
  ent.trails.length = 0;
  ent.killedBy = '';
  ent.yawRate = 0;
  ent.pitchRate = 0;

  if (onCarrier) {
    ent.x = CARRIER_ORIGIN.x + offsetSlot * 16;
    ent.y = CARRIER_DECK_Y + 1.9;
    ent.z = CARRIER_ORIGIN.z + 75;
    ent.yaw = 0; // Facing -Z along runway
    ent.pitch = 0;
    ent.roll = 0;
    ent.speed = 0;
    ent.gearDeployed = 1;
    ent.throttleCharge = 0;
    ent.phase = 'carrier_ready';
    ent.spawnInvuln = 0;
  } else {
    const laneX = ((offsetSlot % 5) - 2) * 320;
    ent.x = laneX;
    ent.y = 190 + (offsetSlot % 3) * 35;
    ent.z = ent.team === 0 ? 900 : -1950;
    ent.yaw = ent.team === 0 ? 0 : Math.PI;
    ent.pitch = 0;
    ent.roll = 0;
    ent.speed = spec.baseSpeed;
    ent.gearDeployed = 0;
    ent.throttleCharge = 1;
    ent.phase = 'airborne';
    ent.spawnInvuln = 2.5;
  }

  ent.prevX = ent.x;
  ent.prevY = ent.y;
  ent.prevZ = ent.z;
  ent.prevYaw = ent.yaw;
  ent.prevPitch = ent.pitch;
  ent.prevRoll = ent.roll;
}

const tmpFwd = { x: 0, y: 0, z: 0 };
const trailMatrix = createMat4();

export function stepContrails(ent: AircraftEntity, dt: number): void {
  // Age wingtip contrail nodes
  for (let i = ent.trails.length - 1; i >= 0; i--) {
    ent.trails[i].age += dt;
    if (ent.trails[i].age > 0.95) {
      ent.trails.splice(i, 1);
    }
  }
  if (ent.phase !== 'airborne' && ent.phase !== 'stalled') return;
  // Keep a live endpoint on each wing, freezing a pair into the trail every 35 ms.
  ent.trailSampleTimer += dt;
  if (!ent.trails.length || ent.trailSampleTimer >= 0.035) {
    ent.trailSampleTimer %= 0.035;
    ent.trails.push({ lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, age: 0 });
  }
  const { tipX, tipZ } = AIRFRAME_MOUNTS[ent.spec.id];
  const m = composeAircraftModelMat4(ent, ent.yaw, ent.pitch, ent.roll, 1, 1, 1, trailMatrix);
  const node = ent.trails[ent.trails.length - 1];
  node.lx = ent.x + m[8] * tipZ - m[0] * tipX;
  node.ly = ent.y + m[9] * tipZ - m[1] * tipX;
  node.lz = ent.z + m[10] * tipZ - m[2] * tipX;
  node.rx = ent.x + m[8] * tipZ + m[0] * tipX;
  node.ry = ent.y + m[9] * tipZ + m[1] * tipX;
  node.rz = ent.z + m[10] * tipZ + m[2] * tipX;
  node.age = 0;
}

/**
 * Advances one fixed-timestep physics step (`dt = 1/60`) for a single aircraft.
 * Shared identically by Player and AI bots.
 */
export function stepAircraftPhysics(
  ent: AircraftEntity,
  input: PilotInput,
  assist: AssistMode,
  colliders: readonly ColliderBox[],
  dt: number
): FlightStepEvents {
  const ev: FlightStepEvents = {
    tookOff: false,
    stalledNow: false,
    startedSnapRoll: false,
    startedFlip: false,
    crashed: false,
    ejected: false,
    reloadedCannon: false
  };

  // Snapshot previous state for smooth render interpolation
  ent.prevX = ent.x;
  ent.prevY = ent.y;
  ent.prevZ = ent.z;
  ent.prevYaw = ent.yaw;
  ent.prevPitch = ent.pitch;
  ent.prevRoll = ent.roll;

  // Timers shared while alive
  ent.cannonCooldown = Math.max(0, ent.cannonCooldown - dt);
  ent.missileCooldown = Math.max(0, ent.missileCooldown - dt);
  ent.rollCooldown = Math.max(0, ent.rollCooldown - dt);
  ent.evadeCooldown = Math.max(0, ent.evadeCooldown - dt);
  ent.spawnInvuln = Math.max(0, ent.spawnInvuln - dt);
  ent.hitFlash = Math.max(0, ent.hitFlash - dt * 3.0);
  ent.counterWindowTimer = Math.max(0, ent.counterWindowTimer - dt);
  ent.shieldTimer = Math.max(0, ent.shieldTimer - dt);
  ent.jammerTimer = Math.max(0, ent.jammerTimer - dt);
  ent.slotCooldowns[0] = Math.max(0, ent.slotCooldowns[0] - dt);
  ent.slotCooldowns[1] = Math.max(0, ent.slotCooldowns[1] - dt);

  if (ent.repairTimer > 0) {
    ent.repairTimer = Math.max(0, ent.repairTimer - dt);
    ent.hp = Math.min(ent.spec.maxHp, ent.hp + 16 * dt);
  }
  if (ent.droneTimer > 0) {
    ent.droneTimer = Math.max(0, ent.droneTimer - dt);
    ent.droneAngle += dt * 2.8;
    ent.droneFireTimer = Math.max(0, ent.droneFireTimer - dt);
  }

  // Cannon depletion -> 5 second full reload (no continuous regen exploit)
  if (ent.cannonReloadTimer > 0) {
    ent.cannonReloadTimer -= dt;
    if (ent.cannonReloadTimer <= 0) {
      ent.cannonReloadTimer = 0;
      ent.ammo = ent.spec.maxAmmo;
      ev.reloadedCannon = true;
    }
  } else if (ent.ammo <= 0) {
    ent.cannonReloadTimer = 5.0;
  }

  // Missile reload cooldown (8s per missile when below capacity)
  if (ent.missiles < ent.spec.maxMissiles) {
    ent.missileReloadTimer += dt;
    if (ent.missileReloadTimer >= 8.0) {
      ent.missileReloadTimer = 0;
      ent.missiles++;
    }
  } else {
    ent.missileReloadTimer = 0;
  }

  if (ent.phase !== 'airborne' && ent.phase !== 'stalled') stepContrails(ent, dt);

  if (ent.phase === 'destroyed') {
    ent.respawnTimer -= dt;
    return ev;
  }

  // Parachute ejection simulation
  if (ent.phase === 'ejected') {
    ent.ejectTimer += dt;
    ent.chuteVy = Math.min(-6, ent.chuteVy + 14 * dt);
    ent.y += ent.chuteVy * dt;
    ent.x += Math.sin(ent.ejectTimer * 1.4) * 5 * dt;
    ent.z += Math.cos(ent.ejectTimer * 1.1) * 4 * dt;
    const floorY = Math.max(1.0, getTerrainHeight(ent.x, ent.z) + 1.0);
    if (ent.y <= floorY) ent.y = floorY;
    ent.respawnTimer -= dt;
    return ev;
  }

  // Manual Eject trigger while airborne
  if (input.eject && (ent.phase === 'airborne' || ent.phase === 'stalled')) {
    ent.phase = 'ejected';
    ent.ejectTimer = 0;
    ent.chuteVy = 12;
    ent.respawnTimer = 3.2;
    ent.killedBy = 'EJECTED';
    ev.ejected = true;
    return ev;
  }

  const spec = ent.spec;

  // --- CARRIER TAKE-OFF SEQUENCE ---
  if (ent.phase === 'carrier_ready') {
    ent.gearDeployed = 1;
    if (input.boost) {
      ent.throttleCharge = Math.min(1, ent.throttleCharge + dt * 1.35);
      ent.boosting = true;
      if (ent.throttleCharge >= 1) {
        ent.phase = 'carrier_roll';
        ent.speed = 65;
      }
    } else {
      ent.throttleCharge = Math.max(0, ent.throttleCharge - dt * 0.8);
      ent.boosting = false;
    }
    return ev;
  }

  if (ent.phase === 'carrier_roll') {
    ent.boosting = true;
    ent.speed = Math.min(spec.baseSpeed * 1.05, ent.speed + 150 * dt);
    // Slight deck steering allowed, mostly straight runway launch
    ent.yaw = wrapAngle(ent.yaw + input.steerX * 0.25 * dt);
    ent.z -= Math.cos(ent.yaw) * ent.speed * dt;
    ent.x += Math.sin(ent.yaw) * ent.speed * dt;
    ent.y = CARRIER_DECK_Y + 1.9;

    const pastBow = ent.z < CARRIER_ORIGIN.z - 108;
    if (pastBow || (ent.speed > 165 && input.steerY > 0.2)) {
      ent.phase = 'airborne';
      ent.pitch = Math.max(0.18, ent.pitch + 0.14);
      ent.speed = Math.max(ent.speed, spec.baseSpeed * 0.88);
      ev.tookOff = true;
    }
    return ev;
  }

  // Retract landing gear smoothly after take-off
  if (ent.gearDeployed > 0) {
    ent.gearDeployed = Math.max(0, ent.gearDeployed - dt * 1.5);
  }

  // --- AIRBORNE FLIGHT SIMULATION ---
  // Assist mode tuning
  const turnMult = assist === 'easy' ? 0.84 : assist === 'expert' ? 1.15 : 1.0;
  const pitchReturn = assist === 'easy' ? 1.65 : assist === 'auto' ? 0.68 : 0.08;
  const maxPitch = assist === 'expert' ? 1.18 : 0.82;

  // Snap Roll trigger
  if (input.snapRoll && ent.rollTimer <= 0 && ent.rollCooldown <= 0 && ent.flipDir === 0) {
    ent.rollTimer = 0.56;
    ent.rollCooldown = 3.5;
    ent.rollDir = input.steerX >= 0 ? 1 : -1;
    ev.startedSnapRoll = true;
  }

  // Flip maneuver detection (hold full climb for backflip, or full dive with height > 120 for frontflip)
  if (ent.flipDir !== 0) {
    const flipSpeed = 4.8;
    ent.flipProgress += flipSpeed * dt;
    ent.pitch += ent.flipDir * flipSpeed * dt;
    // Backflip trades airspeed for rapid 180/360 reversal
    if (ent.flipDir > 0) {
      ent.speed = Math.max(spec.stallSpeed * 0.92, ent.speed - 55 * dt);
    }
    if (ent.flipProgress >= Math.PI * 2) {
      ent.flipDir = 0;
      ent.flipProgress = 0;
      ent.pitch = clamp(wrapAngle(ent.pitch), -maxPitch, maxPitch);
    }
  } else {
    if (Math.abs(input.steerY) > 0.92 && ent.rollTimer <= 0) {
      ent.flipHoldTime += dt;
      if (ent.flipHoldTime > 0.85) {
        if (input.steerY > 0.92) {
          ent.flipDir = 1; // Backflip
          ent.flipProgress = 0;
          ent.flipHoldTime = 0;
          ev.startedFlip = true;
        } else if (input.steerY < -0.92 && ent.y > getTerrainHeight(ent.x, ent.z) + 125) {
          ent.flipDir = -1; // Frontflip (needs altitude clearance)
          ent.flipProgress = 0;
          ent.flipHoldTime = 0;
          ev.startedFlip = true;
        }
      }
    } else {
      ent.flipHoldTime = 0;
    }

    // Standard angular rates with inertia
    const authority = ent.phase === 'stalled' ? 0.45 : clamp(ent.speed / spec.baseSpeed, 0.55, 1.18);
    const targetYawRate = input.steerX * spec.turnRate * turnMult * authority;
    ent.yawRate += (targetYawRate - ent.yawRate) * Math.min(1, dt * 8.5);
    ent.yaw = wrapAngle(ent.yaw + ent.yawRate * dt);

    const targetPitchRate = input.steerY * spec.pitchRate * authority;
    ent.pitchRate += (targetPitchRate - ent.pitchRate) * Math.min(1, dt * 9.0);

    if (ent.phase === 'stalled') {
      // Aerodynamic nose drop during stall
      ent.pitch = clamp(ent.pitch - 0.58 * dt + ent.pitchRate * 0.35 * dt, -0.95, 0.65);
    } else if (Math.abs(input.steerY) > 0.05) {
      ent.pitch = clamp(ent.pitch + ent.pitchRate * dt, -maxPitch, maxPitch);
    } else {
      ent.pitch -= ent.pitch * Math.min(1, pitchReturn * dt);
    }
  }

  // Bank roll dynamics (snap roll vs natural turn banking)
  if (ent.rollTimer > 0) {
    ent.rollTimer -= dt;
    ent.roll += ent.rollDir * ((Math.PI * 2) / 0.56) * dt;
    if (ent.rollTimer <= 0) {
      ent.roll = wrapAngle(ent.roll);
    }
  } else {
    const targetRoll = clamp(ent.yawRate * 0.62, -1.15, 1.15);
    ent.roll += (targetRoll - ent.roll) * Math.min(1, dt * 7.5);
  }

  // Throttle, afterburner boost, gravity energy coupling & drag
  const canBoost = input.boost && ent.boostFuel > 0.02;
  ent.boosting = canBoost;
  if (canBoost) {
    ent.boostFuel = Math.max(0, ent.boostFuel - 0.24 * dt);
  } else {
    ent.boostFuel = Math.min(1, ent.boostFuel + 0.13 * dt);
  }

  const targetSpeed =
    spec.baseSpeed * (canBoost ? spec.boostMult : 1.0) * (1 - 0.32 * Math.sin(ent.pitch));
  const accelRate = canBoost ? 2.1 : 1.15;
  ent.speed += (targetSpeed - ent.speed) * Math.min(1, accelRate * dt);

  // Stall state detection & recovery
  if (ent.speed < spec.stallSpeed * 0.9 && !canBoost) {
    if (ent.phase !== 'stalled') {
      ent.phase = 'stalled';
      ev.stalledNow = true;
    }
  } else if (ent.phase === 'stalled' && ent.speed >= spec.stallSpeed * 1.06) {
    ent.phase = 'airborne';
  }

  // Easy-assist soft sea/terrain floor cushion (unless diving hard to eject)
  if (assist === 'easy' && input.steerY >= -0.75) {
    const groundBelow = Math.max(0, getTerrainHeight(ent.x, ent.z));
    const safeAlt = groundBelow + 32;
    if (ent.y < safeAlt && ent.pitch < 0.08) {
      ent.pitch += (0.22 - ent.pitch) * Math.min(1, dt * 4.5);
    }
  }

  // Integrate position using forward vector + subtle gravity/lift balance
  forwardFromYawPitch(ent.yaw, ent.pitch, tmpFwd);
  const liftRatio = clamp(ent.speed / (spec.stallSpeed * 0.95), 0.35, 1.0);
  const gravitySink = (1.0 - liftRatio) * 24;

  ent.x += tmpFwd.x * ent.speed * dt;
  ent.y += (tmpFwd.y * ent.speed - gravitySink) * dt;
  ent.z += tmpFwd.z * ent.speed * dt;

  // Ceiling cap
  if (ent.y > 950) {
    ent.y = 950;
    ent.pitch = Math.min(ent.pitch, -0.02);
  }

  // Soft combat zone boundary steer-back (4400m radius)
  const radial = Math.hypot(ent.x, ent.z);
  if (radial > 4400) {
    // Forward is (sin(yaw), 0, -cos(yaw)), so desired yaw toward center (-x, -z) is atan2(-x, z)
    const targetYaw = Math.atan2(-ent.x, ent.z);
    const diff = wrapAngle(targetYaw - ent.yaw);
    ent.yaw = wrapAngle(ent.yaw + clamp(diff * 2.2, -1.2, 1.2) * dt);
  }

  stepContrails(ent, dt);

  // --- SHARED HEIGHTFIELD + STRUCTURE COLLISION ---
  const terrainY = getTerrainHeight(ent.x, ent.z);
  const floorHeight = Math.max(0, terrainY);
  const hitOceanOrTerrain = ent.y <= floorHeight + 2.8;

  let hitStructure = false;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (sphereIntersectsAABB(ent.x, ent.y, ent.z, 3.0, b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ)) {
      hitStructure = true;
      break;
    }
  }

  if (hitOceanOrTerrain || hitStructure) {
    // Check if player intentionally held dive near ground -> eject into parachute!
    if (ent.isPlayer && input.steerY < -0.75 && !hitStructure) {
      ent.phase = 'ejected';
      ent.y = floorHeight + 22;
      ent.ejectTimer = 0;
      ent.chuteVy = 14;
      ent.respawnTimer = 3.0;
      ent.killedBy = 'EJECTED';
      ev.ejected = true;
    } else {
      ent.hp = 0;
      ent.phase = 'destroyed';
      ent.respawnTimer = 3.5;
      ent.deaths++;
      ent.killedBy = hitStructure ? 'STRUCTURE IMPACT' : terrainY > 1 ? 'TERRAIN IMPACT' : 'OCEAN IMPACT';
      ev.crashed = true;
    }
  }

  return ev;
}

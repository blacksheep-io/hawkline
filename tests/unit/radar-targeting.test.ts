import { describe, expect, it } from 'vitest';
import { CombatSystem } from '../../src/combat/combatSystem';
import { TARGETING } from '../../src/combat/targetingConfig';
import { createAircraftEntity, type AircraftEntity } from '../../src/physics/flightPhysics';

const dt = 1 / 60;

function aircraft(id: string, z: number, x = 0, team: 0 | 1 = 1): AircraftEntity {
  const jet = createAircraftEntity({
    id, callsign: id, team, isPlayer: team === 0, isBot: team === 1,
    specIndex: 0, x, y: 380, z, yaw: 0
  });
  jet.spawnInvuln = 0;
  jet.speed = 0;
  return jet;
}

function setup(...targets: AircraftEntity[]) {
  const combat = new CombatSystem();
  const player = aircraft('pilot', 0, 0, 0);
  const aircraftInPlay = [player, ...targets];
  const score: [number, number] = [0, 0];
  const radarTick = (seconds = dt) => combat.updateTargetLock(player, aircraftInPlay, null, seconds);
  const step = (seconds = dt) => combat.step(aircraftInPlay, null, score, seconds);
  const missiles = () => combat.missiles.filter(m => m.active);
  return { combat, player, aircraftInPlay, radarTick, step, missiles };
}

describe('radar acquisition', () => {
  it('acquires a hostile in 0.8 seconds and excludes friendlies and out-of-cone contacts', () => {
    const near = aircraft('near', -500, 100);
    const { player, radarTick } = setup(
      aircraft('friendly', -100, 0, 0), aircraft('behind', 500), aircraft('off-axis', -500, 230), near
    );
    for (let frame = 0; frame < 47; frame++) expect(radarTick().completed).toBe(0);
    expect(player.lockIds).toEqual(['near']);
    expect(player.lockProgress).toBeGreaterThan(0.97);
    expect(player.lockProgress).toBeLessThan(1);
    expect(radarTick().completed).toBe(1);
    expect(player.lockProgress).toBe(1);
    expect(radarTick().completed).toBe(0);
  });

  it('fills four slots by distance and admits a substantially nearer threat through hysteresis', () => {
    const close = aircraft('closing', -1550);
    const first = aircraft('first', -470);
    const second = aircraft('second', -630);
    const { combat, player, radarTick, aircraftInPlay } = setup(
      aircraft('fourth', -910), aircraft('third', -740), second, first, close, aircraft('fifth', -1100), second
    );
    expect(radarTick(TARGETING.lockDurationSec).completed).toBe(4);
    expect(player.lockIds).toEqual(['first', 'second', 'third', 'fourth']);
    close.z = -420;
    expect(radarTick().lost).toBe(1);
    expect(player.lockedTargetId).toBe('closing');
    expect(player.lockIds).toEqual(['closing', 'first', 'second', 'third']);
    expect(combat.pinTarget(player, 'second')).toBe(true);
    radarTick();
    expect(player.lockedTargetId).toBe('second');
    combat.cycleTarget(player, aircraftInPlay, null);
    expect(player.lockedTargetId).toBe('third');
  });

  it('retains a completed lock for one second outside the cone and clears range or invalid status immediately', () => {
    const target = aircraft('contact', -500);
    const { combat, player, radarTick } = setup(target);
    radarTick(TARGETING.lockDurationSec);
    player.yaw = 0.65;
    expect(radarTick(0.8).lost).toBe(0);
    expect(player.lockProgress).toBe(1);
    expect(radarTick(0.2).lost).toBe(1);
    expect(player.lockedTargetId).toBeNull();
    expect(combat.pinTarget(player, target.id)).toBe(true);
    expect(player.lockedTargetId).toBe(target.id);
    expect(player.lockIds).toHaveLength(0);
    expect(player.lockProgress).toBe(0);
    player.yaw = 0;
    target.z = -1495;
    radarTick(TARGETING.lockDurationSec);
    expect(player.lockProgress).toBe(1);
    expect(combat.hasLaunchReadyLock(player)).toBe(false);
    target.z = -1505;
    expect(radarTick().lost).toBe(1);
    target.z = -600;
    radarTick(TARGETING.lockDurationSec);
    target.jammerTimer = 2;
    expect(radarTick().lost).toBe(1);
    target.jammerTimer = 0;
    radarTick(TARGETING.lockDurationSec);
    target.phase = 'destroyed';
    expect(radarTick().lost).toBe(1);
    expect(player.lockIds).toHaveLength(0);
  });

  it('assists an acquired contact modestly without snapping the cannon onto it', () => {
    const target = aircraft('contact', -500, 42);
    const { combat, player, radarTick } = setup(target);
    radarTick(TARGETING.lockDurationSec);
    expect(combat.fireCannon(player, 0)).toBe(true);
    const shell = combat.bullets.find(b => b.active)!;
    const yaw = Math.atan2(shell.vx, -shell.vz);
    expect(yaw).toBeGreaterThan(0);
    expect(yaw).toBeLessThan(TARGETING.gunAssist.maxDeviationRad);
    expect(yaw).toBeLessThan(Math.atan2(target.x, -target.z) / 2);
    target.phase = 'destroyed';
    player.cannonCooldown = 0;
    expect(combat.fireCannon(player, 0)).toBe(true);
    const second = combat.bullets.filter(b => b.active)[1];
    expect(second.vx).toBe(0);
  });
});

describe('missile release and guidance', () => {
  it('launches one guided missile on a quick tap and honours manual priority', () => {
    const { combat, player, radarTick, missiles } = setup(aircraft('near', -600), aircraft('pin', -900, 70));
    radarTick(TARGETING.lockDurationSec);
    expect(combat.pinTarget(player, 'pin')).toBe(true);
    const ammo = player.missiles;
    expect(combat.fireMissileSalvo(player, false)).toBe(true);
    expect(missiles().map(m => m.targetId)).toEqual(['pin']);
    expect(player.salvoQueue).toHaveLength(0);
    expect(player.missiles).toBe(ammo - 1);
    expect(combat.fireMissileSalvo(player, false)).toBe(false);
  });

  it('staggers a multi-lock release and spends exactly one round per valid launch', () => {
    const invalid = aircraft('invalid', -730);
    const { combat, player, radarTick, step, missiles } = setup(
      aircraft('first', -620), invalid, aircraft('third', -825, 10), aircraft('fourth', -900, 40)
    );
    radarTick(TARGETING.lockDurationSec);
    player.missiles = 3;
    expect(combat.fireMissileSalvo(player)).toBe(true);
    expect(missiles().map(m => m.targetId)).toEqual(['first']);
    expect(player.missiles).toBe(2);
    expect(player.salvoQueue).toEqual(['invalid', 'third']);
    expect(step(0.11).playerFiredMissile).toBe(false);
    invalid.z = -1300;
    radarTick();
    expect(step(0.01).playerFiredMissile).toBe(false);
    expect(step().playerFiredMissile).toBe(true);
    expect(player.missiles).toBe(1);
    expect(missiles().map(m => m.targetId)).toEqual(['first', 'third']);
    expect(player.salvoQueue).toHaveLength(0);
  });

  it('launches four unique guided rounds when ammunition covers every lock', () => {
    const targets = [
      aircraft('first', -620), aircraft('second', -720, -56),
      aircraft('third', -825, 58), aircraft('fourth', -900, 40)
    ];
    const { combat, player, radarTick, step, missiles } = setup(...targets);
    radarTick(TARGETING.lockDurationSec);
    const ammo = player.missiles;
    expect(combat.fireMissileSalvo(player)).toBe(true);
    for (let expected = 2; expected <= 4; expected++) {
      expect(step(TARGETING.salvoStaggerSec).playerFiredMissile).toBe(true);
      expect(missiles()).toHaveLength(expected);
    }
    expect(missiles().map(m => m.targetId)).toEqual(targets.map(jet => jet.id));
    expect(player.missiles).toBe(ammo - 4);
  });

  it('can launch the existing free evasion counter at zero ammunition and preserves counters if the pool is full', () => {
    const combat = new CombatSystem(1, 3);
    const player = aircraft('pilot', 0, 0, 0);
    player.counterWindowTimer = 2;
    player.missiles = 0;
    player.missileCooldown = 0.3;
    expect(combat.fireMissileSalvo(player)).toBe(true);
    expect(player.missiles).toBe(0);
    expect(player.counterWindowTimer).toBe(0);
    expect(combat.missiles.filter(m => m.active)).toHaveLength(3);
    player.counterWindowTimer = 1;
    expect(combat.fireMissileSalvo(player)).toBe(false);
    expect(player.counterWindowTimer).toBe(1);
  });

  it('steers smoothly toward a moving lock and applies damage on a real swept impact', () => {
    const target = aircraft('crossing', -465, 45);
    target.yaw = Math.PI / 2;
    target.speed = 39;
    const { combat, player, radarTick, step, missiles } = setup(target);
    radarTick(TARGETING.lockDurationSec);
    expect(combat.fireMissileSalvo(player, false)).toBe(true);
    const missile = missiles()[0];
    expect(missile.vx).toBe(0);
    step();
    expect(missile.vx).toBeGreaterThan(0);
    expect(missile.vx).toBeLessThan(15);
    let confirmed = false;
    for (let frame = 0; frame < 180 && missile.active; frame++) {
      target.x += target.speed * dt;
      confirmed ||= step().playerHitConfirm;
    }
    expect(confirmed).toBe(true);
    expect(target.hp).toBe(target.spec.maxHp - 46);
    expect(missile.active).toBe(false);
  });

  it('reassigns a missile once while avoiding contacts already assigned to its salvo', () => {
    const primary = aircraft('primary', -440);
    const reserved = aircraft('reserved', -500, 15);
    const fallback = aircraft('fallback', -550, -10);
    const { combat, player, radarTick, step, missiles } = setup(primary, reserved, fallback);
    radarTick(TARGETING.lockDurationSec);
    player.missiles = 2;
    expect(combat.fireMissileSalvo(player)).toBe(true);
    const seeker = missiles()[0];
    primary.phase = 'destroyed';
    step();
    expect(seeker.targetId).toBe('fallback');
    expect(seeker.reassigned).toBe(true);
    fallback.phase = 'destroyed';
    step();
    expect(seeker.targetId).toBeNull();
    expect(seeker.reassigned).toBe(true);
    expect(player.salvoQueue).toEqual(['reserved']);
  });

  it('fires straight with no lock and hits only contacts in the unguided path', () => {
    const target = aircraft('near', -140);
    const nearby = aircraft('beside', -130, 50);
    const { combat, player, step, missiles } = setup(target, nearby);
    expect(combat.fireMissileSalvo(player)).toBe(true);
    const rocket = missiles()[0];
    expect(rocket.targetId).toBeNull();
    step();
    expect(rocket.vx).toBe(0);
    expect(rocket.vy).toBe(0);
    for (let frame = 0; frame < 60 && rocket.active; frame++) step();
    expect(target.hp).toBe(target.spec.maxHp - 46);
    expect(nearby.hp).toBe(nearby.spec.maxHp);
  });
});

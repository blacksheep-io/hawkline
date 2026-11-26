import { describe, expect, it } from 'vitest';
import { CombatSystem } from '../../src/combat/combatSystem';
import { createRaidBoss, stepRaidBoss } from '../../src/modes/raidBoss';
import {
  createAircraftEntity,
  placeAircraftForSpawn,
  stepAircraftPhysics
} from '../../src/physics/flightPhysics';
import { getTerrainHeight } from '../../src/terrain/worldTerrain';

describe('Flight Physics & Combat Rules', () => {
  const idleInput = {
    steerX: 0,
    steerY: 0,
    boost: false,
    snapRoll: false,
    fireCannon: false,
    fireMissile: false,
    eject: false
  };

  it('executes full carrier launch sequence and retracts landing gear', () => {
    const jet = createAircraftEntity({
      id: 'p1',
      callsign: 'HAWK-01',
      team: 0,
      isPlayer: true,
      isBot: false,
      specIndex: 0,
      x: 0,
      y: 16,
      z: -185,
      yaw: 0,
      onCarrier: true
    });
    expect(jet.phase).toBe('carrier_ready');
    expect(jet.gearDeployed).toBe(1);

    // Hold boost until catapult launch and airborne lift-off
    let tookOff = false;
    for (let i = 0; i < 240; i++) {
      const ev = stepAircraftPhysics(jet, { ...idleInput, boost: true, steerY: 0.4 }, 'auto', [], 1 / 60);
      if (ev.tookOff) tookOff = true;
    }
    expect(tookOff).toBe(true);
    expect(jet.phase).toBe('airborne');
    expect(jet.gearDeployed).toBe(0);
    expect(jet.y).toBeGreaterThan(25);
  });

  it('cannon depletes to 0 and triggers a 5-second reload (no infinite trickle)', () => {
    const combat = new CombatSystem();
    const jet = createAircraftEntity({
      id: 'p1',
      callsign: 'HAWK-01',
      team: 0,
      isPlayer: true,
      isBot: false,
      specIndex: 0,
      x: 0,
      y: 250,
      z: 0,
      yaw: 0,
      onCarrier: false
    });
    jet.ammo = 2;
    expect(combat.fireCannon(jet)).toBe(true);
    jet.cannonCooldown = 0;
    expect(combat.fireCannon(jet)).toBe(true);
    expect(jet.ammo).toBe(0);
    expect(jet.cannonReloadTimer).toBe(5.0);
    expect(combat.fireCannon(jet)).toBe(false);

    // Simulate 5.1 seconds -> full 300 rounds restored
    for (let i = 0; i < 310; i++) {
      stepAircraftPhysics(jet, idleInput, 'auto', [], 1 / 60);
    }
    expect(jet.cannonReloadTimer).toBe(0);
    expect(jet.ammo).toBe(300);
  });

  it('does NOT grant blanket bullet immunity during snap roll', () => {
    const combat = new CombatSystem();
    const attacker = createAircraftEntity({
      id: 'att',
      callsign: 'RED-1',
      team: 1,
      isPlayer: false,
      isBot: false,
      specIndex: 0,
      x: 0,
      y: 200,
      z: 100,
      yaw: 0
    });
    const defender = createAircraftEntity({
      id: 'def',
      callsign: 'HAWK-01',
      team: 0,
      isPlayer: true,
      isBot: false,
      specIndex: 0,
      x: 0,
      y: 200,
      z: 80,
      yaw: 0
    });
    defender.spawnInvuln = 0;
    defender.rollTimer = 0.4; // Rolling!

    expect(combat.fireCannon(attacker)).toBe(true);
    const score: [number, number] = [0, 0];
    for (let i = 0; i < 5; i++) {
      combat.step([attacker, defender], null, score, 1 / 60);
    }
    expect(defender.hp).toBeLessThan(defender.spec.maxHp);
  });

  it('timed snap roll during convergence ring window evades missile and opens 3x counter salvo', () => {
    const combat = new CombatSystem();
    const player = createAircraftEntity({
      id: 'p1',
      callsign: 'HAWK-01',
      team: 0,
      isPlayer: true,
      isBot: false,
      specIndex: 0,
      x: 0,
      y: 250,
      z: 0,
      yaw: 0
    });
    player.spawnInvuln = 0;

    // Place incoming missile inside the [0.56 .. 0.96] ring convergence window (dist ~ 180m < 650m)
    const m = combat.missiles[0];
    m.active = true;
    m.id = 'm-test';
    m.x = 0;
    m.y = 250;
    m.z = 180;
    m.prevX = 0;
    m.prevY = 250;
    m.prevZ = 180;
    m.speed = 240;
    m.vx = 0;
    m.vy = 0;
    m.vz = -240;
    m.life = 4;
    m.ownerId = 'enemy';
    m.team = 1;
    m.targetId = player.id;

    player.rollTimer = 0.45;
    const score: [number, number] = [0, 0];
    const events = combat.step([player], null, score, 1 / 60);
    expect(events.playerDodgedMissile).toBe(true);
    expect(events.playerCounterReady).toBe(true);
    expect(player.counterWindowTimer).toBeGreaterThan(2.5);

    // Firing missile during counter window launches 3 missiles at zero ammo cost!
    const beforeMissiles = player.missiles;
    expect(combat.fireMissile(player, null)).toBe(true);
    expect(player.missiles).toBe(beforeMissiles);
    const activeMissiles = combat.missiles.filter((x) => x.active).length;
    expect(activeMissiles).toBe(3);
  });

  it('detects collision consistently with shared terrain heightfield', () => {
    const tx = 1950;
    const tz = 150;
    const groundY = getTerrainHeight(tx, tz);
    const jet = createAircraftEntity({
      id: 'p1',
      callsign: 'HAWK-01',
      team: 0,
      isPlayer: false,
      isBot: false,
      specIndex: 0,
      x: tx,
      y: Math.max(10, groundY + 1),
      z: tz,
      yaw: 0
    });
    const ev = stepAircraftPhysics(jet, idleInput, 'expert', [], 1 / 60);
    expect(ev.crashed).toBe(true);
    expect(jet.phase).toBe('destroyed');
  });

  it('Raid Boss transitions from Phase 1 to Phase 2 when outer turrets fall', () => {
    const boss = createRaidBoss();
    const combat = new CombatSystem();
    const player = createAircraftEntity({
      id: 'p1',
      callsign: 'HAWK-01',
      team: 0,
      isPlayer: true,
      isBot: false,
      specIndex: 0,
      x: 0,
      y: 200,
      z: 0,
      yaw: 0
    });
    placeAircraftForSpawn(player, false, 0);
    expect(boss.phase).toBe(1);
    boss.turrets[0].alive = false;
    boss.turrets[1].alive = false;
    stepRaidBoss(boss, player, combat, 10, 1 / 60);
    expect(boss.phase).toBe(2);
  });
});

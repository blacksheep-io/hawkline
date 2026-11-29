import { describe, expect, it } from 'vitest';
import { CombatSystem } from '../../src/combat/combatSystem';
import { BREAKWATER_TIME, BreakwaterSortie } from '../../src/modes/breakwater';
import { createAircraftEntity } from '../../src/physics/flightPhysics';

const dt = 1 / 60;
function setup() {
  const player = createAircraftEntity({
    id: 'pilot', callsign: 'HAWK', team: 0, isPlayer: true, isBot: false,
    specIndex: 0, x: 0, y: 150, z: 0, yaw: 0, onCarrier: true
  });
  const aircraft = [player];
  const sortie = new BreakwaterSortie();
  const combat = new CombatSystem();
  const step = (seconds = dt) => sortie.update(player, aircraft, combat.killFeed, seconds);
  return { player, aircraft, sortie, combat, step };
}

describe('Breakwater Run', () => {
  it('waits for launch and confirms both authored contacts against actual combat events', () => {
    const { player, aircraft, sortie, combat, step } = setup();
    expect(step(60)).toBeNull();
    expect(sortie.remaining).toBe(BREAKWATER_TIME);
    expect(aircraft).toHaveLength(1);
    player.phase = 'airborne';
    step();
    const score: [number, number] = [0, 0];
    for (const weapon of ['GUN', 'MSL'] as const) {
      const contact = sortie.activeContact!;
      expect(contact.callsign).toBe(weapon === 'GUN' ? 'TERN' : 'ROOK');
      player.x = contact.x;
      player.y = contact.y;
      player.z = contact.z + 60;
      contact.hp = 1;
      if (weapon === 'GUN') expect(combat.fireCannon(player, 0)).toBe(true);
      else expect(combat.fireMissile(player, contact.id)).toBe(true);
      for (let frame = 0; frame < 60 && sortie.activeContact; frame++) {
        combat.step(aircraft, null, score, dt);
        expect(step()).toBeNull();
      }
      expect(sortie.activeContact).toBeNull();
      expect(aircraft).toEqual([player]);
      if (weapon === 'GUN') expect(step(2)).toBeNull();
    }
    expect(step(2)).toBe(true);
    expect(sortie.status).toBe('clear');
    expect(sortie.reports.map(({ callsign, weapon }) => [callsign, weapon]))
      .toEqual([['TERN', 'GUN'], ['ROOK', 'MSL']]);
    expect(player.kills).toBe(2);
    expect(score).toEqual([2, 0]);
  });

  it('replaces an uncredited crash and ends when the airborne clock expires', () => {
    const { player, sortie, step } = setup();
    player.phase = 'airborne';
    step();
    const crashed = sortie.activeContact!;
    crashed.phase = 'destroyed';
    step();
    expect(sortie.reports).toHaveLength(0);
    step(2);
    expect(sortie.activeContact?.callsign).toBe(crashed.callsign);
    expect(sortie.activeContact?.id).not.toBe(crashed.id);
    expect(step(BREAKWATER_TIME)).toBe(false);
    expect(sortie.status).toBe('expired');
    expect(sortie.remaining).toBe(0);
  });

  it('holds the ejection shot before loss and gives a replay its own clock and log', () => {
    const { player, sortie, step } = setup();
    player.phase = 'airborne';
    step();
    player.phase = 'ejected';
    player.respawnTimer = 1;
    expect(step()).toBeNull();
    player.respawnTimer = 0;
    expect(step()).toBe(false);
    expect(sortie.status).toBe('lost');
    const replay = new BreakwaterSortie();
    expect(replay.status).toBe('on-deck');
    expect(replay.elapsed).toBe(0);
    expect(replay.reports).toEqual([]);
  });
});

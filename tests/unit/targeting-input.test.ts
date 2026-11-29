import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TARGETING } from '../../src/combat/targetingConfig';
import { InputManager } from '../../src/input/inputManager';

describe('missile fire controls', () => {
  let input: InputManager;
  let now: number;
  let padButton: boolean;
  let padConnected: boolean;

  beforeEach(() => {
    input = new InputManager();
    now = 100;
    padButton = false;
    padConnected = false;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('navigator', {
      getGamepads: () => padConnected ? [{
        index: 0, connected: true, axes: [0, 0],
        buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 5 && padButton }))
      }] : []
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps gun fire continuous while charging and launches once on missile release', () => {
    input.setTouchButton('cannon', true);
    input.setTouchButton('missile', true);
    expect(input.poll().pilot).toMatchObject({ fireCannon: true, missileHeld: true, fireMissile: false });
    now += TARGETING.salvoHoldSec * 1000 + 10;
    expect(input.salvoArmed).toBe(true);
    expect(input.poll().pilot).toMatchObject({ fireCannon: true, fireMissile: false });
    input.setTouchButton('missile', false);
    expect(input.poll().pilot).toMatchObject({ fireCannon: true, missileHeld: false, fireMissile: true, fireMultiMissile: true });
    expect(input.poll().pilot.fireMissile).toBe(false);
  });

  it('preserves a quick tap between polls as one standard launch', () => {
    input.setTouchButton('missile', true);
    input.setTouchButton('missile', false);
    expect(input.poll().pilot).toMatchObject({ missileHeld: false, fireMissile: true, fireMultiMissile: false });
  });

  it('discards touch cancellation and focus loss without firing', () => {
    input.setTouchButton('missile', true);
    input.setTouchButton('missile', false, true);
    expect(input.poll().pilot.fireMissile).toBe(false);
    input.setTouchButton('missile', true);
    input.resetAll();
    input.setTouchButton('missile', false);
    expect(input.poll().pilot).toMatchObject({ missileHeld: false, fireMissile: false });
  });

  it('waits for both holders to release and treats a gamepad disconnect as cancellation', () => {
    padConnected = padButton = true;
    input.poll();
    input.setTouchButton('missile', true);
    input.setTouchButton('missile', false);
    now += TARGETING.salvoHoldSec * 1000 + 10;
    expect(input.poll().pilot).toMatchObject({ missileHeld: true, fireMissile: false });
    padButton = false;
    expect(input.poll().pilot).toMatchObject({ missileHeld: false, fireMissile: true, fireMultiMissile: true });
    padButton = true;
    expect(input.poll().pilot.missileHeld).toBe(true);
    padConnected = false;
    expect(input.poll().pilot).toMatchObject({ missileHeld: false, fireMissile: false });
  });
});

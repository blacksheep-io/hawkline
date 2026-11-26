import { describe, expect, it } from 'vitest';
import { getPilotRank, validateAndMigrateProfile } from '../../src/persistence/saveStore';

describe('Save Migration & Validation', () => {
  it('migrates legacy localStorage.hawk format cleanly without losing unlocks or invert setting', () => {
    const legacy = {
      xp: 420,
      lv: 4,
      m: 980,
      jet: 1,
      own: [1, 1, 0],
      day: 'Thu Nov 26 2026',
      inv: 1
    };
    const migrated = validateAndMigrateProfile(null, legacy);
    expect(migrated.version).toBe(2);
    expect(migrated.xp).toBe(420);
    expect(migrated.level).toBe(4);
    expect(migrated.credits).toBe(980);
    expect(migrated.selectedJet).toBe(1);
    expect(migrated.ownedJets).toEqual([true, true, false]);
    expect(migrated.firstWinDate).toBe('Thu Nov 26 2026');
    expect(migrated.settings.invertY).toBe(true);
  });

  it('sanitizes malformed/out-of-range V2 payloads safely', () => {
    const corrupted = {
      callsign: '   <script>alert(1)</script>   ',
      xp: -9999,
      level: 'NaN',
      credits: Infinity,
      selectedJet: 99,
      ownedJets: [false, false, false],
      streakSlots: ['invalid', 'hacked'],
      settings: {
        assistMode: 'godmode',
        masterVol: 99,
        quality: 'ultra-8k'
      }
    };
    const safe = validateAndMigrateProfile(corrupted, null);
    expect(safe.xp).toBe(0);
    expect(safe.level).toBe(1);
    expect(safe.credits).toBe(0);
    expect(safe.selectedJet).toBe(0);
    expect(safe.ownedJets[0]).toBe(true);
    expect(safe.streakSlots).toEqual(['shield', 'drone']);
    expect(safe.settings.assistMode).toBe('auto');
    expect(safe.settings.masterVol).toBe(1); // 99 is clamped to max 1.0
    expect(safe.settings.quality).toBe('auto');
    expect(safe.callsign).not.toContain('<');
  });

  it('computes pilot military ranks accurately', () => {
    expect(getPilotRank(1).title).toBe('CADET');
    expect(getPilotRank(5).title).toBe('WINGMAN');
    expect(getPilotRank(12).title).toBe('SQUADRON ACE');
    expect(getPilotRank(20).title).toBe('HAWK LEGEND');
  });
});

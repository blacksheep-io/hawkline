import { AIRCRAFT_SPECS } from '../aircraft/aircraftConfig';
import type { AiDifficulty } from '../ai/aiPilot';
import type { CameraMode } from '../camera/cameraController';
import type { StreakId } from '../combat/combatSystem';
import { DEFAULT_KEY_BINDINGS, type KeyBindings } from '../input/inputManager';
import type { AssistMode } from '../physics/flightPhysics';
import type { QualityPreset, WeatherPreset } from '../renderer';

export interface MatchRecord {
  timestamp: string;
  mode: string;
  aircraft: string;
  kills: number;
  deaths: number;
  won: boolean;
  xpEarned: number;
  creditsEarned: number;
}

export interface DailyMissionState {
  dateKey: string;
  type: 'kills' | 'dodges' | 'wins';
  description: string;
  target: number;
  progress: number;
  rewardCredits: number;
  rewardXp: number;
  claimed: boolean;
}

export interface HawklineSettings {
  assistMode: AssistMode;
  invertY: boolean;
  startView: CameraMode;
  quality: QualityPreset;
  targetFps: 30 | 60;
  weather: WeatherPreset;
  difficulty: AiDifficulty;
  mouseFlight: boolean;
  sensitivity: number;
  masterVol: number;
  musicVol: number;
  sfxVol: number;
  muted: boolean;
  bindings: KeyBindings;
}

export interface HawklineProfileV2 {
  version: 2;
  callsign: string;
  xp: number;
  level: number;
  credits: number;
  sp: number;
  selectedJet: number;
  ownedJets: [boolean, boolean, boolean];
  liveries: [number, number, number];
  streakSlots: [StreakId, StreakId];
  firstWinDate: string;
  achievements: string[];
  dailyMission: DailyMissionState;
  stats: {
    matches: number;
    wins: number;
    kills: number;
    deaths: number;
    dodges: number;
    raidClears: number;
  };
  history: MatchRecord[];
  settings: HawklineSettings;
}

export interface PilotRank {
  title: string;
  minLevel: number;
  badgeTier: number;
}

export const PILOT_RANKS: readonly PilotRank[] = [
  { title: 'CADET', minLevel: 1, badgeTier: 1 },
  { title: 'ENSIGN', minLevel: 3, badgeTier: 2 },
  { title: 'WINGMAN', minLevel: 5, badgeTier: 3 },
  { title: 'FLIGHT LEAD', minLevel: 8, badgeTier: 4 },
  { title: 'SQUADRON ACE', minLevel: 12, badgeTier: 5 },
  { title: 'SKY MARSHAL', minLevel: 16, badgeTier: 6 },
  { title: 'HAWK LEGEND', minLevel: 20, badgeTier: 7 }
];

export function getPilotRank(level: number): PilotRank {
  let rank = PILOT_RANKS[0];
  for (const r of PILOT_RANKS) {
    if (level >= r.minLevel) rank = r;
  }
  return rank;
}

export function xpNeededForLevel(level: number): number {
  return Math.max(500, level * 500);
}

const LEGACY_KEY = 'hawk';
const V2_KEY = 'hawkline_v2';

function makeDailyMission(dateKey: string): DailyMissionState {
  // Deterministic rotation by date string hash
  let h = 0;
  for (let i = 0; i < dateKey.length; i++) h = (h * 31 + dateKey.charCodeAt(i)) | 0;
  const pick = Math.abs(h) % 3;
  if (pick === 0) {
    return {
      dateKey,
      type: 'kills',
      description: 'Score 8 aerial eliminations',
      target: 8,
      progress: 0,
      rewardCredits: 320,
      rewardXp: 400,
      claimed: false
    };
  }
  if (pick === 1) {
    return {
      dateKey,
      type: 'dodges',
      description: 'Evade 3 missiles with timed snap rolls',
      target: 3,
      progress: 0,
      rewardCredits: 380,
      rewardXp: 450,
      claimed: false
    };
  }
  return {
    dateKey,
    type: 'wins',
    description: 'Win 2 sorties in any combat mode',
    target: 2,
    progress: 0,
    rewardCredits: 420,
    rewardXp: 500,
    claimed: false
  };
}

export function createDefaultProfile(): HawklineProfileV2 {
  const today = new Date().toDateString();
  return {
    version: 2,
    callsign: 'HAWK-01',
    xp: 0,
    level: 1,
    credits: 0,
    sp: 0,
    selectedJet: 0,
    ownedJets: [true, false, false],
    liveries: [0, 0, 0],
    streakSlots: ['shield', 'drone'],
    firstWinDate: '',
    achievements: [],
    dailyMission: makeDailyMission(today),
    stats: {
      matches: 0,
      wins: 0,
      kills: 0,
      deaths: 0,
      dodges: 0,
      raidClears: 0
    },
    history: [],
    settings: {
      assistMode: 'auto',
      invertY: false,
      startView: 'behind',
      quality: 'auto',
      targetFps: 60,
      weather: 0,
      difficulty: 'veteran',
      mouseFlight: false,
      sensitivity: 1.0,
      masterVol: 0.85,
      musicVol: 0.45,
      sfxVol: 0.75,
      muted: false,
      bindings: { ...DEFAULT_KEY_BINDINGS }
    }
  };
}

const VALID_STREAKS = new Set<StreakId>(['shield', 'drone', 'repair', 'jammer']);
const VALID_ASSIST = new Set<AssistMode>(['easy', 'auto', 'expert']);
const VALID_VIEW = new Set<CameraMode>(['behind', 'above', 'cockpit']);
const VALID_QUALITY = new Set<QualityPreset>(['auto', 'high', 'low']);
const VALID_DIFF = new Set<AiDifficulty>(['recruit', 'veteran', 'ace']);

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return v < min ? min : v > max ? max : v;
}

/**
 * Validates and sanitizes an untrusted profile JSON object, safely migrating
 * legacy `localStorage.hawk` saves without losing player progress.
 */
export function validateAndMigrateProfile(rawV2: unknown, rawLegacy: unknown): HawklineProfileV2 {
  const def = createDefaultProfile();
  const out = structuredClone(def);

  // 1. Migrate legacy `hawk` format ({xp, lv, m, jet, own, day, inv}) if present
  if (rawLegacy && typeof rawLegacy === 'object') {
    const leg = rawLegacy as Record<string, unknown>;
    out.xp = Math.floor(clampNum(leg.xp, 0, 1_000_000, 0));
    out.level = Math.floor(clampNum(leg.lv, 1, 999, 1));
    out.credits = Math.floor(clampNum(leg.m, 0, 10_000_000, 0));
    const jetIdx = Math.floor(clampNum(leg.jet, 0, AIRCRAFT_SPECS.length - 1, 0));
    if (Array.isArray(leg.own)) {
      out.ownedJets = [
        true,
        Boolean(leg.own[1]),
        Boolean(leg.own[2])
      ];
    }
    out.selectedJet = out.ownedJets[jetIdx] ? jetIdx : 0;
    if (typeof leg.day === 'string') out.firstWinDate = leg.day.slice(0, 64);
    out.settings.invertY = Boolean(leg.inv);
  }

  // 2. Overlay validated V2 save data if available
  if (rawV2 && typeof rawV2 === 'object') {
    const d = rawV2 as Record<string, unknown>;
    if (typeof d.callsign === 'string' && d.callsign.trim().length > 0) {
      out.callsign = d.callsign.trim().toUpperCase().replace(/[^A-Z0-9\-_]/g, '').slice(0, 12) || 'HAWK-01';
    }
    out.xp = Math.floor(clampNum(d.xp, 0, 1_000_000, out.xp));
    out.level = Math.floor(clampNum(d.level, 1, 999, out.level));
    out.credits = Math.floor(clampNum(d.credits, 0, 10_000_000, out.credits));
    out.sp = Math.floor(clampNum(d.sp, 0, 1_000_000, 0));

    if (Array.isArray(d.ownedJets)) {
      out.ownedJets = [true, Boolean(d.ownedJets[1]), Boolean(d.ownedJets[2])];
    }
    const sel = Math.floor(clampNum(d.selectedJet, 0, AIRCRAFT_SPECS.length - 1, out.selectedJet));
    out.selectedJet = out.ownedJets[sel] ? sel : 0;

    if (Array.isArray(d.liveries)) {
      out.liveries = [
        Math.floor(clampNum(d.liveries[0], 0, 3, 0)),
        Math.floor(clampNum(d.liveries[1], 0, 3, 0)),
        Math.floor(clampNum(d.liveries[2], 0, 3, 0))
      ];
    }

    if (Array.isArray(d.streakSlots) && d.streakSlots.length >= 2) {
      const s0 = VALID_STREAKS.has(d.streakSlots[0] as StreakId) ? (d.streakSlots[0] as StreakId) : 'shield';
      const s1 = VALID_STREAKS.has(d.streakSlots[1] as StreakId) ? (d.streakSlots[1] as StreakId) : 'drone';
      out.streakSlots = [s0, s1];
    }

    if (typeof d.firstWinDate === 'string') out.firstWinDate = d.firstWinDate.slice(0, 64);
    if (Array.isArray(d.achievements)) {
      out.achievements = d.achievements.filter((a): a is string => typeof a === 'string').slice(0, 50);
    }

    const today = new Date().toDateString();
    if (d.dailyMission && typeof d.dailyMission === 'object') {
      const dm = d.dailyMission as Record<string, unknown>;
      if (dm.dateKey === today) {
        out.dailyMission.progress = Math.floor(clampNum(dm.progress, 0, out.dailyMission.target, 0));
        out.dailyMission.claimed = Boolean(dm.claimed);
      }
    }

    if (d.stats && typeof d.stats === 'object') {
      const st = d.stats as Record<string, unknown>;
      out.stats.matches = Math.floor(clampNum(st.matches, 0, 1_000_000, 0));
      out.stats.wins = Math.floor(clampNum(st.wins, 0, 1_000_000, 0));
      out.stats.kills = Math.floor(clampNum(st.kills, 0, 1_000_000, 0));
      out.stats.deaths = Math.floor(clampNum(st.deaths, 0, 1_000_000, 0));
      out.stats.dodges = Math.floor(clampNum(st.dodges, 0, 1_000_000, 0));
      out.stats.raidClears = Math.floor(clampNum(st.raidClears, 0, 1_000_000, 0));
    }

    if (Array.isArray(d.history)) {
      out.history = d.history
        .filter((h): h is MatchRecord => Boolean(h && typeof h === 'object'))
        .slice(0, 12);
    }

    if (d.settings && typeof d.settings === 'object') {
      const s = d.settings as Record<string, unknown>;
      if (VALID_ASSIST.has(s.assistMode as AssistMode)) out.settings.assistMode = s.assistMode as AssistMode;
      out.settings.invertY = typeof s.invertY === 'boolean' ? s.invertY : out.settings.invertY;
      if (VALID_VIEW.has(s.startView as CameraMode)) out.settings.startView = s.startView as CameraMode;
      if (VALID_QUALITY.has(s.quality as QualityPreset)) out.settings.quality = s.quality as QualityPreset;
      if (s.targetFps === 30 || s.targetFps === 60) out.settings.targetFps = s.targetFps;
      if (s.weather === 0 || s.weather === 1 || s.weather === 2) out.settings.weather = s.weather;
      if (VALID_DIFF.has(s.difficulty as AiDifficulty)) out.settings.difficulty = s.difficulty as AiDifficulty;
      if (typeof s.mouseFlight === 'boolean') out.settings.mouseFlight = s.mouseFlight;
      out.settings.sensitivity = clampNum(s.sensitivity, 0.4, 2.0, 1.0);
      out.settings.masterVol = clampNum(s.masterVol, 0, 1, 0.85);
      out.settings.musicVol = clampNum(s.musicVol, 0, 1, 0.45);
      out.settings.sfxVol = clampNum(s.sfxVol, 0, 1, 0.75);
      out.settings.muted = Boolean(s.muted);
      if (s.bindings && typeof s.bindings === 'object') {
        const b = s.bindings as Record<string, unknown>;
        for (const k of Object.keys(DEFAULT_KEY_BINDINGS) as Array<keyof KeyBindings>) {
          if (typeof b[k] === 'string' && b[k].length > 0 && b[k].length < 24) {
            out.settings.bindings[k] = b[k] as string;
          }
        }
      }
    }
  }

  return out;
}

export class SaveStore {
  profile: HawklineProfileV2;
  storageAvailable = true;

  constructor() {
    this.profile = this.load();
  }

  private safeGet(key: string): unknown {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      this.storageAvailable = false;
      return null;
    }
  }

  load(): HawklineProfileV2 {
    const rawV2 = this.safeGet(V2_KEY);
    const rawLeg = this.safeGet(LEGACY_KEY);
    const migrated = validateAndMigrateProfile(rawV2, rawLeg);
    return migrated;
  }

  save(): void {
    try {
      window.localStorage.setItem(V2_KEY, JSON.stringify(this.profile));
      // Mirror minimal fields back to legacy `hawk` key for backwards prototype compatibility
      const legacyMirror = {
        xp: this.profile.xp,
        lv: this.profile.level,
        m: this.profile.credits,
        jet: this.profile.selectedJet,
        own: this.profile.ownedJets.map((o) => (o ? 1 : 0)),
        day: this.profile.firstWinDate,
        inv: this.profile.settings.invertY ? 1 : 0
      };
      window.localStorage.setItem(LEGACY_KEY, JSON.stringify(legacyMirror));
      this.storageAvailable = true;
    } catch {
      this.storageAvailable = false;
    }
  }

  /** Applies post-match rewards, level-ups, daily missions, and achievements. */
  recordMatchOutcome(opts: {
    modeLabel: string;
    kills: number;
    deaths: number;
    dodges: number;
    won: boolean;
    raidCleared: boolean;
  }): {
    xpEarned: number;
    creditsEarned: number;
    firstWinBonus: boolean;
    leveledUpTo: number | null;
    newAchievements: string[];
    dailyCompletedNow: boolean;
  } {
    const p = this.profile;
    const today = new Date().toDateString();
    if (p.dailyMission.dateKey !== today) {
      p.dailyMission = makeDailyMission(today);
    }

    let xp = opts.kills * 95 + (opts.won ? 280 : 90) + opts.dodges * 40 + (opts.raidCleared ? 400 : 0);
    let credits = opts.kills * 25 + (opts.won ? 160 : 30) + (opts.raidCleared ? 350 : 0);
    let firstWinBonus = false;

    if (opts.won && p.firstWinDate !== today) {
      p.firstWinDate = today;
      xp *= 2;
      credits += 250;
      firstWinBonus = true;
    }

    p.stats.matches++;
    if (opts.won) p.stats.wins++;
    p.stats.kills += opts.kills;
    p.stats.deaths += opts.deaths;
    p.stats.dodges += opts.dodges;
    if (opts.raidCleared) p.stats.raidClears++;

    // Daily mission progress
    let dailyCompletedNow = false;
    if (!p.dailyMission.claimed) {
      const add =
        p.dailyMission.type === 'kills'
          ? opts.kills
          : p.dailyMission.type === 'dodges'
            ? opts.dodges
            : opts.won
              ? 1
              : 0;
      p.dailyMission.progress = Math.min(p.dailyMission.target, p.dailyMission.progress + add);
      if (p.dailyMission.progress >= p.dailyMission.target) {
        p.dailyMission.claimed = true;
        xp += p.dailyMission.rewardXp;
        credits += p.dailyMission.rewardCredits;
        dailyCompletedNow = true;
      }
    }

    p.xp += xp;
    p.credits += credits;
    if (opts.won) p.sp += 10;

    let leveledUpTo: number | null = null;
    while (p.xp >= xpNeededForLevel(p.level)) {
      p.xp -= xpNeededForLevel(p.level);
      p.level++;
      leveledUpTo = p.level;
    }

    // Achievements
    const newAchievements: string[] = [];
    const unlockAch = (name: string, cond: boolean) => {
      if (cond && !p.achievements.includes(name)) {
        p.achievements.push(name);
        newAchievements.push(name);
      }
    };
    unlockAch('FIRST BLOOD', p.stats.kills >= 1);
    unlockAch('IRON EVADER', p.stats.dodges >= 1);
    unlockAch('ACE PILOT', opts.kills >= 5);
    unlockAch('SQUADRON VETERAN', p.stats.matches >= 5);
    unlockAch('CITADEL BREAKER', p.stats.raidClears >= 1);

    p.history.unshift({
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      mode: opts.modeLabel,
      aircraft: AIRCRAFT_SPECS[p.selectedJet]?.name ?? 'FALCON',
      kills: opts.kills,
      deaths: opts.deaths,
      won: opts.won,
      xpEarned: xp,
      creditsEarned: credits
    });
    if (p.history.length > 10) p.history.length = 10;

    this.save();
    return {
      xpEarned: xp,
      creditsEarned: credits,
      firstWinBonus,
      leveledUpTo,
      newAchievements,
      dailyCompletedNow
    };
  }
}

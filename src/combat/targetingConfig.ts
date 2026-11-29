import { degToRad } from '../math';

/**
 * Central radar-assisted target acquisition & multi-lock balance sheet.
 * Every value here is a playtest tuning knob — no combat code hardcodes its own
 * ranges, so a single edit retunes the whole targeting stack.
 */
export const TARGETING = {
  /** Enemies become lock candidates inside this radius (metres). */
  acquisitionRange: 1500,
  /** Full width of the forward targeting cone in degrees (half-angle = 22.5°). */
  coneFullDeg: 45,
  /** Seconds for a fresh lock slot to progress from 0 → 1 at multiplier 1.0. */
  lockDurationSec: 0.8,
  /** Simultaneous lock slots per airframe. Weapons may override per weapon later. */
  maxLocks: 4,
  /** How much closer an untracked contact must be to displace a current in-cone lock. */
  replacementDistanceRatio: 0.82,
  /** Seconds an existing lock survives outside the cone before it is dropped. */
  retentionGraceSec: 1.0,
  /** Guided missile engagement ceiling (metres) — salvo launches gate on this. */
  missileRange: 1200,
  missileReadyProgress: 1,
  /** Inside this distance a target is too close to track cleanly. */
  minEngageRange: 20,
  /** Delay between staggered multi-lock missile launches. */
  salvoStaggerSec: 0.12,
  salvoHoldSec: 0.35,
  /** Ray-march the terrain heightfield when testing a radar sightline. */
  terrainOcclusion: false,
  terrainSampleSpacing: 70,
  /** Lock progress speed multiplier per airframe (existing airframe flavour). */
  lockSpeed: { falcon: 1.0, viper: 1.25, bulwark: 0.85 } as Readonly<Record<string, number>>,
  /**
   * Machine-gun aim assistance: bullets blend partially toward a lead-predicted
   * intercept on nearby acquired targets. Partial blend + hard deviation cap
   * keeps gunnery skill-based — never a guaranteed hit.
   */
  gunAssist: {
    range: 1200,
    coneHalfRad: degToRad(8),
    /** Fraction of the correction applied at dead-centre boresight. */
    leadBlend: 0.5,
    /** Hard cap on angular deviation from where the barrel points. */
    maxDeviationRad: degToRad(4)
  },
  /** When a missile's target is destroyed, it may re-acquire once inside this radius. */
  missileRetargetRange: 900,
  missileLeadSeconds: 0.42,
  missileTurnGain: 3.1
} as const;

export const TARGETING_CONE_HALF_RAD = degToRad(TARGETING.coneFullDeg) / 2;

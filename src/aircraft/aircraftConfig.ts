export type AircraftId = 'falcon' | 'viper' | 'bulwark';

export interface LiveryPalette {
  id: string;
  name: string;
  body: number;
  bodyDark: number;
  trim: number;
  canopy: number;
  exhaust: number;
}

export interface AircraftSpec {
  id: AircraftId;
  index: number;
  name: string;
  role: string;
  description: string;
  baseSpeed: number;
  boostMult: number;
  stallSpeed: number;
  turnRate: number;
  pitchRate: number;
  rollAuthority: number;
  maxHp: number;
  maxMissiles: number;
  maxAmmo: number;
  cannonCooldown: number;
  cannonDamage: number;
  unlockCost: number;
  unlockLevel: number;
  /** Normalized 0..100 display stats for Hangar UI */
  uiStats: {
    speed: number;
    acceleration: number;
    maneuverability: number;
    durability: number;
    firepower: number;
  };
}

export const AIRCRAFT_SPECS: readonly AircraftSpec[] = [
  {
    id: 'falcon',
    index: 0,
    name: 'FALCON',
    role: 'Multirole Fighter',
    description: 'Balanced twin-tail air superiority fighter with reliable turn authority and steady energy retention.',
    baseSpeed: 232,
    boostMult: 1.5,
    stallSpeed: 105,
    turnRate: 1.54,
    pitchRate: 1.38,
    rollAuthority: 1.0,
    maxHp: 105,
    maxMissiles: 6,
    maxAmmo: 300,
    cannonCooldown: 0.072,
    cannonDamage: 6,
    unlockCost: 0,
    unlockLevel: 1,
    uiStats: { speed: 74, acceleration: 76, maneuverability: 78, durability: 65, firepower: 75 }
  },
  {
    id: 'viper',
    index: 1,
    name: 'VIPER',
    role: 'Forward-Swept Interceptor',
    description: 'High-velocity interceptor built for rapid flanking, snap-evasion, and aggressive close-range pursuit.',
    baseSpeed: 286,
    boostMult: 1.55,
    stallSpeed: 128,
    turnRate: 1.94,
    pitchRate: 1.64,
    rollAuthority: 1.25,
    maxHp: 74,
    maxMissiles: 4,
    maxAmmo: 260,
    cannonCooldown: 0.06,
    cannonDamage: 5,
    unlockCost: 600,
    unlockLevel: 3,
    uiStats: { speed: 95, acceleration: 92, maneuverability: 96, durability: 44, firepower: 64 }
  },
  {
    id: 'bulwark',
    index: 2,
    name: 'BULWARK',
    role: 'Heavy Strike Twin-Boom',
    description: 'Armored naval strike platform carrying expanded missile rails and high-caliber rotary cannons.',
    baseSpeed: 204,
    boostMult: 1.44,
    stallSpeed: 96,
    turnRate: 1.26,
    pitchRate: 1.18,
    rollAuthority: 0.85,
    maxHp: 175,
    maxMissiles: 8,
    maxAmmo: 360,
    cannonCooldown: 0.085,
    cannonDamage: 8,
    unlockCost: 1500,
    unlockLevel: 6,
    uiStats: { speed: 60, acceleration: 62, maneuverability: 58, durability: 98, firepower: 94 }
  }
];

export const LIVERIES: readonly LiveryPalette[] = [
  {
    id: 'steel',
    name: 'Naval Steel',
    body: 0x627082,
    bodyDark: 0x3a4350,
    trim: 0xff7a1f,
    canopy: 0x45d6ff,
    exhaust: 0xffb32c
  },
  {
    id: 'amber',
    name: 'Amber Strike',
    body: 0x3b414c,
    bodyDark: 0x22262e,
    trim: 0xffb703,
    canopy: 0x62f0ff,
    exhaust: 0xff6b1a
  },
  {
    id: 'arctic',
    name: 'Arctic Ghost',
    body: 0xc8d4e0,
    bodyDark: 0x6d7d92,
    trim: 0x2f89ff,
    canopy: 0x3ee4ff,
    exhaust: 0xffc857
  },
  {
    id: 'nighthawk',
    name: 'Night Hawk',
    body: 0x232936,
    bodyDark: 0x12161f,
    trim: 0xe63946,
    canopy: 0x48cae4,
    exhaust: 0xff9f1c
  }
];

export function getTeamPalette(team: 0 | 1, isPlayer: boolean, liveryIdx: number): LiveryPalette {
  if (isPlayer) {
    return LIVERIES[liveryIdx] ?? LIVERIES[0];
  }
  if (team === 0) {
    return {
      id: 'blue-ally',
      name: 'Blue Squadron',
      body: 0x5c7da3,
      bodyDark: 0x2d4361,
      trim: 0x47b5ff,
      canopy: 0x72efdd,
      exhaust: 0xffb32c
    };
  }
  return {
    id: 'red-hostile',
    name: 'Crimson Wing',
    body: 0x4b4752,
    bodyDark: 0x29252e,
    trim: 0xff493b,
    canopy: 0xff9e64,
    exhaust: 0xff7b24
  };
}

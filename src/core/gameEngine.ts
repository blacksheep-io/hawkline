import { AIRCRAFT_SPECS, getTeamPalette } from '../aircraft/aircraftConfig';
import { computeAiPilotInput } from '../ai/aiPilot';
import {
  buildAircraftGeometry,
  buildLandingGearGeometry,
  buildMissileGeometry,
  buildParachuteGeometry,
  drawEngineExhaust,
  buildSupportDroneGeometry
} from '../assets/aircraftModels';
import { VoxelGrid } from '../assets/voxelMesh';
import type { SoundEngine } from '../audio/soundEngine';
import { CameraController } from '../camera/cameraController';
import { CombatSystem, STREAK_CATALOG, type RaidBossState } from '../combat/combatSystem';
import { buildDeckCrew } from '../environment/deckCrew';
import {
  buildBuoyGeometry,
  buildCargoContainerGeometry,
  buildCargoShipGeometry,
  buildCarrierGeometry,
  buildCraneGeometry,
  buildLighthouseGeometry,
  buildPortQuayGeometry,
  buildRaidBossGeometry,
  buildRaidTurretGeometry,
  buildSmokestackGeometry,
  buildSuspensionBridgeGeometry,
  buildTreeGeometry,
  buildWorldLayout,
  CARRIER_DECK_Y,
  CARRIER_ORIGIN,
  type ColliderBox,
  type StaticStructureInstance
} from '../environment/worldStructures';
import type { InputActions, InputManager } from '../input/inputManager';
import { clamp, composeAircraftModelMat4, composeTRSYawMat4, createMat4, forwardFromYawPitch, lerp, wrapAngle } from '../math';
import { createRaidBoss, stepRaidBoss } from '../modes/raidBoss';
import { BreakwaterSortie, BREAKWATER_NAME, type ContactReport } from '../modes/breakwater';
import { MultiplayerClient, isMultiplayerConfigured } from '../networking/multiplayerClient';
import type { RoomFrame } from '../networking/roomProtocol';
import type { SaveStore } from '../persistence/saveStore';
import {
  createAircraftEntity,
  placeAircraftForSpawn,
  stepContrails,
  stepAircraftPhysics,
  type AircraftEntity
} from '../physics/flightPhysics';
import type { CameraFrameParams, InstancedMeshBatch, MeshBuffer, RetroRenderer } from '../renderer';
import {
  buildTerrainChunks,
  generateTerrainCoastalMap,
  WORLD_HALF_SIZE,
  type TerrainChunk
} from '../terrain/worldTerrain';
import type { HudOverlay } from '../ui/hudOverlay';

export type GameModeId = 'tutorial' | 'practice' | 'freeflight' | 'dogfight' | 'survival' | 'raid';
export type EngineScreenState = 'loading' | 'menu' | 'hangar' | 'play' | 'paused' | 'results';

export interface MatchSummary {
  modeId: GameModeId;
  modeLabel: string;
  won: boolean;
  score: [number, number];
  kills: number;
  deaths: number;
  dodges: number;
  xpEarned: number;
  creditsEarned: number;
  firstWinBonus: boolean;
  leveledUpTo: number | null;
  newAchievements: string[];
  dailyCompletedNow: boolean;
  sortie?: { elapsed: number; status: BreakwaterSortie['status']; reports: ContactReport[] };
  eligibleAirframes: string[];
}

export interface HudSnapshot {
  screen: EngineScreenState;
  modeId: GameModeId;
  modeLabel: string;
  score: [number, number];
  timeRemaining: number;
  wave: number;
  livesRemaining: number;
  bannerText: string;
  warningText: string;
  takeoffCharge: number;
  showTakeoff: boolean;
  tutorialText: string;
  player: AircraftEntity;
  raidBoss: RaidBossState | null;
  killFeed: CombatSystem['killFeed'];
  streakSlots: [string, string];
  showPerf: boolean;
  sortie: BreakwaterSortie | null;
}

interface TerrainMeshEntry {
  chunk: TerrainChunk;
  lod0: MeshBuffer;
  lod1: MeshBuffer;
}

const FIXED_DT = 1 / 60;

function copyActiveEffects<T extends {active: boolean}>(pool: T[], samples: Partial<T>[]): void {
  for (let i = 0; i < pool.length; i++) {
    pool[i].active = i < samples.length;
    if (pool[i].active) Object.assign(pool[i], samples[i]);
  }
}

export class GameEngine {
  renderer: RetroRenderer;
  readonly hudOverlay: HudOverlay;
  readonly input: InputManager;
  readonly audio: SoundEngine;
  readonly saveStore: SaveStore;
  readonly camera: CameraController;
  readonly combat: CombatSystem;
  readonly mp: MultiplayerClient;

  screen: EngineScreenState = 'loading';
  modeId: GameModeId = 'dogfight';
  modeLabel = '8v8 TEAM DOGFIGHT (OFFLINE AI)';

  aircraft: AircraftEntity[] = [];
  player!: AircraftEntity;
  raidBoss: RaidBossState | null = null;
  score: [number, number] = [0, 0];
  timeRemaining = 300;
  wave = 1;
  livesRemaining = 3;
  playerDodges = 0;
  private sortie: BreakwaterSortie | null = null;

  showPerfOverlay = false;
  hangarOrbitAngle = 2.1;
  private flybyTime = 0;

  private bannerText = '';
  private bannerTimer = 0;
  private damageVignette = 0;
  private counterPulse = 0;
  private simTime = 0;
  private lastRoomFrame = 0;
  private accumulator = 0;
  private pendingPilot: InputActions['pilot'] | null = null;
  private lastRafMs = 0;
  private rafId = 0;

  // Tutorial progression state
  private tutorialStep = 0;
  private tutorialTurnAccum = 0;
  private tutorialBoostAccum = 0;
  private tutorialDidCamSwitch = false;
  private tutorialMissileTimer = 0;

  // World geometry & GPU meshes
  private terrainEntries: TerrainMeshEntry[] = [];
  private structureInstances: StaticStructureInstance[] = [];
  private colliders: ColliderBox[] = [];
  private structureMeshes = new Map<string, MeshBuffer>();
  private aircraftMeshes = new Map<string, { lod0: MeshBuffer; lod1: MeshBuffer }>();
  private gearMesh!: MeshBuffer;
  private signaler!: MeshBuffer;
  private technician!: MeshBuffer;
  private missileMesh!: MeshBuffer;
  private droneMesh!: MeshBuffer;
  private parachuteMesh!: MeshBuffer;
  private raidBossMesh!: MeshBuffer;
  private raidTurretMesh!: MeshBuffer;

  private bulletBatch!: InstancedMeshBatch;
  private treeBatch!: InstancedMeshBatch;
  private containerBatch!: InstancedMeshBatch;
  private buoyBatch!: InstancedMeshBatch;

  private readonly tmpMat = createMat4();
  private lastInput!: InputActions;
  private onMatchEnd?: (summary: MatchSummary) => void;
  private onHudTick?: (snap: HudSnapshot) => void;

  constructor(opts: {
    renderer: RetroRenderer;
    hudOverlay: HudOverlay;
    input: InputManager;
    audio: SoundEngine;
    saveStore: SaveStore;
    onHudTick?: (snap: HudSnapshot) => void;
    onMatchEnd?: (summary: MatchSummary) => void;
  }) {
    this.renderer = opts.renderer;
    this.hudOverlay = opts.hudOverlay;
    this.input = opts.input;
    this.input.setTargetPicker((x, y) => this.hudOverlay.pickTargetAt(x, y));
    this.audio = opts.audio;
    this.saveStore = opts.saveStore;
    this.onHudTick = opts.onHudTick;
    this.onMatchEnd = opts.onMatchEnd;
    this.camera = new CameraController();
    this.combat = new CombatSystem();
    this.mp = new MultiplayerClient();
    this.lastInput = this.input.poll();
  }

  async initializeAssets(onProgress: (pct: number, label: string) => void): Promise<void> {
    const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

    onProgress(12, 'COMPILING SHADERS & COASTAL OCEAN...');
    await nextFrame();
    const coastMap = generateTerrainCoastalMap(256);
    this.renderer.uploadTerrainCoastalMap(256, WORLD_HALF_SIZE, coastMap);

    onProgress(32, 'GENERATING 3D ARCHIPELAGO TERRAIN...');
    await nextFrame();
    const { chunks, trees } = buildTerrainChunks();
    this.terrainEntries = chunks.map((chunk) => ({
      chunk,
      lod0: this.renderer.createMesh(chunk.lod0),
      lod1: this.renderer.createMesh(chunk.lod1)
    }));

    onProgress(55, 'CONSTRUCTING CARRIER, BRIDGE & HARBOR PORT...');
    await nextFrame();
    const layout = buildWorldLayout();
    this.structureInstances = layout.structures;
    this.colliders = layout.colliders;

    this.structureMeshes.set('carrier', this.renderer.createMesh(buildCarrierGeometry()));
    this.structureMeshes.set('bridge', this.renderer.createMesh(buildSuspensionBridgeGeometry()));
    this.structureMeshes.set('portQuay', this.renderer.createMesh(buildPortQuayGeometry()));
    this.structureMeshes.set('crane', this.renderer.createMesh(buildCraneGeometry()));
    this.structureMeshes.set('lighthouse', this.renderer.createMesh(buildLighthouseGeometry()));
    this.structureMeshes.set('cargoShip', this.renderer.createMesh(buildCargoShipGeometry()));
    this.structureMeshes.set('smokestack', this.renderer.createMesh(buildSmokestackGeometry()));

    // Static GPU instanced batches uploaded once for maximum performance
    const treeGeo = buildTreeGeometry();
    this.treeBatch = this.renderer.createInstancedBatch(treeGeo, Math.max(16, trees.length));
    for (const tr of trees) {
      composeTRSYawMat4(tr.x, tr.y, tr.z, tr.yaw, tr.scale, tr.scale, tr.scale, this.tmpMat);
      this.treeBatch.pushMatrix(this.tmpMat, 0, 0, 0, 0);
    }

    const containers = layout.props.filter((p) => p.kind === 'container');
    this.containerBatch = this.renderer.createInstancedBatch(
      buildCargoContainerGeometry(),
      Math.max(8, containers.length)
    );
    for (const c of containers) {
      composeTRSYawMat4(c.x, c.y, c.z, c.yaw, c.sx, c.sy, c.sz, this.tmpMat);
      this.containerBatch.pushMatrix(this.tmpMat, c.tint[0], c.tint[1], c.tint[2], 0.9);
    }

    const buoys = layout.props.filter((p) => p.kind === 'buoy');
    this.buoyBatch = this.renderer.createInstancedBatch(buildBuoyGeometry(), Math.max(8, buoys.length));
    for (const b of buoys) {
      composeTRSYawMat4(b.x, b.y, b.z, b.yaw, b.sx, b.sy, b.sz, this.tmpMat);
      this.buoyBatch.pushMatrix(this.tmpMat, 0, 0, 0, 0);
    }

    // Dynamic tracer bolt batch
    const tracerGrid = new VoxelGrid();
    tracerGrid.fillBox(0, 0, -4, 0, 0, 4, 0xffe066, true);
    this.bulletBatch = this.renderer.createInstancedBatch(tracerGrid.buildMesh(0.28, [0, 0, 0]), 380);

    onProgress(80, 'SCULPTING VOXEL AIRCRAFT & BOSS FORTRESS...');
    await nextFrame();
    this.gearMesh = this.renderer.createMesh(buildLandingGearGeometry());
    this.signaler = this.renderer.createMesh(buildDeckCrew(true));
    this.technician = this.renderer.createMesh(buildDeckCrew(false));
    this.missileMesh = this.renderer.createMesh(buildMissileGeometry());
    this.droneMesh = this.renderer.createMesh(buildSupportDroneGeometry());
    this.parachuteMesh = this.renderer.createMesh(buildParachuteGeometry());
    this.raidBossMesh = this.renderer.createMesh(buildRaidBossGeometry());
    this.raidTurretMesh = this.renderer.createMesh(buildRaidTurretGeometry());

    // Prebuild Blue/Red squadron meshes & player livery meshes for all 3 jet types
    for (const spec of AIRCRAFT_SPECS) {
      for (const team of [0, 1] as const) {
        const pal = getTeamPalette(team, false, 0);
        const key = `${spec.id}-t${team}`;
        this.aircraftMeshes.set(key, {
          lod0: this.renderer.createMesh(buildAircraftGeometry(spec.id, pal, 0)),
          lod1: this.renderer.createMesh(buildAircraftGeometry(spec.id, pal, 1))
        });
      }
      for (let liv = 0; liv < 4; liv++) {
        const pal = getTeamPalette(0, true, liv);
        const key = `${spec.id}-p${liv}`;
        this.aircraftMeshes.set(key, {
          lod0: this.renderer.createMesh(buildAircraftGeometry(spec.id, pal, 0)),
          lod1: this.renderer.createMesh(buildAircraftGeometry(spec.id, pal, 1))
        });
      }
    }

    onProgress(100, 'SYSTEMS ONLINE — CLEARED FOR LAUNCH');
    this.applySettingsFromProfile();
    this.startMenuAttract();
  }

  applySettingsFromProfile(): void {
    const s = this.saveStore.profile.settings;
    this.renderer.setQuality(s.quality);
    this.renderer.targetFps = s.targetFps;
    this.renderer.setWeather(s.weather);
    this.audio.setVolumes(s.masterVol, s.musicVol, s.sfxVol, s.muted);
    this.input.configure({
      bindings: s.bindings,
      invertY: s.invertY,
      sensitivity: s.sensitivity,
      mouseFlightEnabled: s.mouseFlight
    });
  }

  restoreGraphics(renderer: RetroRenderer): void {
    // The CPU geometry and current simulation survive a GPU reset. Three uploads
    // the mesh arrays on demand, while native instance buffers need new handles.
    this.renderer = renderer;
    const restore = (previous: InstancedMeshBatch) => {
      const next = renderer.createInstancedBatch(previous.source, previous.maxInstances);
      next.restoreInstances(previous);
      return next;
    };
    this.treeBatch = restore(this.treeBatch);
    this.buoyBatch = restore(this.buoyBatch);
    this.containerBatch = restore(this.containerBatch);
    this.bulletBatch = restore(this.bulletBatch);
    renderer.uploadTerrainCoastalMap(256, WORLD_HALF_SIZE, generateTerrainCoastalMap(256));
    this.applySettingsFromProfile();
    if (this.screen === 'hangar') renderer.setWeather(1);
  }

  startMenuAttract(): void {
    this.sortie = null;
    this.screen = 'menu';
    this.flybyTime = 0;
    this.renderer.setWeather(this.saveStore.profile.settings.weather);
    this.mp.disconnect();
    this.combat.clearAll();
    this.raidBoss = null;
    this.aircraft = [];
    this.audio.setMusicMode('menu');

    const pIdx = this.saveStore.profile.selectedJet;
    const pLiv = this.saveStore.profile.liveries[pIdx] ?? 0;
    this.player = createAircraftEntity({
      id: 'attract-0',
      callsign: 'HAWK-LEAD',
      team: 0,
      isPlayer: true,
      isBot: true,
      specIndex: pIdx,
      liveryIndex: pLiv,
      x: -240,
      y: 165,
      z: 900,
      yaw: 0.25,
      onCarrier: false,
      personality: 'aggressive'
    });
    this.aircraft.push(this.player);
    for (let i = 0; i < 2; i++) {
      this.aircraft.push(createAircraftEntity({
        id: `wing-${i}`, callsign: `HAWK-${i + 2}`, team: 0, isPlayer: false, isBot: true,
        specIndex: (pIdx + i + 1) % AIRCRAFT_SPECS.length, x: 0, y: 0, z: 0, yaw: 0
      }));
    }
    this.stepMenuFlight(0);
    this.camera.mode = 'behind';
    this.camera.snapToAircraft(this.player);
  }

  enterHangar(): void {
    this.screen = 'hangar';
    this.hangarOrbitAngle = 1.83;
    this.renderer.setWeather(1);
    this.combat.clearAll();
    this.raidBoss = null;
    this.audio.setMusicMode('menu');
    const pIdx = this.saveStore.profile.selectedJet;
    const pLiv = this.saveStore.profile.liveries[pIdx] ?? 0;
    this.player = createAircraftEntity({
      id: 'hangar-jet',
      callsign: this.saveStore.profile.callsign,
      team: 0,
      isPlayer: true,
      isBot: false,
      specIndex: pIdx,
      liveryIndex: pLiv,
      x: CARRIER_ORIGIN.x,
      y: CARRIER_DECK_Y + 1.9,
      // The bow apron has clearance for a full portrait-camera orbit around the jet.
      z: CARRIER_ORIGIN.z - 74,
      yaw: 0.35,
      onCarrier: true
    });
    this.aircraft = [this.player];
  }

  refreshHangarPreview(): void {
    if (this.screen !== 'hangar') return;
    const pIdx = this.saveStore.profile.selectedJet;
    const pLiv = this.saveStore.profile.liveries[pIdx] ?? 0;
    this.player.spec = AIRCRAFT_SPECS[pIdx] ?? AIRCRAFT_SPECS[0];
    this.player.liveryIndex = pLiv;
  }

  startMatch(mode: GameModeId, roomCode = ''): void {
    this.sortie = mode === 'practice' ? new BreakwaterSortie() : null;
    this.mp.disconnect();
    this.lastRoomFrame = 0;
    this.pendingPilot = null;
    this.renderer.setWeather(this.saveStore.profile.settings.weather);
    this.audio.unlock();
    this.audio.setMusicMode('combat');
    this.modeId = mode;
    this.screen = 'play';
    this.combat.clearAll();
    this.score = [0, 0];
    this.playerDodges = 0;
    this.wave = 1;
    this.livesRemaining = mode === 'raid' ? 3 : 99;
    this.damageVignette = 0;
    this.counterPulse = 0;
    this.bannerText = '';
    this.bannerTimer = 0;

    // Tutorial resets
    this.tutorialStep = 0;
    this.tutorialTurnAccum = 0;
    this.tutorialBoostAccum = 0;
    this.tutorialDidCamSwitch = false;
    this.tutorialMissileTimer = 0;

    const pIdx = this.saveStore.profile.selectedJet;
    const pLiv = this.saveStore.profile.liveries[pIdx] ?? 0;
    const carrierStart = mode !== 'freeflight';

    this.player = createAircraftEntity({
      id: 'player',
      callsign: this.saveStore.profile.callsign,
      team: 0,
      isPlayer: true,
      isBot: false,
      specIndex: pIdx,
      liveryIndex: pLiv,
      x: CARRIER_ORIGIN.x,
      y: CARRIER_DECK_Y + 1.9,
      z: CARRIER_ORIGIN.z + 75,
      yaw: 0,
      onCarrier: carrierStart
    });
    if (!carrierStart) {
      placeAircraftForSpawn(this.player, false, 0);
    }

    this.aircraft = [this.player];
    this.raidBoss = null;

    if (mode === 'dogfight') {
      this.modeLabel = '8v8 TEAM DOGFIGHT (OFFLINE AI)';
      this.timeRemaining = 300;
      const personalities: Array<AircraftEntity['aiPersonality']> = ['aggressive', 'interceptor', 'wingman', 'cautious'];
      for (let i = 1; i < 8; i++) {
        const bot = createAircraftEntity({
          id: `ally-${i}`,
          callsign: `HAWK-${i + 1}`,
          team: 0,
          isPlayer: false,
          isBot: true,
          specIndex: i % 3,
          x: 0,
          y: 200,
          z: 0,
          yaw: 0,
          personality: personalities[i % 4]
        });
        placeAircraftForSpawn(bot, false, i);
        this.aircraft.push(bot);
      }
      for (let i = 0; i < 8; i++) {
        const bot = createAircraftEntity({
          id: `enemy-${i}`,
          callsign: `COBRA-${i + 1}`,
          team: 1,
          isPlayer: false,
          isBot: true,
          specIndex: (i + 1) % 3,
          x: 0,
          y: 200,
          z: 0,
          yaw: Math.PI,
          personality: personalities[i % 4]
        });
        placeAircraftForSpawn(bot, false, i);
        this.aircraft.push(bot);
      }
      if (isMultiplayerConfigured()) {
        this.mp.connect(roomCode || 'PUBLIC', this.saveStore.profile, frame => this.receiveRoomFrame(frame), () => {
          this.modeLabel = '8v8 TEAM DOGFIGHT (OFFLINE AI)';
          for (const jet of this.aircraft) jet.isBot = !jet.isPlayer;
          this.showBanner('ROOM OFFLINE · FLYING WITH AI', 3);
        });
      }
    } else if (this.sortie) {
      this.modeLabel = BREAKWATER_NAME;
      this.timeRemaining = this.sortie.remaining;
    } else if (mode === 'freeflight') {
      this.modeLabel = 'FREE FLIGHT EXPLORATION';
      this.timeRemaining = 0;
    } else if (mode === 'survival') {
      this.modeLabel = 'SURVIVAL WAVES';
      this.timeRemaining = 0;
      this.spawnSurvivalWave(1);
    } else if (mode === 'raid') {
      this.modeLabel = 'RAID: AEGIS CITADEL';
      this.timeRemaining = 360;
      this.raidBoss = createRaidBoss();
      // Add 2 escort defenders + 2 allied wingmen
      for (let i = 1; i <= 2; i++) {
        const ally = createAircraftEntity({
          id: `raid-ally-${i}`,
          callsign: `WING-${i}`,
          team: 0,
          isPlayer: false,
          isBot: true,
          specIndex: i % 2,
          x: 0,
          y: 220,
          z: 0,
          yaw: 0,
          personality: 'wingman'
        });
        placeAircraftForSpawn(ally, false, i);
        this.aircraft.push(ally);

        const esc = createAircraftEntity({
          id: `raid-esc-${i}`,
          callsign: `GUARD-${i}`,
          team: 1,
          isPlayer: false,
          isBot: true,
          specIndex: 1,
          x: 0,
          y: 240,
          z: 0,
          yaw: Math.PI,
          personality: 'interceptor'
        });
        placeAircraftForSpawn(esc, false, i);
        this.aircraft.push(esc);
      }
    } else if (mode === 'tutorial') {
      this.modeLabel = 'FLIGHT & COMBAT TUTORIAL';
      this.timeRemaining = 0;
      // Spawn one non-aggressive target drone ahead of carrier
      const drone = createAircraftEntity({
        id: 'tut-drone',
        callsign: 'DRONE-01',
        team: 1,
        isPlayer: false,
        isBot: true,
        specIndex: 0,
        x: 0,
        y: 190,
        z: -1150,
        yaw: Math.PI,
        personality: 'cautious'
      });
      drone.hp = 45;
      this.aircraft.push(drone);
    }

    this.camera.mode = this.saveStore.profile.settings.startView;
    this.camera.snapToAircraft(this.player);
    this.input.resetAll();
  }

  private spawnSurvivalWave(waveNum: number): void {
    const count = Math.min(8, 2 + waveNum);
    for (let i = 0; i < count; i++) {
      const bot = createAircraftEntity({
        id: `wave-${waveNum}-${i}`,
        callsign: `RAID-${waveNum}.${i + 1}`,
        team: 1,
        isPlayer: false,
        isBot: true,
        specIndex: (waveNum + i) % 3,
        x: 0,
        y: 220,
        z: 0,
        yaw: Math.PI,
        personality: waveNum >= 3 ? 'interceptor' : 'aggressive'
      });
      placeAircraftForSpawn(bot, false, i);
      this.aircraft.push(bot);
    }
    this.showBanner(`WAVE ${waveNum} INBOUND`, 2.0);
  }

  showBanner(text: string, duration = 1.6): void {
    this.bannerText = text;
    this.bannerTimer = duration;
  }

  togglePause(): void {
    this.pendingPilot = null;
    if (this.screen === 'play') {
      this.screen = 'paused';
      this.input.resetAll();
    } else if (this.screen === 'paused') {
      this.screen = 'play';
      this.input.resetAll();
    }
  }

  startLoop(): void {
    this.stopLoop();
    this.lastRafMs = performance.now();
    let nextRender = this.lastRafMs;
    const frame = (nowMs: number) => {
      this.rafId = requestAnimationFrame(frame);
      if (nowMs < nextRender - 0.75) return;
      const interval = 1000 / this.renderer.targetFps;
      nextRender += interval * Math.max(1, Math.floor((nowMs - nextRender + 0.75) / interval) + 1);
      const rawDt = Math.min(1, Math.max(0.0001, (nowMs - this.lastRafMs) / 1000));
      this.lastRafMs = nowMs;

      const cpuStart = performance.now();
      this.tick(rawDt);
      const cpuCost = performance.now() - cpuStart;
      this.renderer.stats.cpuFrameMs = Number(cpuCost.toFixed(2));
    };
    this.rafId = requestAnimationFrame(frame);
  }

  stopLoop(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
  }

  private tick(realDt: number): void {
    const input = this.input.poll();
    this.lastInput = input;

    if (this.screen === 'play' || this.screen === 'paused') {
      if (input.pausePressed) {
        this.togglePause();
      }
      this.mp.sendControls(input, this.screen === 'paused');
    }

    if (this.screen === 'play') {
      if (input.toggleCameraPressed) {
        this.camera.cycleMode();
        this.tutorialDidCamSwitch = true;
        this.audio.playUiClick();
      }
      if (input.cycleTargetPressed && !this.mp.connected) {
        this.combat.cycleTarget(this.player, this.aircraft, this.raidBoss);
        this.audio.playUiClick();
      }
      if (input.selectTargetId && !this.mp.connected && this.combat.pinTarget(this.player, input.selectTargetId)) {
        this.audio.playUiClick();
      }
      if (input.streak1Pressed && !this.mp.connected) {
        const sId = this.saveStore.profile.streakSlots[0];
        if (this.combat.activateStreak(this.player, 0, sId)) {
          this.showBanner(`${STREAK_CATALOG[sId].name} ACTIVE!`, 1.5);
          this.audio.playDodgeSuccess();
        }
      }
      if (input.streak2Pressed && !this.mp.connected) {
        const sId = this.saveStore.profile.streakSlots[1];
        if (this.combat.activateStreak(this.player, 1, sId)) {
          this.showBanner(`${STREAK_CATALOG[sId].name} ACTIVE!`, 1.5);
          this.audio.playDodgeSuccess();
        }
      }
      if (input.tutorialTogglePressed && this.modeId === 'tutorial') {
        this.finishMatch(true);
        return;
      }
    }

    if (this.mp.connected) {
      this.simTime += realDt;
      this.bannerTimer = Math.max(0, this.bannerTimer - realDt);
      this.damageVignette = Math.max(0, this.damageVignette - realDt * 1.9);
    } else if (this.screen !== 'paused' && this.screen !== 'loading' && this.screen !== 'results') {
      this.accumulator += Math.min(0.1, realDt);
      // At 90/120 Hz a render can poll a tap between two physics steps.
      if (this.pendingPilot && this.screen === 'play') {
        input.pilot.fireCannon ||= this.pendingPilot.fireCannon;
        input.pilot.fireMissile ||= this.pendingPilot.fireMissile;
        input.pilot.fireMultiMissile ||= this.pendingPilot.fireMultiMissile;
        input.pilot.snapRoll ||= this.pendingPilot.snapRoll;
        input.pilot.eject ||= this.pendingPilot.eject;
      }
      this.pendingPilot = this.screen === 'play' && this.accumulator < FIXED_DT ? input.pilot : null;
      while (this.accumulator >= FIXED_DT) {
        this.stepSimulation(FIXED_DT, input);
        this.accumulator -= FIXED_DT;
        input.pilot.fireMissile = input.pilot.fireMultiMissile = false;
        input.pilot.snapRoll = input.pilot.eject = false;
      }
    }

    const alpha = this.mp.connected ? clamp((performance.now() - this.lastRoomFrame) * 0.015, 0, 1)
      : clamp(this.accumulator / FIXED_DT, 0, 1);
    const cssW = Math.max(1, this.renderer.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.renderer.canvas.clientHeight || window.innerHeight);
    const aspect = cssW / cssH;

    let camParams: CameraFrameParams;
    if (this.screen === 'hangar' || this.screen === 'menu') {
      const hangar = this.screen === 'hangar';
      if (hangar) this.hangarOrbitAngle += realDt * 0.10;
      const p = this.player;
      camParams = this.camera.updateShowcase(
        { x: lerp(p.prevX, p.x, alpha), y: lerp(p.prevY, p.y, alpha), z: lerp(p.prevZ, p.z, alpha) },
        hangar ? this.hangarOrbitAngle : 2.16 - p.yaw + 0.12 * Math.sin(this.flybyTime * 0.22),
        hangar ? 'hangar' : 'menu',
        aspect
      );
    } else {
      camParams = this.camera.update(this.player, alpha, realDt, aspect);
    }

    this.renderScene(camParams, alpha, realDt);

    if (this.screen === 'play') {
      this.hudOverlay.draw({
        player: this.player,
        aircraft: this.aircraft,
        raidBoss: this.raidBoss,
        combat: this.combat,
        viewProj: camParams.viewProj,
        cameraMode: this.camera.mode,
        input,
        modeId: this.modeId
      });
    } else {
      this.hudOverlay.clear();
    }
    if (this.screen === 'play' || this.screen === 'paused') this.onHudTick?.(this.buildHudSnapshot());

    const phase = this.player.phase;
    const soundScene = this.screen === 'hangar' ? 'hangar'
      : this.screen !== 'play' ? 'quiet'
      : phase === 'carrier_ready' || phase === 'carrier_roll' ? 'deck'
      : phase === 'airborne' || phase === 'stalled' ? 'flight' : 'quiet';
    this.audio.updateContinuous(soundScene, this.player, camParams.right, this.combat.missiles, this.camera.mode === 'cockpit');
  }

  private receiveRoomFrame(frame: RoomFrame): void {
    const previous = new Map(this.aircraft.map(jet => [jet.id, jet]));
    const firstFrame = !this.lastRoomFrame;
    const now = performance.now();
    const dt = Math.min(0.2, (now - this.lastRoomFrame) / 1000);
    this.lastRoomFrame = now;
    this.modeLabel = `8v8 · ROOM ${this.mp.roomCode}`;
    this.aircraft = frame.players.map(state => {
      const own = state.id === this.mp.id;
      const jet = previous.get(state.id) ?? createAircraftEntity({...state, isPlayer: own});
      const jumped = Math.hypot(jet.x - state.x, jet.y - state.y, jet.z - state.z) > 120;
      if (own && !firstFrame) {
        if (jet.ammo > state.ammo) this.audio.playCannon();
        if (jet.missiles > state.missiles || (jet.counterWindowTimer > 0 && !state.counterWindowTimer && frame.radar?.missileCooldown)) {
          this.audio.playMissileLaunch();
        }
        if (jet.hp > state.hp) { this.damageVignette = 0.7; this.audio.playImpact(); }
        if (jet.deaths < state.deaths) this.audio.playExplosion();
        if (jet.counterWindowTimer <= 0 && state.counterWindowTimer > 0) this.playerDodges++;
      }
      jet.prevX = jumped ? state.x : jet.x;
      jet.prevY = jumped ? state.y : jet.y;
      jet.prevZ = jumped ? state.z : jet.z;
      jet.prevYaw = jumped ? state.yaw : jet.yaw;
      jet.prevPitch = jumped ? state.pitch : jet.pitch;
      jet.prevRoll = jumped ? state.roll : jet.roll;
      Object.assign(jet, state);
      jet.spec = AIRCRAFT_SPECS[state.specIndex];
      if (jumped || jet.phase !== 'airborne') jet.trails.length = 0;
      if (jet.phase === 'airborne') stepContrails(jet, dt);
      if (own) {
        if (frame.radar) Object.assign(jet, frame.radar);
        this.player = jet;
        if (firstFrame || jumped) this.camera.snapToAircraft(jet);
      }
      return jet;
    });
    copyActiveEffects(this.combat.bullets, frame.bullets);
    copyActiveEffects(this.combat.missiles, frame.missiles);
    copyActiveEffects(this.combat.particles, frame.particles.map(p => ({...p, life: 1, maxLife: 1})));
    this.combat.killFeed.splice(0, this.combat.killFeed.length, ...frame.feed);
    this.score = frame.score;
    this.timeRemaining = frame.timeRemaining;
    if (firstFrame) this.showBanner(`ROOM ${this.mp.roomCode} · ${this.player.team ? 'RED' : 'BLUE'} SQUADRON`, 3);
    if (frame.complete) this.finishMatch(this.score[this.player.team] >= this.score[1 - this.player.team]);
  }

  private stepMenuFlight(dt: number): void {
    this.flybyTime += dt;
    const turn = this.flybyTime * 0.051;
    // Fly across the shipping channel so the opening shot looks out over the bay.
    const bearing = 1.88;
    const pathX = 540 * (1 - Math.cos(turn));
    const pathZ = -1100 * Math.sin(turn);
    const flightX = 90 + pathX * Math.cos(bearing) - pathZ * Math.sin(bearing);
    const flightZ = 580 + pathZ * Math.cos(bearing) + pathX * Math.sin(bearing);
    const yaw = bearing + Math.atan2(540 * Math.sin(turn), 1100 * Math.cos(turn));
    for (let i = 0; i < this.aircraft.length; i++) {
      const jet = this.aircraft[i];
      const side = i === 0 ? 0 : i === 1 ? -55 : 86;
      const aft = i * 48;
      jet.prevX = jet.x;
      jet.prevY = jet.y;
      jet.prevZ = jet.z;
      jet.prevYaw = jet.yaw;
      jet.prevPitch = jet.pitch;
      jet.prevRoll = jet.roll;
      jet.x = flightX + side * Math.cos(yaw) - aft * Math.sin(yaw);
      jet.z = flightZ + side * Math.sin(yaw) + aft * Math.cos(yaw);
      jet.y = 450 + 22 * Math.sin(turn * 2) + i * 8;
      jet.yaw = yaw;
      jet.pitch = 0.045 + 0.025 * Math.sin(turn);
      jet.roll = 0.32 + 0.10 * Math.sin(turn * 2 + i);
      if (dt === 0) {
        jet.prevX = jet.x;
        jet.prevY = jet.y;
        jet.prevZ = jet.z;
        jet.prevYaw = yaw;
        jet.prevPitch = jet.pitch;
        jet.prevRoll = jet.roll;
      } else {
        stepContrails(jet, dt);
      }
    }
  }

  private stepSimulation(dt: number, input: InputActions): void {
    if (this.screen === 'results') return;
    this.simTime += dt;
    this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    this.damageVignette = Math.max(0, this.damageVignette - dt * 1.9);
    this.counterPulse = Math.max(0, this.counterPulse - dt * 1.4);

    if (this.screen === 'menu') {
      this.stepMenuFlight(dt);
      return;
    }
    if (this.screen === 'hangar') {
      // Gently animate hangar idle glow
      return;
    }

    const assist = this.saveStore.profile.settings.assistMode;
    const diff = this.saveStore.profile.settings.difficulty;
    const isCombatActive = this.screen === 'play' ? this.modeId !== 'freeflight' && this.modeId !== 'tutorial' : true;

    // 1. Step all aircraft
    for (let i = 0; i < this.aircraft.length; i++) {
      const jet = this.aircraft[i];
      if (jet.phase === 'destroyed' || jet.phase === 'ejected') {
        stepAircraftPhysics(
          jet,
          { steerX: 0, steerY: 0, boost: false, snapRoll: false, fireCannon: false, fireMissile: false, eject: false },
          assist,
          this.colliders,
          dt
        );
        if (jet.respawnTimer <= 0) {
          if (this.sortie) continue;
          if (this.modeId === 'raid' && jet.isPlayer) {
            this.livesRemaining--;
            if (this.livesRemaining <= 0) {
              this.finishMatch(false);
              return;
            }
          }
          if (this.modeId === 'survival' && jet.team === 1) {
            // Survival enemies do not auto-respawn individually; waves spawn new squadrons
            continue;
          }
          placeAircraftForSpawn(jet, jet.isPlayer && this.modeId === 'tutorial', i);
          if (jet.isPlayer) {
            this.camera.snapToAircraft(jet);
            this.showBanner('BACK IN THE FIGHT', 1.2);
          }
        }
        continue;
      }

      if (jet.isPlayer && !jet.isBot) {
        const ev = stepAircraftPhysics(jet, input.pilot, assist, this.colliders, dt);
        if (ev.tookOff) {
          this.audio.playLaunchRelease();
          this.showBanner('AIRBORNE — WEAPONS FREE', 1.6);
        }
        if (ev.startedSnapRoll) this.audio.playSnapRoll();
        if (ev.ejected) {
          this.audio.playEject();
          this.showBanner('EJECTED!', 1.8);
          this.camera.addShake(1.6);
        }
        if (ev.crashed) {
          this.audio.playExplosion();
          this.combat.spawnExplosion(jet.x, Math.max(2, jet.y), jet.z, 34, 1.3);
          this.camera.addShake(2.6);
          this.showBanner(jet.killedBy, 2.0);
        }

        this.combat.updateTargetLock(jet, this.aircraft, this.raidBoss, dt);

        if (this.modeId !== 'freeflight') {
          if (input.pilot.fireCannon && this.combat.fireCannon(jet)) {
            this.audio.playCannon();
          }
          if (input.pilot.fireMissile) {
            const wasCounter = jet.counterWindowTimer > 0;
            const guided = this.combat.hasLaunchReadyLock(jet);
            if (this.combat.fireMissileSalvo(jet, input.pilot.fireMultiMissile === true)) {
              this.audio.playMissileLaunch();
              if (wasCounter) this.showBanner('COUNTER SALVO x3!', 1.3);
              else if (!guided) this.showBanner('UNGUIDED RELEASE', 0.85);
            }
          }
        }
      } else {
        const aiIn = computeAiPilotInput(
          jet,
          this.aircraft,
          this.colliders,
          this.combat,
          diff,
          isCombatActive && (!this.sortie || this.sortie.reports.length > 0),
          dt
        );
        const ev = stepAircraftPhysics(jet, aiIn, 'auto', this.colliders, dt);
        if (ev.crashed) {
          this.combat.spawnExplosion(jet.x, Math.max(2, jet.y), jet.z, 26, 1.0);
        }
      }
    }

    // 2. Step Raid Boss
    if (this.raidBoss && this.raidBoss.active) {
      stepRaidBoss(this.raidBoss, this.player, this.combat, this.simTime, dt);
      if (!this.raidBoss.active && this.screen === 'play') {
        this.audio.playExplosion();
        this.camera.addShake(2.4);
        this.finishMatch(true);
        return;
      }
    }

    // 3. Step Combat (swept bullets, homing missiles, timed evasion, particles)
    const cEvents = this.combat.step(this.aircraft, this.raidBoss, this.score, dt);
    if (cEvents.playerFiredMissile) this.audio.playMissileLaunch();
    if (cEvents.playerDamaged) {
      this.damageVignette = 0.85;
      this.camera.addShake(1.4);
      this.audio.playImpact();
    }
    if (cEvents.playerHitConfirm) {
      this.audio.playHitConfirm();
    }
    if (cEvents.playerGotKill) {
      this.showBanner('SPLASH ONE!', 1.5);
      this.audio.playExplosion();
    }
    if (cEvents.playerDodgedMissile) {
      this.playerDodges++;
      this.counterPulse = 1.0;
      this.audio.playDodgeSuccess();
      this.showBanner('EVADED! COUNTER READY (x3)', 2.2);
    }
    if (cEvents.playerEjectedOrDied) {
      this.audio.playEject();
      this.camera.addShake(2.5);
      this.showBanner(`SHOT DOWN BY ${this.player.killedBy}`, 2.5);
    }

    // 4. Match progression / win conditions
    if (this.screen === 'play') {
      if (this.sortie) {
        const outcome = this.sortie.update(this.player, this.aircraft, this.combat.killFeed, dt);
        this.timeRemaining = this.sortie.remaining;
        if (outcome !== null) this.finishMatch(outcome);
      } else if (this.modeId === 'dogfight') {
        this.timeRemaining -= dt;
        const winTarget = 75;
        if (this.timeRemaining <= 0 || this.score[0] >= winTarget || this.score[1] >= winTarget) {
          this.finishMatch(this.score[this.player.team] >= this.score[1 - this.player.team]);
          return;
        }
      } else if (this.modeId === 'survival') {
        const aliveHostiles = this.aircraft.filter(
          (a) => a.team === 1 && (a.phase === 'airborne' || a.phase === 'stalled')
        ).length;
        if (aliveHostiles === 0) {
          this.wave++;
          this.player.hp = Math.min(this.player.spec.maxHp, this.player.hp + 30);
          if (this.wave > 5) {
            this.finishMatch(true);
            return;
          }
          this.spawnSurvivalWave(this.wave);
        }
        if (this.player.deaths >= 3) {
          this.finishMatch(false);
          return;
        }
      } else if (this.modeId === 'tutorial') {
        this.stepTutorial(dt, input);
      }
    }
  }

  private stepTutorial(dt: number, input: InputActions): void {
    const p = this.player;
    if (this.tutorialStep === 0 && (p.phase === 'airborne' || p.phase === 'stalled')) {
      this.tutorialStep = 1;
      this.audio.playDodgeSuccess();
    } else if (this.tutorialStep === 1) {
      this.tutorialTurnAccum += Math.abs(input.pilot.steerX) * dt;
      if (this.tutorialTurnAccum > 1.2) {
        this.tutorialStep = 2;
        this.audio.playDodgeSuccess();
      }
    } else if (this.tutorialStep === 2) {
      if (p.boosting) this.tutorialBoostAccum += dt;
      if (this.tutorialBoostAccum > 1.1) {
        this.tutorialStep = 3;
        this.audio.playDodgeSuccess();
      }
    } else if (this.tutorialStep === 3 && this.tutorialDidCamSwitch) {
      this.tutorialStep = 4;
      this.audio.playDodgeSuccess();
    } else if (this.tutorialStep === 4) {
      const drone = this.aircraft.find((a) => a.id === 'tut-drone');
      if (!drone || drone.phase === 'destroyed') {
        this.tutorialStep = 5;
        // Spawn fresh drone for missile lock practice
        const ahead = forwardFromYawPitch(p.yaw, p.pitch);
        const nextDrone = createAircraftEntity({
          id: 'tut-drone-2',
          callsign: 'DRONE-02',
          team: 1,
          isPlayer: false,
          isBot: true,
          specIndex: 0,
          x: p.x + ahead.x * 650,
          y: Math.max(180, p.y + ahead.y * 650),
          z: p.z + ahead.z * 650,
          yaw: p.yaw,
          personality: 'cautious'
        });
        nextDrone.hp = 40;
        this.aircraft.push(nextDrone);
        this.audio.playDodgeSuccess();
      }
    } else if (this.tutorialStep === 5 && p.kills >= 2) {
      this.tutorialStep = 6;
      this.tutorialMissileTimer = 0.5;
      this.audio.playDodgeSuccess();
    } else if (this.tutorialStep === 6) {
      // Fire scripted warning missile at player so they practice timed ring dodge!
      this.tutorialMissileTimer -= dt;
      if (this.tutorialMissileTimer <= 0 && !p.incomingMissileId) {
        this.tutorialMissileTimer = 4.5;
        const m = this.combat.missiles.find((x) => !x.active);
        if (m) {
          m.active = true;
          m.id = 'tut-msl';
          m.x = p.x + Math.sin(p.yaw + 0.3) * 520;
          m.y = p.y + 40;
          m.z = p.z - Math.cos(p.yaw + 0.3) * 520;
          m.prevX = m.x;
          m.prevY = m.y;
          m.prevZ = m.z;
          m.speed = 230;
          m.vx = 0;
          m.vy = 0;
          m.vz = 0;
          m.life = 5.5;
          m.ownerId = 'tut';
          m.team = 1;
          m.targetId = p.id;
          m.damage = 10;
          m.isPlayerShot = false;
          m.trailAccum = 0;
          m.reassigned = false;
        }
      }
      if (this.playerDodges >= 1) {
        this.tutorialStep = 7;
        p.counterWindowTimer = 8.0;
        this.audio.playDodgeSuccess();
      }
    } else if (this.tutorialStep === 7) {
      if (input.pilot.fireMissile || p.counterWindowTimer <= 0) {
        this.tutorialStep = 8;
        p.streakKills = Math.max(p.streakKills, 4);
        this.audio.playDodgeSuccess();
      }
    } else if (this.tutorialStep === 8) {
      if (p.shieldTimer > 0 || p.droneTimer > 0 || p.repairTimer > 0 || p.jammerTimer > 0) {
        this.finishMatch(true);
      }
    }
  }

  private getTutorialPrompt(): string {
    switch (this.tutorialStep) {
      case 0:
        return 'STEP 1/9: HOLD BOOST [SHIFT / FLAME BUTTON] TO LAUNCH FROM CARRIER';
      case 1:
        return 'STEP 2/9: STEER LEFT/RIGHT & CLIMB [WASD / DRAG]';
      case 2:
        return 'STEP 3/9: HOLD AFTERBURNER BOOST TO GAIN AIRSPEED';
      case 3:
        return 'STEP 4/9: SWITCH CAMERA VIEW [C / EYE BUTTON]';
      case 4:
        return 'STEP 5/9: SHOOT DOWN DRONE-01 WITH CANNON [SPACE / GUN BUTTON]';
      case 5:
        return 'STEP 6/9: KEEP DRONE-02 AHEAD UNTIL LOCKED. TAP MISSILE [F] TO FIRE';
      case 6:
        return 'STEP 7/9: INCOMING MISSILE! SNAP ROLL [Q / E / ROLL] AS RINGS MEET';
      case 7:
        return 'STEP 8/9: COUNTER READY! TAP MISSILE [F] TO RELEASE A FREE SALVO';
      case 8:
        return 'STEP 9/9: ACTIVATE TACTICAL KILL-STREAK [1 OR 2]';
      default:
        return 'TUTORIAL COMPLETE!';
    }
  }

  finishMatch(won: boolean): void {
    if (this.screen === 'results') return;
    this.screen = 'results';
    this.mp.disconnect();
    this.input.resetAll();
    this.audio.setMusicMode('menu');
    if (won) this.audio.playVictory();
    else this.audio.playDefeat();

    const previousLevel = this.saveStore.profile.level;
    const reward = this.saveStore.recordMatchOutcome({
      modeLabel: this.modeLabel,
      kills: this.player.kills,
      deaths: this.player.deaths,
      dodges: this.playerDodges,
      won,
      raidCleared: this.modeId === 'raid' && won
    });

    this.onMatchEnd?.({
      modeId: this.modeId,
      modeLabel: this.modeLabel,
      won,
      score: [...this.score],
      kills: this.player.kills,
      deaths: this.player.deaths,
      dodges: this.playerDodges,
      sortie: this.sortie ? {
        elapsed: this.sortie.elapsed, status: this.sortie.status, reports: [...this.sortie.reports]
      } : undefined,
      eligibleAirframes: AIRCRAFT_SPECS.filter(spec =>
        spec.unlockLevel > previousLevel && spec.unlockLevel <= this.saveStore.profile.level
      ).map(spec => spec.name),
      ...reward
    });
  }

  private renderScene(cam: CameraFrameParams, alpha: number, realDt: number): void {
    if (!this.renderer.beginScene(cam, this.simTime, CARRIER_ORIGIN, CARRIER_ORIGIN.yaw)) {
      return;
    }

    // 1. Elevated 3D Terrain Chunks with Frustum Culling & Distance LOD
    for (let i = 0; i < this.terrainEntries.length; i++) {
      const entry = this.terrainEntries[i];
      const dist = Math.hypot(entry.chunk.centerX - cam.pos.x, entry.chunk.centerZ - cam.pos.z);
      const mesh = dist > 2600 ? entry.lod1 : entry.lod0;
      composeTRSYawMat4(0, 0, 0, 0, 1, 1, 1, this.tmpMat);
      this.renderer.drawMesh(
        mesh,
        this.tmpMat,
        { x: entry.chunk.centerX, y: 80, z: entry.chunk.centerZ },
        entry.chunk.boundingRadius
      );
    }

    // 2. Static Naval & Harbor Structures (Carrier, Bridge, Port, Cranes, Ships)
    for (let i = 0; i < this.structureInstances.length; i++) {
      const st = this.structureInstances[i];
      const mesh = this.structureMeshes.get(st.meshKey);
      if (!mesh) continue;
      composeTRSYawMat4(st.x, st.y, st.z, st.yaw, 1, 1, 1, this.tmpMat);
      this.renderer.drawMesh(mesh, this.tmpMat, { x: st.x, y: st.y + 18, z: st.z }, st.boundingRadius);
    }

    if (Math.hypot(cam.pos.x - CARRIER_ORIGIN.x, cam.pos.y - CARRIER_DECK_Y, cam.pos.z - CARRIER_ORIGIN.z) < 350) {
      for (const [i, offset] of [34, 67].entries()) {
        const hull = this.aircraftMeshes.get(`${AIRCRAFT_SPECS[i].id}-t0`)!.lod1;
        composeTRSYawMat4(-22, CARRIER_DECK_Y + 1.9, CARRIER_ORIGIN.z + offset, -0.26, 1, 1, 1, this.tmpMat);
        this.renderer.drawMesh(hull, this.tmpMat);
        this.renderer.drawMesh(this.gearMesh, this.tmpMat);
      }
      composeTRSYawMat4(7.4, CARRIER_DECK_Y, CARRIER_ORIGIN.z + 58, Math.PI - 0.3, 1, 1, 1, this.tmpMat);
      this.renderer.drawMesh(this.signaler, this.tmpMat);
      composeTRSYawMat4(-9, CARRIER_DECK_Y, CARRIER_ORIGIN.z + 9, -1.3, 1, 1, 1, this.tmpMat);
      this.renderer.drawMesh(this.technician, this.tmpMat);
    }

    // 3. Raid Boss & Turrets
    if (this.raidBoss && this.raidBoss.active) {
      composeTRSYawMat4(this.raidBoss.x, this.raidBoss.y, this.raidBoss.z, this.raidBoss.yaw, 1, 1, 1, this.tmpMat);
      this.renderer.drawMesh(
        this.raidBossMesh,
        this.tmpMat,
        { x: this.raidBoss.x, y: 35, z: this.raidBoss.z },
        160,
        this.raidBoss.hitFlash
      );
      for (const t of this.raidBoss.turrets) {
        if (!t.alive) continue;
        composeTRSYawMat4(t.worldX, t.worldY, t.worldZ, t.yaw, 1, 1, 1, this.tmpMat);
        this.renderer.drawMesh(
          this.raidTurretMesh,
          this.tmpMat,
          { x: t.worldX, y: t.worldY, z: t.worldZ },
          24
        );
      }
    }

    // 4. Aircraft, Landing Gear, Parachute, & Support Drones
    for (let i = 0; i < this.aircraft.length; i++) {
      const j = this.aircraft[i];
      const ix = lerp(j.prevX, j.x, alpha);
      const iy = lerp(j.prevY, j.y, alpha);
      const iz = lerp(j.prevZ, j.z, alpha);

      if (j.phase === 'ejected') {
        composeTRSYawMat4(ix, iy, iz, j.yaw, 1, 1, 1, this.tmpMat);
        this.renderer.drawMesh(this.parachuteMesh, this.tmpMat, { x: ix, y: iy + 3, z: iz }, 12);
        continue;
      }
      if (j.phase === 'destroyed') continue;

      // Skip drawing own fuselage when in cockpit view so camera isn't blocked
      const hideOwnHull = j.isPlayer && this.camera.mode === 'cockpit' && this.screen === 'play';

      const iyaw = wrapAngle(j.prevYaw + wrapAngle(j.yaw - j.prevYaw) * alpha);
      const ipitch = lerp(j.prevPitch, j.pitch, alpha);
      const iroll = wrapAngle(j.prevRoll + wrapAngle(j.roll - j.prevRoll) * alpha);

      if (!hideOwnHull) {
        const key = (j.isPlayer || !j.isBot) ? `${j.spec.id}-p${j.liveryIndex}` : `${j.spec.id}-t${j.team}`;
        const meshPair = this.aircraftMeshes.get(key);
        if (meshPair) {
          const dist = Math.hypot(ix - cam.pos.x, iy - cam.pos.y, iz - cam.pos.z);
          const mesh = dist > 550 ? meshPair.lod1 : meshPair.lod0;
          composeAircraftModelMat4({ x: ix, y: iy, z: iz }, iyaw, ipitch, iroll, 1, 1, 1, this.tmpMat);
          if (j.isPlayer && (j.phase === 'carrier_ready' || j.phase === 'carrier_roll')) {
            this.renderer.drawDeckShadow(mesh, this.tmpMat, CARRIER_DECK_Y);
          }
          this.renderer.drawMesh(
            mesh,
            this.tmpMat,
            { x: ix, y: iy, z: iz },
            14,
            j.hitFlash,
            j.shieldTimer > 0 ? 1.0 : 0.0
          );
          const onInspectionStand = this.screen === 'hangar';
          if (onInspectionStand || j.phase === 'airborne' || j.phase === 'carrier_roll' || j.phase === 'stalled') {
            drawEngineExhaust(this.renderer.particles, this.tmpMat, j.spec.id, j.boosting, this.simTime, onInspectionStand);
          }
          if (j.gearDeployed > 0.15) {
            composeAircraftModelMat4(
              { x: ix, y: iy, z: iz },
              iyaw,
              ipitch,
              iroll,
              1,
              j.gearDeployed,
              1,
              this.tmpMat
            );
            this.renderer.drawMesh(this.gearMesh, this.tmpMat, { x: ix, y: iy, z: iz }, 10);
          }
        }
      }

      // Support drone orbiting jet
      if (j.droneTimer > 0) {
        const dx = ix + Math.cos(j.droneAngle) * 10;
        const dy = iy + 4;
        const dz = iz + Math.sin(j.droneAngle) * 10;
        composeTRSYawMat4(dx, dy, dz, j.droneAngle + Math.PI * 0.5, 1, 1, 1, this.tmpMat);
        this.renderer.drawMesh(this.droneMesh, this.tmpMat, { x: dx, y: dy, z: dz }, 6);
      }

      // Wingtip contrail ribbons
      for (let t = 1; t < j.trails.length; t++) {
        const a = j.trails[t - 1];
        const b = j.trails[t];
        const fade0 = clamp(1 - a.age / 0.95, 0, 1) * 0.65;
        const fade1 = clamp(1 - b.age / 0.95, 0, 1) * 0.65;
        this.renderer.particles.pushSegmentQuad(
          a.lx,
          a.ly,
          a.lz,
          b.lx,
          b.ly,
          b.lz,
          0.26,
          cam.right.x,
          cam.right.y,
          cam.right.z,
          0.92,
          0.96,
          1.0,
          fade0,
          fade1
        );
        this.renderer.particles.pushSegmentQuad(
          a.rx,
          a.ry,
          a.rz,
          b.rx,
          b.ry,
          b.rz,
          0.26,
          cam.right.x,
          cam.right.y,
          cam.right.z,
          0.92,
          0.96,
          1.0,
          fade0,
          fade1
        );
      }

    }

    // 5. Homing Missiles
    for (const m of this.combat.missiles) {
      if (!m.active) continue;
      composeAircraftModelMat4({ x: m.x, y: m.y, z: m.z }, m.yaw, m.pitch, 0, 1.3, 1.3, 1.3, this.tmpMat);
      this.renderer.drawMesh(this.missileMesh, this.tmpMat, { x: m.x, y: m.y, z: m.z }, 4);
    }

    // 6. GPU-Instanced Batches (Trees, Harbor Containers, Channel Buoys, Tracer Bolts)
    this.bulletBatch.clear();
    for (const b of this.combat.bullets) {
      if (!b.active) continue;
      const yaw = Math.atan2(b.vx, -b.vz);
      const horiz = Math.hypot(b.vx, b.vz) || 1;
      const pitch = Math.atan2(b.vy, horiz);
      composeAircraftModelMat4({ x: b.x, y: b.y, z: b.z }, yaw, pitch, 0, 1, 1, 1, this.tmpMat);
      this.bulletBatch.pushMatrix(this.tmpMat, 1, 0.9, 0.35, b.team === 1 ? 0.6 : 0);
    }

    this.renderer.prepareInstancedPass(cam.viewProj);
    this.renderer.drawInstancedBatch(this.treeBatch, cam.pos);
    this.renderer.drawInstancedBatch(this.containerBatch, cam.pos);
    this.renderer.drawInstancedBatch(this.buoyBatch, cam.pos);
    this.renderer.drawInstancedBatch(this.bulletBatch, cam.pos);

    // 7. Pooled 3D Particles
    for (const p of this.combat.particles) {
      if (!p.active) continue;
      const lifeRatio = clamp(p.life / p.maxLife, 0, 1);
      this.renderer.particles.pushParticle(p.x, p.y, p.z, p.size, p.r, p.g, p.b, p.a * lifeRatio);
    }

    this.renderer.endScene(
      cam,
      this.damageVignette,
      this.counterPulse,
      this.renderer.stats.cpuFrameMs,
      realDt
    );
  }

  private buildHudSnapshot(): HudSnapshot {
    const p = this.player;
    let warningText = '';
    if (p.incomingMissileId) {
      const inWin = p.incomingRingProgress >= 0.56 && p.incomingRingProgress <= 0.96;
      warningText = inWin ? 'ROLL NOW TO EVADE!' : 'MISSILE INBOUND!';
    } else if (p.counterWindowTimer > 0) {
      warningText = 'COUNTER READY — FIRE MISSILE (x3)!';
    } else if (p.phase === 'stalled') {
      warningText = 'STALL! ACCELERATE / NOSE DOWN';
    } else if (p.cannonReloadTimer > 0) {
      warningText = `RELOADING CANNON ${p.cannonReloadTimer.toFixed(1)}S`;
    } else if (p.phase === 'airborne' && p.y < 38 && p.pitch < -0.05) {
      warningText = 'PULL UP!';
    } else if (Math.hypot(p.x, p.z) > 4050) {
      warningText = 'RETURN TO COMBAT ZONE';
    }

    return {
      screen: this.screen,
      modeId: this.modeId,
      modeLabel: this.modeLabel,
      sortie: this.sortie,
      score: [...this.score],
      timeRemaining: this.timeRemaining,
      wave: this.wave,
      livesRemaining: this.livesRemaining,
      bannerText:
        p.phase === 'ejected'
          ? `SHOT DOWN BY ${p.killedBy}`
          : this.bannerTimer > 0
            ? this.bannerText
            : '',
      warningText: this.mp.reconnecting ? 'RECONNECTING TO SQUADRON' : warningText,
      takeoffCharge: p.throttleCharge,
      showTakeoff: p.phase === 'carrier_ready',
      tutorialText: this.modeId === 'tutorial' ? this.getTutorialPrompt() : '',
      player: p,
      raidBoss: this.raidBoss,
      killFeed: this.combat.killFeed,
      streakSlots: this.saveStore.profile.streakSlots,
      showPerf: this.showPerfOverlay
    };
  }

  getDebugSnapshot() {
    return {
      screen: this.screen,
      modeId: this.modeId,
      cameraMode: this.camera.mode,
      player: {
        x: Number(this.player.x.toFixed(2)),
        y: Number(this.player.y.toFixed(2)),
        z: Number(this.player.z.toFixed(2)),
        yaw: Number(this.player.yaw.toFixed(3)),
        pitch: Number(this.player.pitch.toFixed(3)),
        roll: Number(this.player.roll.toFixed(3)),
        speed: Number(this.player.speed.toFixed(1)),
        hp: this.player.hp,
        ammo: this.player.ammo,
        missiles: this.player.missiles,
        lockProgress: this.player.lockProgress,
        lockedTargetId: this.player.lockedTargetId,
        pinnedTargetId: this.player.pinnedTargetId,
        locks: this.player.lockIds.map((targetId, i) => ({targetId, progress: this.player.lockProgresses[i]})),
        missileHeld: this.lastInput.pilot.missileHeld === true,
        missileCooldown: this.player.missileCooldown,
        phase: this.player.phase,
        kills: this.player.kills
      },
      renderStats: { ...this.renderer.stats },
      targetMarkers: this.hudOverlay.targetMarkers,
      activeMissiles: this.combat.missiles.filter(m => m.active).map(({id, ownerId, targetId, x, y, z}) => ({id, ownerId, targetId, x, y, z})),
      raidTurrets: this.raidBoss?.turrets.map(({id, hp}) => ({id, hp})),
      aircraftCount: this.aircraft.length,
      sortie: this.sortie && {
        status: this.sortie.status,
        confirmed: this.sortie.reports.length,
        target: this.sortie.activeContact && {
          callsign: this.sortie.activeContact.callsign, hp: this.sortie.activeContact.hp,
          yaw: this.sortie.activeContact.yaw, pitch: this.sortie.activeContact.pitch, speed: this.sortie.activeContact.speed,
          x: this.sortie.activeContact.x, y: this.sortie.activeContact.y, z: this.sortie.activeContact.z
        }
      },
      room: this.mp.connected ? { code: this.mp.roomCode, pilot: this.mp.id, team: this.player.team,
        humanPilots: this.aircraft.filter(jet => !jet.isBot).length } : null,
      storageAvailable: this.saveStore.storageAvailable,
      inputSteer: this.lastInput ? [this.lastInput.pilot.steerX, this.lastInput.pilot.steerY] : [0, 0]
    };
  }
}

import { AIRCRAFT_SPECS, LIVERIES } from '../aircraft/aircraftConfig';
import type { AiDifficulty } from '../ai/aiPilot';
import type { CameraMode } from '../camera/cameraController';
import { STREAK_CATALOG, type StreakId } from '../combat/combatSystem';
import { TARGETING } from '../combat/targetingConfig';
import type { GameEngine, GameModeId, HudSnapshot, MatchSummary } from '../core/gameEngine';
import { DEFAULT_KEY_BINDINGS, type KeyBindings } from '../input/inputManager';
import { isMultiplayerConfigured } from '../networking/multiplayerClient';
import { fetchLeaderboard, isSupabaseConfigured } from '../networking/supabaseClient';
import { getPilotRank, PILOT_RANKS, xpNeededForLevel } from '../persistence/saveStore';
import type { AssistMode } from '../physics/flightPhysics';
import type { QualityPreset, WeatherPreset } from '../renderer';
import { MENU_ICONS, PIXEL_ICONS, pixelLogoSvg, squadronMark } from './pixelIcons';
import { BREAKWATER_CONTACTS, BREAKWATER_NAME, BREAKWATER_TIME } from '../modes/breakwater';
import { createSortieChart } from './sortieChart';

const htmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeText = (value: string) => value.replace(/[&<>"']/g, char => htmlEntities[char]);
const clockTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const keyLabel = (code: string) => escapeText(code.replace(/^(Key|Digit)/, '').replace(/^(Shift|Control|Alt)(Left|Right)$/, '$1').toUpperCase());

const LOADING_TIPS = [
  'Fly low through the eastern canyon pass to break an enemy missile lock.',
  'Watch the converging yellow and red rings — Snap Roll [Q/E] right as they meet to evade!',
  'A successful timed missile dodge opens a 3-second COUNTER window firing 3 free missiles.',
  'Keep speed above stall threshold or dive slightly to recover energy.',
  'You can fly directly under or over the red harbor suspension bridge.',
  'Hold Boost [Shift] on the carrier deck to charge your catapult take-off.'
];

type ActiveModal =
  | 'none'
  | 'lobby'
  | 'hangar'
  | 'profile'
  | 'settings'
  | 'controls'
  | 'intel'
  | 'pause'
  | 'results';

export class GameUi {
  private readonly root: HTMLElement;
  private readonly engine: GameEngine;
  private activeModal: ActiveModal = 'none';
  private selectedLobbyMode: GameModeId = 'dogfight';
  private roomCodeInput = '';
  private hangarTab: 'airframe' | 'loadout' = 'airframe';
  private intelTab: 'keys' | 'pad' | 'touch' = 'keys';
  private profileTab: 'overview' | 'ranks' | 'history' | 'leaderboard' = 'overview';
  private rebindTarget: keyof KeyBindings | null = null;
  private lastResult: MatchSummary | null = null;
  private tipIndex = 0;
  private tipTimer = 0;

  // Persistent HUD DOM references for fast zero-rebuild updates
  private hudBuilt = false;
  private lastHudUpdate = -Infinity;
  private lastDiagnosticUpdate = -Infinity;
  private hudEl!: HTMLElement;
  private hudScoreEl!: HTMLElement;
  private hudBrief!: HTMLElement | null;
  private sortieChart?: HTMLCanvasElement;
  private hudObjective!: HTMLElement | null;
  private lastFeedHtml = '';
  private lastBossStatus = '';
  private hudBannerEl!: HTMLElement;
  private hudTakeoffWrap!: HTMLElement;
  private hudTakeoffBlocks: HTMLElement[] = [];
  private hudWarningEl!: HTMLElement;
  private hudTutorialEl!: HTMLElement;
  private hudKillFeedEl!: HTMLElement;
  private hudBossEl!: HTMLElement;
  private hudPerfEl!: HTMLElement;
  private hudSpdEl!: HTMLElement;
  private hudAltEl!: HTMLElement;
  private hudHpEl!: HTMLElement;
  private hudAmmoEl!: HTMLElement;
  private hudMslEl!: HTMLElement;
  private hudMissileButton!: HTMLButtonElement;
  private hudRadarPanel!: HTMLElement;
  private hudLockCount!: HTMLElement;
  private hudLockEvent!: HTMLElement;
  private hudMissileStatus!: HTMLElement;
  private readonly hudCompletedTracks = new Set<string>();
  private hudLockEventUntil = 0;
  private hudBoostSegs: HTMLElement[] = [];
  private hudMobSpd!: HTMLElement;
  private hudMobAlt!: HTMLElement;
  private hudMobAmmo!: HTMLElement;
  private hudMobMslSegs: HTMLElement[] = [];
  private hudMobHpSegs: HTMLElement[] = [];
  private hudMobBoostSegs: HTMLElement[] = [];
  private hudStreakBtns: HTMLElement[] = [];
  private hudMobStreakBtns: HTMLElement[] = [];

  constructor(root: HTMLElement, engine: GameEngine) {
    this.root = root;
    this.engine = engine;
  }

  private playClick(): void {
    this.engine.audio.playUiClick();
  }

  showLoading(): void {
    this.tipIndex = Math.floor(Math.random() * LOADING_TIPS.length);
    this.root.innerHTML = `
      <div id="loading-screen">
        ${pixelLogoSvg()}
        <div class="hl-tagline">OWN THE SKIES. BREAK THE FORMATION.</div>
        <div class="hl-progress-wrap"><div id="ld-bar" class="hl-progress-bar"></div></div>
        <div id="ld-status" style="font-size:12px;color:#38d9ff">INITIALIZING ENGINE...</div>
        <div class="hl-tip-box"><b>FLIGHT TIP</b><span id="ld-tip">${LOADING_TIPS[this.tipIndex]}</span></div>
      </div>
    `;
    this.tipTimer = window.setInterval(() => {
      this.tipIndex = (this.tipIndex + 1) % LOADING_TIPS.length;
      const tipEl = document.getElementById('ld-tip');
      if (tipEl) tipEl.textContent = LOADING_TIPS[this.tipIndex];
    }, 2400);
  }

  updateLoading(pct: number, status: string): void {
    const bar = document.getElementById('ld-bar');
    const st = document.getElementById('ld-status');
    if (bar) bar.style.width = `${pct}%`;
    if (st) st.textContent = status;
  }

  showMainMenu(): void {
    if (this.tipTimer) {
      clearInterval(this.tipTimer);
      this.tipTimer = 0;
    }
    this.activeModal = 'none';
    this.hudBuilt = false;
    this.renderMainMenu();
  }

  private renderMainMenu(): void {
    const p = this.engine.saveStore.profile;
    const rank = getPilotRank(p.level);
    const jet = AIRCRAFT_SPECS[p.selectedJet] ?? AIRCRAFT_SPECS[0];
    const storageNotice = this.engine.saveStore.storageAvailable
      ? ''
      : '<span class="storage-notice">Progress lasts for this session.</span>';

    this.root.innerHTML = `
      <main class="deck-screen">
        <header class="deck-header">
          <div class="deck-station">${squadronMark}<span>FLIGHT DECK</span></div>
          <button id="btn-profile" class="deck-profile" aria-label="Pilot record, ${rank.title}, level ${p.level}, ${p.credits} credits">
            ${MENU_ICONS.rank}<span class="pilot-name">${escapeText(p.callsign)}</span><b>LVL ${p.level}</b><span class="credit">$ ${p.credits}</span>
          </button>
        </header>
        <div class="deck-main">
          <div class="deck-title"><h1>${pixelLogoSvg()}</h1><div class="deck-subtitle"><i></i>AIR DOMINANCE<i></i></div></div>
          <nav class="deck-actions" aria-label="Flight deck">
            <button id="btn-practice" class="deck-action launch-action">${MENU_ICONS.sortie}<span class="sortie-action"><small>SOLO PRACTICE</small>${BREAKWATER_NAME}</span>${MENU_ICONS.arrow}</button>
            <button id="btn-play" class="deck-action">${MENU_ICONS.practice}<span>MULTIPLAYER</span>${MENU_ICONS.arrow}</button>
            <button id="btn-hangar" class="deck-action">${MENU_ICONS.hangar}<span>HANGAR</span>${MENU_ICONS.arrow}</button>
            <button id="btn-settings" class="deck-action">${MENU_ICONS.settings}<span>SETTINGS</span>${MENU_ICONS.arrow}</button>
          </nav>
        </div>
        <aside class="deck-airframe"><span class="airframe-caption">ACTIVE AIRCRAFT</span><b>${jet.name}</b><span>${jet.role}</span></aside>
        <footer class="deck-footer">
          <div><button id="btn-tutorial">${MENU_ICONS.sortie} FLIGHT SCHOOL</button><button id="btn-intel-main">${MENU_ICONS.manual} CONTROLS</button></div>
          ${storageNotice}
        </footer>
      </main>
    `;

    this.bind('btn-play', () => this.openModal('lobby'));
    this.bind('btn-practice', () => this.launchMode('practice'));
    this.bind('btn-tutorial', () => this.launchMode('tutorial'));
    this.bind('btn-hangar', () => {
      this.hangarTab = 'airframe';
      this.engine.enterHangar();
      this.openModal('hangar');
    });
    this.bind('btn-profile', () => this.openModal('profile'));
    this.bind('btn-settings', () => this.openModal('settings'));
    this.bind('btn-intel-main', () => this.openModal('intel'));
  }

  private bind(id: string, fn: () => void): void {
    const el = document.getElementById(id);
    if (el) {
      el.onclick = () => {
        this.playClick();
        fn();
      };
    }
  }

  private openModal(modal: ActiveModal): void {
    this.hudBuilt = false;
    this.activeModal = modal;
    if (modal === 'lobby') this.renderLobbyModal();
    else if (modal === 'hangar') this.renderHangarModal();
    else if (modal === 'profile') this.renderProfileModal();
    else if (modal === 'settings') this.renderSettingsModal();
    else if (modal === 'controls') this.renderControlsModal();
    else if (modal === 'intel') this.renderIntelModal(this.engine.screen === 'paused');
    else if (modal === 'pause') this.renderPauseModal();
    else if (modal === 'results') this.renderResultsModal();
  }

  private launchMode(mode: GameModeId, roomCode = ''): void {
    this.activeModal = 'none';
    this.engine.startMatch(mode, roomCode);
    this.buildHudDom();
  }

  private renderLobbyModal(): void {
    const p = this.engine.saveStore.profile;
    const mpConfigured = isMultiplayerConfigured();
    const modes: Array<{
      id: GameModeId;
      title: string;
      badge: string;
      desc: string;
      brief: string;
    }> = [
      {
        id: 'dogfight',
        title: '8v8 TEAM DOGFIGHT',
        badge: mpConfigured ? 'ONLINE / AI' : 'OFFLINE AI SKIRMISH',
        desc: 'Two teams · 75 kills · 5:00 timer',
        brief: mpConfigured ? 'Join a squadron in the public room or enter a code to fly with friends. AI wingmen fill open seats. First team to 75 wins.' : 'Fly from the carrier with seven AI wingmen against the opposing squadron. First team to 75 wins.'
      },
      {
        id: 'raid',
        title: 'RAID: AEGIS CITADEL',
        badge: 'BOSS ENCOUNTER · 3 LIVES',
        desc: 'Destroy turrets & Reactor Core',
        brief: 'Assault the armored twin-hull Dreadnought in the northern bay. Neutralize outer AA/SAM turrets (Phase 1) to expose the Reactor Core (Phase 2). 3 lives.'
      },
      {
        id: 'survival',
        title: 'SURVIVAL WAVES',
        badge: '5 ESCALATING WAVES',
        desc: 'Endurance defense · 3 lives',
        brief: 'Hold the harbor airspace against 5 increasingly aggressive AI squadrons. Hull partially repairs between waves.'
      },
      {
        id: 'practice',
        title: BREAKWATER_NAME,
        badge: 'SOLO PRACTICE',
        desc: 'Low-pressure gunnery & lock training',
        brief: 'Launch from the carrier and intercept two training contacts in the north channel. The flight clock starts at wheels-up.'
      },
      {
        id: 'freeflight',
        title: 'FREE FLIGHT',
        badge: 'UNARMED EXPLORATION',
        desc: 'Tour canyons, bridge & harbor',
        brief: 'Airborne launch over the archipelago with zero combat pressure. Fly under the suspension bridge or carve through the eastern canyon.'
      },
      {
        id: 'tutorial',
        title: 'INTERACTIVE TUTORIAL',
        badge: '9 GUIDED STEPS',
        desc: 'Carrier take-off to counter-salvo',
        brief: 'Guided flight school covering catapult launch, banking, afterburners, camera views, cannons, missiles, timed dodge rings, and kill-streaks.'
      }
    ];
    const current = modes.find((m) => m.id === this.selectedLobbyMode) ?? modes[0];
    const weathers: Array<{ id: WeatherPreset; label: string }> = [
      { id: 0, label: 'DAYLIGHT' },
      { id: 1, label: 'AMBER DUSK' },
      { id: 2, label: 'STORM FRONT' }
    ];
    const diffs: AiDifficulty[] = ['recruit', 'veteran', 'ace'];

    this.root.innerHTML = `
      <div class="hl-modal-wrap">
        <div class="hl-panel hl-modal">
          <div class="hl-topbar">
            <div>
              <div style="font-size:18px;color:#ffd23f">SORTIE BRIEFING & MODE SELECT</div>
              <div style="font-size:11px;color:#9cb2c4">DAILY MISSION: ${p.dailyMission.description} (${p.dailyMission.progress}/${p.dailyMission.target})</div>
            </div>
            <button class="hl-btn hud-btn-sm" id="btn-back-main">BACK</button>
          </div>

          <div class="hl-mode-grid">
            ${modes
              .map(
                (m) => `
              <button class="hl-btn hl-mode-card ${m.id === this.selectedLobbyMode ? 'hl-btn-active' : ''}" data-mode="${m.id}">
                <span class="hl-badge">${m.badge}</span>
                <b>${m.title}</b>
                <small>${m.desc}</small>
              </button>
            `
              )
              .join('')}
          </div>

          <div class="hl-panel" style="padding:10px;font-size:12px;line-height:1.45">
            <div style="color:#38d9ff;margin-bottom:4px">MISSION BRIEFING — ${current.title}</div>
            <div>${current.brief}</div>
          </div>

          <div class="hl-row" style="flex-wrap:wrap">
            <div style="flex:1;min-width:210px">
              <div style="font-size:11px;color:#9cb2c4;margin-bottom:4px">WEATHER / LIGHTING</div>
              <div class="hl-row">
                ${weathers
                  .map(
                    (w) => `<button class="hl-btn hud-btn-sm ${p.settings.weather === w.id ? 'hl-btn-active' : ''}" data-w="${w.id}">${w.label}</button>`
                  )
                  .join('')}
              </div>
            </div>
            <div style="flex:1;min-width:210px">
              <div style="font-size:11px;color:#9cb2c4;margin-bottom:4px">AI PILOT SKILL</div>
              <div class="hl-row">
                ${diffs
                  .map(
                    (d) => `<button class="hl-btn hud-btn-sm ${p.settings.difficulty === d ? 'hl-btn-active' : ''}" data-diff="${d}">${d.toUpperCase()}</button>`
                  )
                  .join('')}
              </div>
            </div>
          </div>

          ${
            current.id !== 'dogfight' ? '' : mpConfigured
              ? `<div class="room-select">
                  <label for="inp-room">ROOM CODE</label>
                  <input id="inp-room" maxlength="16" autocomplete="off" placeholder="PUBLIC" value="${escapeText(this.roomCodeInput)}" />
                </div>`
              : `<div class="hl-badge">OFFLINE · AI SQUADRONS</div>`
          }

          <button class="hl-btn hl-btn-primary" id="btn-launch-sortie">${current.id === 'dogfight' && mpConfigured ? 'JOIN SQUADRON' : 'LAUNCH SORTIE'}</button>
        </div>
      </div>
    `;

    this.bind('btn-back-main', () => {
      if (this.engine.screen === 'hangar') this.engine.startMenuAttract();
      this.showMainMenu();
    });
    const roomField = this.root.querySelector<HTMLInputElement>('#inp-room');
    if (roomField) roomField.oninput = () => { this.roomCodeInput = roomField.value; };
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        this.selectedLobbyMode = el.dataset.mode as GameModeId;
        this.renderLobbyModal();
      };
    });
    this.root.querySelectorAll<HTMLElement>('[data-w]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        p.settings.weather = Number(el.dataset.w) as WeatherPreset;
        this.engine.saveStore.save();
        this.engine.applySettingsFromProfile();
        this.renderLobbyModal();
      };
    });
    this.root.querySelectorAll<HTMLElement>('[data-diff]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        p.settings.difficulty = el.dataset.diff as AiDifficulty;
        this.engine.saveStore.save();
        this.renderLobbyModal();
      };
    });
    this.bind('btn-launch-sortie', () => {
      const inp = document.getElementById('inp-room') as HTMLInputElement | null;
      if (inp) this.roomCodeInput = inp.value.trim().toUpperCase();
      this.launchMode(this.selectedLobbyMode, this.roomCodeInput);
    });
  }

  private renderHangarModal(): void {
    const p = this.engine.saveStore.profile;
    const spec = this.engine.player.spec;
    const owned = p.ownedJets[spec.index];
    const curLiv = this.engine.player.liveryIndex;

    const statBar = (label: string, val: number) => `
      <div class="hl-stat-row">
        <span>${label}</span>
        <div class="hl-bar-track"><div class="hl-bar-fill" style="width:${val}%"></div></div>
        <span style="width:28px;text-align:right">${val}</span>
      </div>
    `;

    const allStreaks: StreakId[] = ['shield', 'drone', 'repair', 'jammer'];

    this.root.innerHTML = `
      <div class="hl-overlay-screen hangar-screen">
        <div class="hl-topbar">
          <div class="hl-panel hl-pilot-chip">
            ${MENU_ICONS.hangar}<span>HANGAR</span>
            <span class="credit">$${p.credits}</span>
            <span>LVL ${p.level}</span>
          </div>
          <div style="display:flex;gap:8px">
            <button class="hl-btn hud-btn-sm" aria-label="Rotate aircraft left" id="btn-rot-l">&lt;</button>
            <button class="hl-btn hud-btn-sm" aria-label="Rotate aircraft right" id="btn-rot-r">&gt;</button>
            <button class="hl-btn hud-btn-sm" id="btn-hangar-back">DONE</button>
          </div>
        </div>

        <div class="hangar-callout"><strong>${spec.name}</strong><span>${spec.role}</span></div>
        <div class="hl-panel hl-hangar-layout">
          <div class="hl-row hangar-tabs">
            <button class="hl-btn hud-btn-sm ${this.hangarTab === 'airframe' ? 'hl-btn-active' : ''}" id="btn-hangar-airframe">AIRFRAME</button>
            <button class="hl-btn hud-btn-sm ${this.hangarTab === 'loadout' ? 'hl-btn-active' : ''}" id="btn-hangar-loadout">LOADOUT</button>
          </div>
          <div class="hangar-page" ${this.hangarTab === 'airframe' ? '' : 'hidden'}>
            <div class="hl-row">
              ${AIRCRAFT_SPECS.map((a) => {
                const isSel = a.index === spec.index;
                const isOwned = p.ownedJets[a.index];
                return `<button class="hl-btn hud-btn-sm ${isSel ? 'hl-btn-active' : ''}" data-jet="${a.index}">
                  ${a.name}<br><small>${isOwned ? (isSel ? 'EQUIPPED' : 'OWNED') : `$${a.unlockCost} · LVL ${a.unlockLevel}`}</small>
                </button>`;
              }).join('')}
            </div>

            <div style="font-size:11px;color:#9cb2c4;line-height:1.4">${spec.description}</div>

            ${statBar('TOP SPEED', spec.uiStats.speed)}
            ${statBar('ACCELERATION', spec.uiStats.acceleration)}
            ${statBar('MANEUVERABILITY', spec.uiStats.maneuverability)}
            ${statBar('DURABILITY', spec.uiStats.durability)}
            ${statBar('FIREPOWER', spec.uiStats.firepower)}

            <div style="font-size:11px;color:#9cb2c4">LIVERY PAINT</div>
            <div class="hl-row">
              ${LIVERIES.map(
                (lv, i) => `<button class="hl-btn hud-btn-sm ${curLiv === i ? 'hl-btn-active' : ''}" data-liv="${i}">${lv.name.split(' ')[0]}</button>`
              ).join('')}
            </div>
          </div>

          <div class="hangar-page" ${this.hangarTab === 'loadout' ? '' : 'hidden'}>
            <div>
              <div style="font-size:12px;color:#38d9ff;margin-bottom:6px">KILL-STREAK ABILITY LOADOUT</div>
              ${([0, 1] as const)
                .map(
                  (slot) => `
                <div style="margin-bottom:8px">
                  <div style="font-size:11px;color:#9cb2c4;margin-bottom:3px">SLOT ${slot + 1} (KEY [${slot + 1}])</div>
                  <div class="hl-row">
                    ${allStreaks
                      .map((sid) => {
                        const active = p.streakSlots[slot] === sid;
                        return `<button class="hl-btn hud-btn-sm ${active ? 'hl-btn-active' : ''}" data-slot="${slot}" data-sid="${sid}">${STREAK_CATALOG[sid].name.split(' ')[0]}</button>`;
                      })
                      .join('')}
                  </div>
                </div>
              `
                )
                .join('')}
              <div class="hl-panel" style="padding:8px;font-size:11px;color:#9cb2c4">
                <div><b>SLOT 1:</b> ${STREAK_CATALOG[p.streakSlots[0]].name} (${STREAK_CATALOG[p.streakSlots[0]].costKills} kills) — ${STREAK_CATALOG[p.streakSlots[0]].shortDesc}</div>
                <div style="margin-top:4px"><b>SLOT 2:</b> ${STREAK_CATALOG[p.streakSlots[1]].name} (${STREAK_CATALOG[p.streakSlots[1]].costKills} kills) — ${STREAK_CATALOG[p.streakSlots[1]].shortDesc}</div>
              </div>
            </div>

          </div>
            ${
              owned
                ? `<button class="hl-btn hl-btn-primary" id="btn-hangar-fly">FLY ${BREAKWATER_NAME}</button>`
                : `<button class="hl-btn hl-btn-primary" id="btn-buy-jet">UNLOCK ${spec.name} ($${spec.unlockCost} · REQ LVL ${spec.unlockLevel})</button>`
            }
        </div>
      </div>
    `;

    this.bind('btn-hangar-airframe', () => { this.hangarTab = 'airframe'; this.renderHangarModal(); });
    this.bind('btn-hangar-loadout', () => { this.hangarTab = 'loadout'; this.renderHangarModal(); });
    this.bind('btn-rot-l', () => {
      this.engine.hangarOrbitAngle -= 0.6;
    });
    this.bind('btn-rot-r', () => {
      this.engine.hangarOrbitAngle += 0.6;
    });
    this.bind('btn-hangar-back', () => {
      this.engine.startMenuAttract();
      this.showMainMenu();
    });
    this.bind('btn-hangar-fly', () => this.launchMode('practice'));

    this.root.querySelectorAll<HTMLElement>('[data-jet]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        const idx = Number(el.dataset.jet);
        if (p.ownedJets[idx]) {
          p.selectedJet = idx;
          this.engine.saveStore.save();
          this.engine.refreshHangarPreview();
        } else {
          this.engine.player.spec = AIRCRAFT_SPECS[idx] ?? AIRCRAFT_SPECS[0];
          this.engine.player.liveryIndex = p.liveries[idx] ?? 0;
        }
        this.renderHangarModal();
      };
    });

    this.root.querySelectorAll<HTMLElement>('[data-liv]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        const paint = Number(el.dataset.liv);
        this.engine.player.liveryIndex = paint;
        if (owned) {
          p.liveries[spec.index] = paint;
          this.engine.saveStore.save();
        }
        this.renderHangarModal();
      };
    });

    this.root.querySelectorAll<HTMLElement>('[data-slot]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        const slot = Number(el.dataset.slot) as 0 | 1;
        const sid = el.dataset.sid as StreakId;
        p.streakSlots[slot] = sid;
        this.engine.saveStore.save();
        this.renderHangarModal();
      };
    });

    const buyBtn = document.getElementById('btn-buy-jet');
    if (buyBtn) {
      buyBtn.onclick = () => {
        this.playClick();
        if (p.level >= spec.unlockLevel && p.credits >= spec.unlockCost) {
          p.credits -= spec.unlockCost;
          p.ownedJets[spec.index] = true;
          p.selectedJet = spec.index;
          p.liveries[spec.index] = curLiv;
          this.engine.saveStore.save();
          this.engine.refreshHangarPreview();
          this.renderHangarModal();
        } else {
          buyBtn.textContent = `NEED LVL ${spec.unlockLevel} & $${spec.unlockCost}`;
        }
      };
    }

  }

  private renderProfileModal(): void {
    const p = this.engine.saveStore.profile;
    const rank = getPilotRank(p.level);
    const nextXp = xpNeededForLevel(p.level);

    let bodyHtml = '';
    if (this.profileTab === 'overview') {
      bodyHtml = `
        <div class="hl-row" style="align-items:center">
          <input id="inp-callsign" aria-label="Pilot callsign" value="${escapeText(p.callsign)}" maxlength="12" style="padding:8px;background:#07131e;color:#fff;border:2px solid #3b6f84;font-family:inherit" />
          <button class="hl-btn hud-btn-sm" id="btn-save-cs">UPDATE CALLSIGN</button>
        </div>
        <div class="hl-panel" style="padding:10px;font-size:12px;line-height:1.6">
          <div>RANK: <b style="color:#38d9ff">${rank.title}</b> (LEVEL ${p.level})</div>
          <div>XP PROGRESS: ${p.xp} / ${nextXp} · CREDITS: <b style="color:#ffd23f">$${p.credits}</b> · MEDAL SP: ${p.sp}</div>
          <div>CAREER: ${p.stats.matches} SORTIES · ${p.stats.wins} WINS · ${p.stats.kills} KILLS · ${p.stats.dodges} MISSILE DODGES · ${p.stats.raidClears} RAID CLEARS</div>
        </div>
        <div class="hl-panel" style="padding:10px;font-size:12px">
          <div style="color:#ff7a1f;margin-bottom:4px">DAILY MISSION (${p.dailyMission.claimed ? 'COMPLETED' : 'ACTIVE'})</div>
          <div>${p.dailyMission.description}: <b>${p.dailyMission.progress} / ${p.dailyMission.target}</b> (+${p.dailyMission.rewardXp} XP, +$${p.dailyMission.rewardCredits})</div>
        </div>
        <div class="hl-panel" style="padding:10px;font-size:12px">
          <div style="color:#38d9ff;margin-bottom:4px">ACHIEVEMENTS UNLOCKED (${p.achievements.length}/5)</div>
          <div>${p.achievements.length > 0 ? p.achievements.join(' · ') : 'Fly combat sorties to unlock pilot commendations.'}</div>
        </div>
      `;
    } else if (this.profileTab === 'ranks') {
      bodyHtml = `
        <table class="hl-table">
          <thead><tr><th>RANK TITLE</th><th>MIN LEVEL</th><th>STATUS</th></tr></thead>
          <tbody>
            ${PILOT_RANKS.map(
              (r) => `<tr><td>${r.title}</td><td>LVL ${r.minLevel}</td><td>${p.level >= r.minLevel ? '<span style="color:#3ddc84">EARNED</span>' : 'LOCKED'}</td></tr>`
            ).join('')}
          </tbody>
        </table>
      `;
    } else if (this.profileTab === 'history') {
      bodyHtml =
        p.history.length === 0
          ? `<div style="font-size:12px;color:#9cb2c4">No sorties recorded yet.</div>`
          : `<table class="hl-table">
              <thead><tr><th>TIME</th><th>MODE</th><th>JET</th><th>K/D</th><th>RESULT</th><th>REWARD</th></tr></thead>
              <tbody>
                ${p.history
                  .map(
                    (h) => `<tr><td>${h.timestamp}</td><td>${h.mode}</td><td>${h.aircraft}</td><td>${h.kills}/${h.deaths}</td><td style="color:${h.won ? '#3ddc84' : '#ff493b'}">${h.won ? 'WIN' : 'LOSS'}</td><td>+${h.xpEarned}XP $${h.creditsEarned}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>`;
    } else {
      bodyHtml = `<div id="lb-content" style="font-size:12px;color:#9cb2c4">${
        isSupabaseConfigured()
          ? 'Reading published squadron standings…'
          : 'This edition saves pilot progress on this device. Global standings are offline.'
      }</div>`;
    }

    this.root.innerHTML = `
      <div class="hl-modal-wrap">
        <div class="hl-panel hl-modal">
          <div class="hl-topbar">
            <div style="font-size:18px;color:#ffd23f">PILOT RECORD & PROGRESSION</div>
            <button class="hl-btn hud-btn-sm" id="btn-prof-close">BACK</button>
          </div>
          <div class="hl-row">
            ${(['overview', 'ranks', 'history', 'leaderboard'] as const)
              .map(
                (t) => `<button class="hl-btn hud-btn-sm ${this.profileTab === t ? 'hl-btn-active' : ''}" data-ptab="${t}">${t.toUpperCase()}</button>`
              )
              .join('')}
          </div>
          ${bodyHtml}
        </div>
      </div>
    `;

    this.bind('btn-prof-close', () => this.showMainMenu());
    this.root.querySelectorAll<HTMLElement>('[data-ptab]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        this.profileTab = el.dataset.ptab as typeof this.profileTab;
        this.renderProfileModal();
      };
    });

    const saveCs = document.getElementById('btn-save-cs');
    if (saveCs) {
      saveCs.onclick = () => {
        this.playClick();
        const inp = document.getElementById('inp-callsign') as HTMLInputElement | null;
        if (inp) {
          p.callsign = inp.value.trim().toUpperCase().replace(/[^A-Z0-9\-_]/g, '').slice(0, 12) || 'HAWK-01';
          this.engine.saveStore.save();
          this.renderProfileModal();
        }
      };
    }

    if (this.profileTab === 'leaderboard' && isSupabaseConfigured()) {
      void fetchLeaderboard().then((res) => {
        const box = document.getElementById('lb-content');
        if (!box) return;
        if (!res.ok || res.entries.length === 0) {
          box.textContent = res.ok ? 'No verified standings have been published yet.' : 'Standings unavailable. Your pilot record is saved on this device.';
          return;
        }
        box.innerHTML = `<table class="hl-table">
          <thead><tr><th>#</th><th>CALLSIGN</th><th>LVL</th><th>KILLS</th><th>WINS</th></tr></thead>
          <tbody>
            ${res.entries
              .map(
                (e, i) => `<tr><td>${i + 1}</td><td>${escapeText(e.callsign)}</td><td>${e.level}</td><td>${e.kills}</td><td>${e.wins}</td></tr>`
              )
              .join('')}
          </tbody>
        </table>`;
      });
    }
  }

  private renderSettingsModal(): void {
    const s = this.engine.saveStore.profile.settings;
    const volRow = (label: string, key: 'masterVol' | 'musicVol' | 'sfxVol', val: number) => {
      const lit = Math.round(val * 10);
      return `
        <div style="display:flex;align-items:center;gap:8px">
          <span style="width:92px;font-size:12px">${label}</span>
          <button class="hl-btn hud-btn-sm" data-vol="${key}" data-dir="-1">-</button>
          <div class="hl-volume-ticks">${Array.from({ length: 10 }, (_, i) => `<span class="${i < lit ? 'lit' : ''}"></span>`).join('')}</div>
          <button class="hl-btn hud-btn-sm" data-vol="${key}" data-dir="1">+</button>
        </div>
      `;
    };

    const inGame = this.engine.screen === 'paused';

    this.root.innerHTML = `
      <div class="hl-modal-wrap">
        <div class="hl-panel hl-modal">
          <div class="hl-topbar">
            <div style="font-size:18px;color:#ffd23f">SYSTEM SETTINGS</div>
            <button class="hl-btn hud-btn-sm" id="btn-set-done">DONE</button>
          </div>

          <div style="font-size:11px;color:#9cb2c4">FLIGHT ASSISTANCE</div>
          <div class="hl-row">
            ${(['auto', 'expert', 'easy'] as AssistMode[])
              .map(
                (m) => `<button class="hl-btn hud-btn-sm ${s.assistMode === m ? 'hl-btn-active' : ''}" data-assist="${m}">${m.toUpperCase()}</button>`
              )
              .join('')}
          </div>

          <div class="hl-row">
            <div style="flex:1">
              <div style="font-size:11px;color:#9cb2c4;margin-bottom:4px">PUSH UP</div>
              <div class="hl-row">
                <button class="hl-btn hud-btn-sm ${s.invertY ? 'hl-btn-active' : ''}" id="btn-inv-dive">DIVE</button>
                <button class="hl-btn hud-btn-sm ${!s.invertY ? 'hl-btn-active' : ''}" id="btn-inv-climb">CLIMB</button>
              </div>
            </div>
            <div style="flex:1">
              <div style="font-size:11px;color:#9cb2c4;margin-bottom:4px">START CAMERA</div>
              <div class="hl-row">
                ${(['behind', 'above', 'cockpit'] as CameraMode[])
                  .map(
                    (v) => `<button class="hl-btn hud-btn-sm ${s.startView === v ? 'hl-btn-active' : ''}" data-view="${v}">${v.toUpperCase()}</button>`
                  )
                  .join('')}
              </div>
            </div>
          </div>

          <div class="hl-row">
            <div style="flex:1">
              <div style="font-size:11px;color:#9cb2c4;margin-bottom:4px">PIXEL DENSITY</div>
              <div class="hl-row">
                ${(['auto', 'high', 'low'] as QualityPreset[])
                  .map(
                    (q) => `<button class="hl-btn hud-btn-sm ${s.quality === q ? 'hl-btn-active' : ''}" data-qual="${q}">${q.toUpperCase()}</button>`
                  )
                  .join('')}
              </div>
            </div>
            <div style="flex:1">
              <div style="font-size:11px;color:#9cb2c4;margin-bottom:4px">INPUT & CONTROLS</div>
              <div class="hl-row">
                <button class="hl-btn hud-btn-sm ${s.mouseFlight ? 'hl-btn-active' : ''}" id="btn-mouse-flt">MOUSE STEER: ${s.mouseFlight ? 'ON' : 'OFF'}</button>
                <button class="hl-btn hud-btn-sm" id="btn-edit-keys">EDIT KEYS</button>
              </div>
            </div>
          </div>

          <div class="hl-row" aria-label="Frame rate target">
            <span>FRAME RATE</span>
            ${([30, 60] as const).map(fps => `<button class="hl-btn hud-btn-sm ${s.targetFps === fps ? 'hl-btn-active' : ''}" aria-pressed="${s.targetFps === fps}" data-fps="${fps}">${fps} FPS</button>`).join('')}
          </div>
          ${volRow('MASTER', 'masterVol', s.masterVol)}
          ${volRow('MUSIC', 'musicVol', s.musicVol)}
          ${volRow('EFFECTS', 'sfxVol', s.sfxVol)}

          <div class="hl-row">
            <button class="hl-btn hud-btn-sm ${s.muted ? 'hl-btn-active' : ''}" id="btn-mute-all">${s.muted ? 'UNMUTE AUDIO' : 'MUTE ALL'}</button>
            <button class="hl-btn hud-btn-sm ${this.engine.showPerfOverlay ? 'hl-btn-active' : ''}" id="btn-perf-tog">PERF TELEMETRY: ${this.engine.showPerfOverlay ? 'ON' : 'OFF'}</button>
          </div>
        </div>
      </div>
    `;

    this.bind('btn-set-done', () => {
      if (inGame) this.openModal('pause');
      else this.showMainMenu();
    });
    this.bind('btn-edit-keys', () => this.openModal('controls'));
    this.bind('btn-inv-dive', () => {
      s.invertY = true;
      this.commitSettings();
      this.renderSettingsModal();
    });
    this.bind('btn-inv-climb', () => {
      s.invertY = false;
      this.commitSettings();
      this.renderSettingsModal();
    });
    this.bind('btn-mouse-flt', () => {
      s.mouseFlight = !s.mouseFlight;
      this.commitSettings();
      this.renderSettingsModal();
    });
    this.bind('btn-mute-all', () => {
      s.muted = !s.muted;
      this.commitSettings();
      this.renderSettingsModal();
    });
    this.bind('btn-perf-tog', () => {
      this.engine.showPerfOverlay = !this.engine.showPerfOverlay;
      this.renderSettingsModal();
    });

    this.root.querySelectorAll<HTMLElement>('[data-assist]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        s.assistMode = el.dataset.assist as AssistMode;
        this.commitSettings();
        this.renderSettingsModal();
      };
    });
    this.root.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        s.startView = el.dataset.view as CameraMode;
        this.commitSettings();
        this.renderSettingsModal();
      };
    });
    this.root.querySelectorAll<HTMLElement>('[data-fps]').forEach((el) => {
      el.onclick = () => {
        s.targetFps = el.dataset.fps === '30' ? 30 : 60;
        this.commitSettings();
        this.renderSettingsModal();
      };
    });
    this.root.querySelectorAll<HTMLElement>('[data-qual]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        s.quality = el.dataset.qual as QualityPreset;
        this.commitSettings();
        this.renderSettingsModal();
      };
    });
    this.root.querySelectorAll<HTMLElement>('[data-vol]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        const key = el.dataset.vol as 'masterVol' | 'musicVol' | 'sfxVol';
        const dir = Number(el.dataset.dir);
        s[key] = Math.max(0, Math.min(1, Math.round((s[key] + dir * 0.1) * 10) / 10));
        this.commitSettings();
        this.renderSettingsModal();
      };
    });
  }

  private commitSettings(): void {
    this.engine.saveStore.save();
    this.engine.applySettingsFromProfile();
  }

  private renderControlsModal(): void {
    const s = this.engine.saveStore.profile.settings;
    const rows: Array<{ k: keyof KeyBindings; label: string }> = [
      { k: 'up', label: 'CLIMB / PITCH UP' },
      { k: 'down', label: 'DIVE / PITCH DOWN' },
      { k: 'left', label: 'TURN LEFT' },
      { k: 'right', label: 'TURN RIGHT' },
      { k: 'cannon', label: 'FIRE CANNON' },
      { k: 'missile', label: 'MISSILE / SALVO' },
      { k: 'boost', label: 'AFTERBURNER / TAKE OFF' },
      { k: 'roll', label: 'SNAP ROLL / EVADE' },
      { k: 'camera', label: 'SWITCH CAMERA' },
      { k: 'target', label: 'CYCLE TARGET' },
      { k: 'eject', label: 'EJECT PILOT' },
      { k: 'streak1', label: 'KILL-STREAK SLOT 1' },
      { k: 'streak2', label: 'KILL-STREAK SLOT 2' }
    ];

    this.root.innerHTML = `
      <div class="hl-modal-wrap">
        <div class="hl-panel hl-modal">
          <div class="hl-topbar">
            <div style="font-size:18px;color:#ffd23f">CONTROLS & KEYBIND EDITOR</div>
            <div style="display:flex;gap:8px">
              <button class="hl-btn hud-btn-sm" id="btn-reset-binds">RESET DEFAULTS</button>
              <button class="hl-btn hud-btn-sm" id="btn-binds-done">BACK</button>
            </div>
          </div>

          <div style="font-size:11px;color:#38d9ff">
            ${this.rebindTarget ? `PRESS ANY KEY TO BIND [${this.rebindTarget.toUpperCase()}]...` : 'CLICK ANY ACTION KEY TO REBIND (ARROW KEYS ALWAYS WORK AS SECONDARY FLIGHT STEERING).'}
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:6px">
            ${rows
              .map(
                (r) => `
              <button class="hl-btn hud-btn-sm ${this.rebindTarget === r.k ? 'hl-btn-active' : ''}" data-bind="${r.k}" style="display:flex;justify-content:space-between">
                <span>${r.label}</span>
                <span style="color:#ffd23f">${s.bindings[r.k]}</span>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    this.bind('btn-binds-done', () => {
      this.rebindTarget = null;
      this.openModal('settings');
    });
    this.bind('btn-reset-binds', () => {
      s.bindings = { ...DEFAULT_KEY_BINDINGS };
      this.rebindTarget = null;
      this.commitSettings();
      this.renderControlsModal();
    });

    this.root.querySelectorAll<HTMLElement>('[data-bind]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        this.rebindTarget = el.dataset.bind as keyof KeyBindings;
        this.renderControlsModal();
        const capture = (ev: KeyboardEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.code !== 'Escape' && this.rebindTarget) {
            s.bindings[this.rebindTarget] = ev.code;
            this.commitSettings();
          }
          this.rebindTarget = null;
          window.removeEventListener('keydown', capture, true);
          this.renderControlsModal();
        };
        window.addEventListener('keydown', capture, true);
      };
    });
  }

  private renderIntelModal(fromPause: boolean): void {
    const b = this.engine.saveStore.profile.settings.bindings;
    let listHtml = '';
    if (this.intelTab === 'keys') {
      listHtml = `
        <table class="hl-table">
          <tbody>
            <tr><td>STEER / PITCH</td><td>${b.up}/${b.down}/${b.left}/${b.right} or Arrow Keys</td></tr>
            <tr><td>AFTERBURNER / TAKE OFF</td><td>${b.boost} or B (Hold on carrier deck)</td></tr>
            <tr><td>CANNON (300 RDS)</td><td>${b.cannon} (Depleted = 5s reload)</td></tr>
            <tr><td>RADAR / MISSILES</td><td>Keep targets ahead until green LOCK. Tap ${keyLabel(b.missile)} or right mouse for one missile. Hold and release for a salvo.</td></tr>
            <tr><td>TIMED MISSILE DODGE</td><td>Press ${b.roll} or E as yellow & red rings meet</td></tr>
            <tr><td>COUNTER SALVO</td><td>Fire Missile right after dodge = FREE 3x salvo!</td></tr>
            <tr><td>BACKFLIP / FRONTFLIP</td><td>Hold full climb, or hold full dive above 125m</td></tr>
            <tr><td>CAMERA / TARGET / EJECT</td><td>${b.camera} (View) · ${b.target} (Cycle) · Click a marker to prioritize · ${b.eject} (Eject)</td></tr>
            <tr><td>KILL STREAKS</td><td>${b.streak1} / ${b.streak2} when slot says READY</td></tr>
          </tbody>
        </table>
      `;
    } else if (this.intelTab === 'pad') {
      listHtml = `
        <table class="hl-table">
          <tbody>
            <tr><td>FLIGHT STEERING</td><td>Left Stick</td></tr>
            <tr><td>CANNON / MISSILE</td><td>Right Trigger / A (Gun) · Tap RB / X for one missile or hold and release for a salvo</td></tr>
            <tr><td>BOOST / SNAP ROLL</td><td>Left Trigger / B (Boost) · LB (Snap Roll)</td></tr>
            <tr><td>CAMERA / TARGET / PAUSE</td><td>Y (Camera) · D-Pad Up (Target) · Start (Pause)</td></tr>
          </tbody>
        </table>
      `;
    } else {
      listHtml = `
        <table class="hl-table">
          <tbody>
            <tr><td>STEER & CLIMB</td><td>Drag left/right/up/down anywhere on sky/ocean</td></tr>
            <tr><td>MULTI-TOUCH COMBAT</td><td>Keep steering while holding Gun or Boost. Tap Missile for one shot. Hold to track several targets, then release for a salvo.</td></tr>
            <tr><td>SNAP ROLL / EVADE</td><td>Tap Roll button or tap upper sky when missile rings meet</td></tr>
            <tr><td>VIEW / TARGET</td><td>Tap the eye to change view, the crosshair to cycle, or a target marker to prioritize its contact.</td></tr>
            <tr><td>STREAKS</td><td>Tap an ability on the left edge when it lights up.</td></tr>
          </tbody>
        </table>
      `;
    }

    this.root.innerHTML = `
      <div class="hl-modal-wrap">
        <div class="hl-panel hl-modal">
          <div class="hl-topbar">
            <div style="font-size:18px;color:#ffd23f">PILOT FLIGHT MANUAL & INTEL</div>
            <button class="hl-btn hud-btn-sm" id="btn-intel-close">CLOSE</button>
          </div>
          <div class="hl-row">
            <button class="hl-btn hud-btn-sm ${this.intelTab === 'keys' ? 'hl-btn-active' : ''}" data-itab="keys">MOUSE + KEYS</button>
            <button class="hl-btn hud-btn-sm ${this.intelTab === 'pad' ? 'hl-btn-active' : ''}" data-itab="pad">CONTROLLER</button>
            <button class="hl-btn hud-btn-sm ${this.intelTab === 'touch' ? 'hl-btn-active' : ''}" data-itab="touch">TOUCH</button>
          </div>
          ${listHtml}
        </div>
      </div>
    `;

    this.bind('btn-intel-close', () => {
      if (fromPause) this.openModal('pause');
      else this.showMainMenu();
    });
    this.root.querySelectorAll<HTMLElement>('[data-itab]').forEach((el) => {
      el.onclick = () => {
        this.playClick();
        this.intelTab = el.dataset.itab as typeof this.intelTab;
        this.renderIntelModal(fromPause);
      };
    });
  }

  private renderPauseModal(): void {
    this.root.innerHTML = `
      <div class="hl-modal-wrap">
        <div class="hl-panel hl-modal" style="max-width:440px">
          <div style="font-size:20px;color:#ffd23f;text-align:center">SORTIE PAUSED</div>
          <button class="hl-btn hl-btn-primary" id="btn-resume">RESUME FLIGHT</button>
          <button class="hl-btn" id="btn-p-intel">CONTROLS INTEL</button>
          <button class="hl-btn" id="btn-p-settings">SETTINGS</button>
          <button class="hl-btn" id="btn-p-restart">RESTART SORTIE</button>
          <button class="hl-btn" id="btn-p-eject">EJECT PILOT</button>
          <button class="hl-btn" id="btn-p-quit" style="border-color:#ff493b;color:#ff8a80">ABORT TO MAIN MENU</button>
        </div>
      </div>
    `;

    this.bind('btn-resume', () => {
      this.activeModal = 'none';
      this.engine.togglePause();
      this.buildHudDom();
    });
    this.bind('btn-p-intel', () => this.openModal('intel'));
    this.bind('btn-p-settings', () => this.openModal('settings'));
    this.bind('btn-p-restart', () => this.launchMode(this.engine.modeId));
    this.bind('btn-p-eject', () => {
      this.activeModal = 'none';
      this.engine.togglePause();
      this.buildHudDom();
      this.engine.input.triggerEject();
    });
    this.bind('btn-p-quit', () => {
      this.engine.startMenuAttract();
      this.showMainMenu();
    });
  }

  showResults(summary: MatchSummary): void {
    this.lastResult = summary;
    this.hudBuilt = false;
    this.openModal('results');
  }

  private renderResultsModal(): void {
    const r = this.lastResult;
    if (!r) return;
    const p = this.engine.saveStore.profile;
    const mission = r.sortie;
    const rewardNotes = [
      r.firstWinBonus && 'First win today · double XP and $250',
      r.dailyCompletedNow && 'Daily mission complete',
      r.leveledUpTo && `Promoted to level ${r.leveledUpTo} · ${getPilotRank(r.leveledUpTo).title}`,
      ...r.newAchievements.map(name => `Achievement · ${escapeText(name)}`),
      ...r.eligibleAirframes.map(name => `${name} now available in Hangar`)
    ].filter(Boolean);
    const outcome = mission ? r.won ? 'CHANNEL CLEAR' : mission.status === 'expired' ? 'TIME EXPIRED' : 'AIRCRAFT LOST'
      : r.won ? 'MISSION COMPLETE' : 'SORTIE ENDED';
    this.root.innerHTML = `
      <div class="hl-modal-wrap report-wrap">
        <section class="hl-panel flight-report" aria-label="Mission debrief">
          <header><span>${squadronMark} FLIGHT DEBRIEF</span><span>${escapeText(p.callsign)} · LVL ${p.level}</span></header>
          <div class="report-heading">
            <span class="report-status ${r.won ? 'won' : ''}">${outcome}</span>
            <h2>${escapeText(r.modeLabel)}</h2>
          </div>
          ${mission ? `<div class="contact-log">
            <header><b>INTERCEPT LOG</b><span>${clockTime(mission.elapsed)} FLIGHT TIME</span></header>
            ${BREAKWATER_CONTACTS.map((c, i) => {
              const hit = mission.reports[i];
              return `<div class="contact-line"><b>${c.callsign}<small>${c.station}</small></b>
                <span>${hit ? hit.weapon === 'GUN' ? 'CANNON' : 'MISSILE' : 'UNCONFIRMED'}</span>
                <time>${hit ? clockTime(hit.elapsed) : '—'}</time></div>`;
            }).join('')}
          </div>` : ''}
          ${r.modeId === 'dogfight' ? `<div class="report-team">BLUE ${r.score[0]} &nbsp; / &nbsp; RED ${r.score[1]}</div>` : ''}
          <dl class="report-stats">
            <div><dt>ELIMINATIONS</dt><dd>${r.kills}</dd></div><div><dt>LOSSES</dt><dd>${r.deaths}</dd></div>
            <div><dt>EVASIONS</dt><dd>${r.dodges}</dd></div>
          </dl>
          <div class="report-rewards"><strong>+${r.xpEarned} XP</strong><strong>+$${r.creditsEarned}</strong></div>
          ${rewardNotes.length ? `<ul class="report-notes">${rewardNotes.map(line => `<li>${line}</li>`).join('')}</ul>` : ''}
          <footer><button class="hl-btn hl-btn-primary" id="btn-res-again">FLY AGAIN</button>
            <button class="hl-btn" id="btn-res-menu">FLIGHT DECK</button></footer>
        </section>
      </div>
    `;

    this.bind('btn-res-again', () => this.launchMode(r.modeId));
    this.bind('btn-res-menu', () => {
      this.engine.startMenuAttract();
      this.showMainMenu();
    });
  }

  private buildHudDom(): void {
    const s = this.engine.saveStore.profile.streakSlots;
    const profile = this.engine.saveStore.profile;
    const binds = profile.settings.bindings;
    const spec = AIRCRAFT_SPECS[profile.selectedJet] ?? AIRCRAFT_SPECS[0];
    const iconForStreak = (id: string) => PIXEL_ICONS[id as StreakId] ?? PIXEL_ICONS.shield;

    this.root.innerHTML = `
      <div id="hud-layer">
        <div id="hud-score" class="hl-panel hud-score-pill"></div>
        ${this.engine.modeId === 'practice' ? `<aside class="sortie-brief hl-panel" id="sortie-brief" hidden>
          <header>${MENU_ICONS.manual} <b>SORTIE BRIEF</b><span>${clockTime(BREAKWATER_TIME)} WINDOW</span></header>
          <h2>${BREAKWATER_NAME}</h2>
          <div class="brief-route"><div id="sortie-chart"></div>
            <ol>${BREAKWATER_CONTACTS.map((c, i) => `<li><small>0${i+1} / ${c.station.toUpperCase()}</small><b>${c.role} · ${c.callsign}</b></li>`).join('')}</ol>
          </div>
          <footer><span>INTERCEPT BOTH CONTACTS</span>
            <b class="takeoff-key">HOLD ${keyLabel(binds.boost)}</b><b class="takeoff-touch">HOLD BOOST</b></footer>
        </aside><div class="sortie-objective hl-panel" id="sortie-objective" hidden></div>` : ''}
        <div class="hud-top-right">
          <button class="hl-btn hud-btn-sm" id="hud-btn-cam" aria-label="Change camera">CAM</button>
          <button class="hl-btn hud-btn-sm" id="hud-btn-intel">INTEL</button>
          <button class="hl-btn hud-btn-sm" id="hud-btn-menu">MENU</button>
        </div>

        <div id="hud-boss" class="hl-panel hud-boss-bar" hidden></div>
        <div id="hud-tut" class="hl-panel hud-tutorial-box" hidden></div>

        <div class="hud-center-banner">
          <div id="hud-takeoff" class="hl-panel hud-takeoff-box" hidden>
            <b>TAKE OFF</b>
            <span class="takeoff-key">HOLD ${keyLabel(binds.boost)}</span>
            <span class="takeoff-touch">HOLD BOOST ${PIXEL_ICONS.boost}</span>
            <div class="hud-takeoff-blocks"><i></i><i></i><i></i></div>
          </div>
          <div id="hud-banner" style="font-size:22px;color:#ffd23f;text-shadow:3px 3px 0 #000"></div>
        </div>

        <div id="hud-warn" class="hud-warning-line"></div>
        <div id="hud-kf" class="hud-killfeed"></div>
        <div id="hud-perf" class="hl-panel hud-perf-panel" hidden></div>
        <div id="hud-radar-state" class="hl-panel hud-radar-state" hidden>
          <div class="hud-radar-row"><span>LOCKS <b id="hud-lock-count">0/${TARGETING.maxLocks}</b></span><b id="hud-lock-event" aria-live="polite"></b></div>
          <b id="hud-missile-status" class="hud-missile-status">MSL READY</b>
        </div>

        <!-- Desktop HUD Bottom Left -->
        <div class="hl-panel hud-desktop-left">
          <div style="display:flex;justify-content:space-between"><span>SPD <b id="d-spd">0</b></span><span>ALT <b id="d-alt">0</b></span></div>
          <div style="display:flex;justify-content:space-between"><span>AMMO <b id="d-ammo">300</b></span><span>MSL <b id="d-msl">6</b></span></div>
          <div style="display:flex;justify-content:space-between;align-items:center"><span>HULL</span><b id="d-hp" style="color:#3ddc84">100%</b></div>
          <div style="display:flex;align-items:center;gap:6px">
            <span style="font-size:10px;color:#ff9a1f">BST</span>
            <div class="hud-seg-row" id="d-boost">${'<i></i>'.repeat(10)}</div>
          </div>
        </div>

        <!-- Desktop Kill Streaks -->
        <div class="hud-desktop-streaks">
          <button class="hl-btn hud-streak-btn" id="d-st-0">${iconForStreak(s[0])}<span>[1] READY</span></button>
          <button class="hl-btn hud-streak-btn" id="d-st-1">${iconForStreak(s[1])}<span>[2] READY</span></button>
        </div>

        <!-- Desktop Bottom Right Hints -->
        <div class="hud-desktop-right">
          <div class="hl-panel" style="padding:6px 10px;font-size:10px;line-height:1.5;text-align:right">
            <div>${keyLabel(binds.cannon)} GUN · ${keyLabel(binds.missile)} TAP MISSILE / HOLD SALVO</div>
            <div>${keyLabel(binds.camera)} CAMERA · ${keyLabel(binds.target)} TARGET · ${keyLabel(binds.eject)} EJECT</div>
          </div>
        </div>

        <!-- Mobile Left Streaks -->
        <div class="hud-mobile-streaks">
          <button class="hud-circle-btn" id="m-st-0" aria-label="${STREAK_CATALOG[s[0]].name}">${iconForStreak(s[0])}<span class="cnt">1</span></button>
          <button class="hud-circle-btn" id="m-st-1" aria-label="${STREAK_CATALOG[s[1]].name}">${iconForStreak(s[1])}<span class="cnt">2</span></button>
        </div>

        <!-- Mobile Camera + Health -->
        <div class="hud-mobile-cam">
          <button class="hud-circle-btn" id="m-btn-cam" aria-label="Change camera">${PIXEL_ICONS.eye}</button>
          <button class="hud-circle-btn" id="m-btn-lock" aria-label="Cycle target">${MENU_ICONS.practice}</button>
        </div>
        <div class="hud-stick-guide" id="m-stick" aria-hidden="true"><i></i></div>
        <div class="hud-mobile-health">
          <div class="hl-panel hud-hp-mini">
            ${PIXEL_ICONS.health}
            <div class="hud-seg-row" id="m-hp-segs">${'<i></i>'.repeat(6)}</div>
          </div>
        </div>

        <!-- Mobile 4-Button Multitouch Combat Cluster -->
        <div class="hud-mobile-cluster">
          <button class="hud-circle-btn" id="m-btn-msl" aria-label="Tap for one missile. Hold then release for a salvo." aria-describedby="hud-missile-status">${PIXEL_ICONS.missile}<span class="hud-seg-row" id="m-msl-segs">${'<i></i>'.repeat(spec.maxMissiles)}</span></button>
          <button class="hud-circle-btn" id="m-btn-boost" aria-label="Hold boost">${PIXEL_ICONS.boost}</button>
          <button class="hud-circle-btn" id="m-btn-gun" aria-label="Fire cannon">${PIXEL_ICONS.cannon}<span class="cnt" id="m-ammo">300</span></button>
          <button class="hud-circle-btn" id="m-btn-roll" aria-label="Snap roll">${PIXEL_ICONS.roll}</button>
        </div>

        <!-- Mobile Bottom Telemetry Bar -->
        <div class="hl-panel hud-mobile-strip">
          <span>${PIXEL_ICONS.speed} <b id="m-spd">0</b></span>
          <span>${PIXEL_ICONS.altitude} <b id="m-alt">0</b></span>
          <span style="margin-left:auto;display:flex;align-items:center;gap:5px">
            ${PIXEL_ICONS.boost}
            <span class="hud-seg-row" id="m-boost-segs">${'<i></i>'.repeat(8)}</span>
          </span>
        </div>
      </div>
    `;

    this.hudEl = document.getElementById('hud-layer')!;
    this.hudScoreEl = document.getElementById('hud-score')!;
    this.hudBrief = document.getElementById('sortie-brief');
    this.hudObjective = document.getElementById('sortie-objective');
    if (this.hudBrief) document.getElementById('sortie-chart')!.append(this.sortieChart ??= createSortieChart());
    this.lastFeedHtml = '';
    this.lastBossStatus = '';
    this.lastDiagnosticUpdate = -Infinity;
    this.hudBannerEl = document.getElementById('hud-banner')!;
    this.hudTakeoffWrap = document.getElementById('hud-takeoff')!;
    this.hudTakeoffBlocks = Array.from(this.hudTakeoffWrap.querySelectorAll('i'));
    this.hudWarningEl = document.getElementById('hud-warn')!;
    this.hudTutorialEl = document.getElementById('hud-tut')!;
    this.hudKillFeedEl = document.getElementById('hud-kf')!;
    this.hudBossEl = document.getElementById('hud-boss')!;
    this.hudPerfEl = document.getElementById('hud-perf')!;

    this.hudSpdEl = document.getElementById('d-spd')!;
    this.hudAltEl = document.getElementById('d-alt')!;
    this.hudHpEl = document.getElementById('d-hp')!;
    this.hudAmmoEl = document.getElementById('d-ammo')!;
    this.hudMslEl = document.getElementById('d-msl')!;
    this.hudRadarPanel = document.getElementById('hud-radar-state')!;
    this.hudLockCount = document.getElementById('hud-lock-count')!;
    this.hudLockEvent = document.getElementById('hud-lock-event')!;
    this.hudMissileStatus = document.getElementById('hud-missile-status')!;
    this.hudMissileButton = document.getElementById('m-btn-msl') as HTMLButtonElement;
    this.hudCompletedTracks.clear();
    this.hudLockEventUntil = 0;
    this.hudBoostSegs = Array.from(document.querySelectorAll('#d-boost i'));

    this.hudMobSpd = document.getElementById('m-spd')!;
    this.hudMobAlt = document.getElementById('m-alt')!;
    this.hudMobAmmo = document.getElementById('m-ammo')!;
    this.hudMobMslSegs = Array.from(document.querySelectorAll('#m-msl-segs i'));
    this.hudMobHpSegs = Array.from(document.querySelectorAll('#m-hp-segs i'));
    this.hudMobBoostSegs = Array.from(document.querySelectorAll('#m-boost-segs i'));

    this.hudStreakBtns = [document.getElementById('d-st-0')!, document.getElementById('d-st-1')!];
    this.hudMobStreakBtns = [document.getElementById('m-st-0')!, document.getElementById('m-st-1')!];

    this.bind('hud-btn-cam', () => this.engine.input.triggerCamera());
    this.bind('m-btn-cam', () => this.engine.input.triggerCamera());
    this.bind('m-btn-lock', () => this.engine.input.triggerTarget());
    this.bind('hud-btn-menu', () => {
      this.engine.togglePause();
      this.openModal('pause');
    });
    this.bind('hud-btn-intel', () => {
      this.engine.togglePause();
      this.openModal('intel');
    });
    this.bind('d-st-0', () => this.engine.input.triggerStreak(0));
    this.bind('d-st-1', () => this.engine.input.triggerStreak(1));
    this.bind('m-st-0', () => this.engine.input.triggerStreak(0));
    this.bind('m-st-1', () => this.engine.input.triggerStreak(1));

    const bindHold = (id: string, btn: 'cannon' | 'missile' | 'boost' | 'roll') => {
      const el = document.getElementById(id);
      if (!el) return;
      let pointer: number | null = null;
      el.addEventListener('pointerdown', (e) => {
        if (pointer !== null || e.button !== 0) return;
        pointer = e.pointerId;
        el.setPointerCapture(pointer);
        e.preventDefault();
        e.stopPropagation();
        this.engine.audio.unlock();
        this.engine.input.setTouchButton(btn, true);
        el.classList.add('held');
      });
      const up = (e: PointerEvent) => {
        if (e.pointerId !== pointer) return;
        pointer = null;
        this.engine.input.setTouchButton(btn, false, e.type !== 'pointerup');
        el.classList.remove('held');
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
    };
    bindHold('m-btn-gun', 'cannon');
    bindHold('m-btn-msl', 'missile');
    bindHold('m-btn-boost', 'boost');
    bindHold('m-btn-roll', 'roll');

    this.hudBuilt = true;
    this.lastHudUpdate = -Infinity;
  }

  updateHud(snap: HudSnapshot): void {
    if (snap.screen === 'paused') {
      if (this.activeModal !== 'pause' && this.activeModal !== 'intel' && this.activeModal !== 'settings' && this.activeModal !== 'controls') {
        this.openModal('pause');
      }
      return;
    }
    if (snap.screen !== 'play') return;

    if (!this.hudBuilt || !this.hudEl) {
      this.activeModal = 'none';
      this.buildHudDom();
    }
    // Canvas targeting tracks every frame. Text and segmented instruments need fewer DOM updates.
    const now = performance.now();
    if (now - this.lastHudUpdate < 50) return;
    this.lastHudUpdate = now;

    const p = snap.player;
    const tSec = Math.max(0, Math.floor(snap.timeRemaining));
    const timerStr = `${Math.floor(tSec / 60)}:${String(tSec % 60).padStart(2, '0')}`;

    if (snap.sortie && this.hudBrief && this.hudObjective) {
      const sortie = snap.sortie;
      this.hudScoreEl.textContent = `${sortie.reports.length}/2  ·  ${timerStr}`;
      this.hudBrief.hidden = !snap.showTakeoff || snap.takeoffCharge > .04;
      this.hudObjective.hidden = sortie.status !== 'intercept' || p.phase === 'ejected' || p.phase === 'destroyed';
      const contact = sortie.contact;
      if (contact && !this.hudObjective.hidden) {
        this.hudObjective.textContent = `INTERCEPT ${contact.callsign} / ${contact.station.toUpperCase()}`;
      }
    } else if (snap.modeId === 'dogfight') {
      this.hudScoreEl.textContent = `BLU ${snap.score[0]}   ${timerStr}   ${snap.score[1]} RED`;
    } else if (snap.modeId === 'survival') {
      this.hudScoreEl.textContent = `WAVE ${snap.wave}/5 · KILLS ${p.kills} · LIVES ${3 - p.deaths}`;
    } else if (snap.modeId === 'raid') {
      this.hudScoreEl.textContent = `RAID ${timerStr} · LIVES ${snap.livesRemaining}`;
    } else {
      this.hudScoreEl.textContent = snap.modeLabel;
    }

    this.hudTakeoffWrap.hidden = !snap.showTakeoff || Boolean(this.hudBrief && !this.hudBrief.hidden);
    if (snap.showTakeoff) {
      const lit = Math.floor(snap.takeoffCharge * 3.01);
      this.hudTakeoffBlocks.forEach((b, idx) => b.classList.toggle('lit', idx < lit));
    }

    this.hudBannerEl.textContent = snap.bannerText;
    this.hudWarningEl.textContent = snap.warningText;

    if (snap.tutorialText) {
      this.hudTutorialEl.hidden = false;
      this.hudTutorialEl.textContent = snap.tutorialText;
    } else {
      this.hudTutorialEl.hidden = true;
    }

    if (snap.raidBoss && snap.raidBoss.active) {
      this.hudBossEl.hidden = false;
      const aliveT = snap.raidBoss.turrets.filter((t) => t.alive).length;
      const pct = Math.round((snap.raidBoss.coreHp / snap.raidBoss.coreMaxHp) * 100);
      const status = `${snap.raidBoss.phase}/${aliveT}/${pct}`;
      if (this.lastBossStatus !== status) {
        this.lastBossStatus = status;
        this.hudBossEl.innerHTML = `<div style="display:flex;justify-content:space-between"><span>AEGIS CITADEL · PHASE ${snap.raidBoss.phase}</span><span>TURRETS ${aliveT}/4 · CORE ${pct}%</span></div>
          <div class="hl-bar-track" style="margin-top:4px"><div class="hl-bar-fill" style="width:${pct}%;background:${snap.raidBoss.phase === 2 ? '#38d9ff' : '#ff7a1f'}"></div></div>`;
      }
    } else {
      this.hudBossEl.hidden = true;
    }

    // Telemetry updates
    const spdDisp = String(Math.round(p.speed * 1.65));
    const altDisp = String(Math.max(0, Math.round(p.y * 3.28)));
    const hpFrac = Math.max(0, Math.min(1, p.hp / p.spec.maxHp));
    const ammoDisp = p.cannonReloadTimer > 0 ? 'RLD' : String(p.ammo);

    this.hudSpdEl.textContent = spdDisp;
    this.hudAltEl.textContent = altDisp;
    this.hudAmmoEl.textContent = ammoDisp;
    this.hudMslEl.textContent = String(p.missiles);
    this.hudHpEl.textContent = `${Math.round(hpFrac * 100)}%`;
    this.updateRadarStatus(snap, now);

    this.hudMobSpd.textContent = spdDisp;
    this.hudMobAlt.textContent = altDisp;
    this.hudMobAmmo.textContent = ammoDisp;

    const dBoostLit = Math.round(p.boostFuel * 10);
    this.hudBoostSegs.forEach((el, i) => el.classList.toggle('on', i < dBoostLit));

    const mBoostLit = Math.round(p.boostFuel * 8);
    this.hudMobBoostSegs.forEach((el, i) => el.classList.toggle('on', i < mBoostLit));

    const mHpLit = Math.ceil(hpFrac * 6);
    this.hudMobHpSegs.forEach((el, i) => el.classList.toggle('hp-on', i < mHpLit));

    this.hudMobMslSegs.forEach((el, i) => el.classList.toggle('on', i < p.missiles));

    // Kill-streak button states
    ([0, 1] as const).forEach((idx) => {
      const sid = snap.streakSlots[idx] as StreakId;
      const def = STREAK_CATALOG[sid];
      const ready = p.streakKills >= def.costKills && p.slotCooldowns[idx] <= 0;
      const cd = Math.ceil(p.slotCooldowns[idx]);
      const label = ready
        ? `[${idx + 1}] READY`
        : cd > 0
          ? `[${idx + 1}] ${cd}S`
          : `[${idx + 1}] ${p.streakKills}/${def.costKills}`;
      const dBtn = this.hudStreakBtns[idx];
      const mBtn = this.hudMobStreakBtns[idx];
      if (dBtn) {
        dBtn.classList.toggle('hl-btn-active', ready);
        const sp = dBtn.querySelector('span');
        if (sp) sp.textContent = label;
      }
      if (mBtn) {
        mBtn.classList.toggle('ability-ready', ready);
      }
    });

    // Kill feed
    const feedHtml = snap.killFeed
      .map(
        (k) => `<div class="hud-killfeed-item"><span style="color:${k.killerTeam === 0 ? '#5aa9ff' : '#ff493b'}">${escapeText(k.killer)}</span> [${escapeText(k.weapon)}] <span style="color:${k.victimTeam === 0 ? '#5aa9ff' : '#ff493b'}">${escapeText(k.victim)}</span></div>`
      )
      .join('');
    if (feedHtml !== this.lastFeedHtml) {
      this.hudKillFeedEl.innerHTML = feedHtml;
      this.lastFeedHtml = feedHtml;
    }

    // Performance telemetry overlay
    if (snap.showPerf) {
      this.hudPerfEl.hidden = false;
      if (now - this.lastDiagnosticUpdate >= 500) {
        const st = this.engine.renderer.stats;
        this.hudPerfEl.textContent = `FPS ${st.fps} · CPU ${st.cpuFrameMs}ms${st.gpuFrameMs !== null ? ` · GPU ${st.gpuFrameMs}ms` : ''}\nFBO ${st.lowResW}×${st.lowResH} · DC ${st.drawCalls} · TRIS ${st.triangles} · CULLED ${st.culledMeshes}`;
        this.lastDiagnosticUpdate = now;
      }
    } else {
      this.hudPerfEl.hidden = true;
    }
  }

  private updateRadarStatus({ player, modeId, raidBoss }: HudSnapshot, now: number): void {
    const flying = player.phase === 'airborne' || player.phase === 'stalled';
    this.hudRadarPanel.hidden = !flying || modeId === 'freeflight';
    if (this.hudRadarPanel.hidden) {
      this.hudCompletedTracks.clear();
      this.hudLockEvent.textContent = '';
      return;
    }

    let locked = 0;
    let launchable = 0;
    let newlyLocked = false;
    let lost = false;
    for (const id of this.hudCompletedTracks) {
      const slot = player.lockIds.indexOf(id);
      if (slot < 0 || player.lockProgresses[slot] < 1) {
        this.hudCompletedTracks.delete(id);
        lost = true;
      }
    }
    for (let slot = 0; slot < player.lockIds.length; slot++) {
      if (player.lockProgresses[slot] < 1) continue;
      locked++;
      const id = player.lockIds[slot];
      const jet = this.engine.aircraft.find(other => other.id === id);
      const turret = raidBoss?.turrets.find(t => t.id === id && t.alive);
      const range = jet ? Math.hypot(jet.x - player.x, jet.y - player.y, jet.z - player.z)
        : turret ? Math.hypot(turret.worldX - player.x, turret.worldY + 4 - player.y, turret.worldZ - player.z)
        : raidBoss?.active && id === 'raid-core' ? Math.hypot(raidBoss.x - player.x, raidBoss.y + 70 - player.y, raidBoss.z - player.z)
        : Infinity;
      if (range <= TARGETING.missileRange) launchable++;
      if (!this.hudCompletedTracks.has(id)) {
        this.hudCompletedTracks.add(id);
        newlyLocked = true;
      }
    }
    const count = `${locked}/${TARGETING.maxLocks}`;
    if (this.hudLockCount.textContent !== count) this.hudLockCount.textContent = count;
    if (lost || newlyLocked) {
      this.hudLockEventUntil = now + 1000;
      this.hudLockEvent.textContent = lost ? 'LOCK LOST' : 'LOCK ACQUIRED';
      this.hudLockEvent.classList.toggle('lost', lost);
    } else if (now > this.hudLockEventUntil && this.hudLockEvent.textContent) {
      this.hudLockEvent.textContent = '';
    }

    const input = this.engine.input;
    const cooldown = Math.max(player.missileCooldown, player.missileReloadTimer);
    const armed = input.salvoArmed && Math.min(launchable, player.missiles) > 1 && cooldown <= 0;
    const status = player.counterWindowTimer > 0 ? 'COUNTER READY'
      : player.salvoQueue.length ? 'SALVO IN FLIGHT'
      : player.missileReloadTimer > 0 ? `RELOAD ${(Math.ceil(player.missileReloadTimer * 10) / 10).toFixed(1)}S`
      : player.missiles <= 0 ? 'MSL EMPTY'
      : cooldown > 0 ? `WAIT ${(Math.ceil(cooldown * 10) / 10).toFixed(1)}S`
      : armed ? 'RELEASE SALVO'
      : input.missileHeld ? 'ACQUIRING SALVO'
      : locked > 0 && launchable === 0 ? 'OUT OF RANGE'
      : 'MSL READY';
    if (this.hudMissileStatus.textContent !== status) this.hudMissileStatus.textContent = status;
    this.hudMissileButton.classList.toggle('salvo-armed', armed);
    this.hudMissileButton.classList.toggle('missile-cooling', cooldown > 0 && player.counterWindowTimer <= 0);
  }
}

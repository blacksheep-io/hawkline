import { SoundEngine } from './audio/soundEngine';
import { GameEngine } from './core/gameEngine';
import { InputManager } from './input/inputManager';
import { SaveStore } from './persistence/saveStore';
import { RetroRenderer } from './renderer';
import { GameUi } from './ui/gameUi';
import { HudOverlay } from './ui/hudOverlay';

declare global {
  interface Window {
    __HAWKLINE_DEBUG__?: () => ReturnType<GameEngine['getDebugSnapshot']>;
  }
}

async function boot(): Promise<void> {
  const glCanvas = document.getElementById('gl-canvas') as HTMLCanvasElement | null;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root') as HTMLElement | null;

  if (!glCanvas || !hudCanvas || !uiRoot) {
    throw new Error('Missing HAWKLINE root DOM elements');
  }

  // Register PWA service worker only over HTTP(S) hosted environments
  if (!import.meta.env?.DEV && 'serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  }

  window.addEventListener('contextmenu', (e) => e.preventDefault());

  const saveStore = new SaveStore();
  const audio = new SoundEngine();
  const input = new InputManager();
  input.attach(glCanvas);

  let renderer: RetroRenderer;
  try {
    renderer = new RetroRenderer(glCanvas);
  } catch (err) {
    uiRoot.innerHTML = `<div class="hl-modal-wrap"><div class="hl-panel hl-modal">
      <h2>WEBGL 2 REQUIRED</h2>
      <p>Enable hardware acceleration in a browser with WebGL 2 support to fly.</p>
      <pre></pre>
    </div></div>`;
    uiRoot.querySelector('pre')!.textContent = err instanceof Error ? err.message : String(err);
    return;
  }

  const hudOverlay = new HudOverlay(hudCanvas);
  let ui: GameUi;

  const engine = new GameEngine({
    renderer,
    hudOverlay,
    input,
    audio,
    saveStore,
    onHudTick: (snap) => ui?.updateHud(snap),
    onMatchEnd: (summary) => ui?.showResults(summary)
  });

  ui = new GameUi(uiRoot, engine);
  ui.showLoading();

  window.__HAWKLINE_DEBUG__ = () => engine.getDebugSnapshot();

  let ready = false;
  const recovery = document.createElement('aside');
  recovery.id = 'graphics-recovery';
  recovery.className = 'hl-modal-wrap';
  recovery.style.zIndex = '100';
  recovery.setAttribute('role', 'alert');
  recovery.innerHTML = '<div class="hl-panel hl-modal"><h2>RESTORING DISPLAY</h2><p>Waiting for the graphics device.</p><button class="hl-btn" type="button">Reload flight deck</button></div>';
  recovery.querySelector('button')!.onclick = () => location.reload();
  glCanvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    engine.stopLoop();
    input.resetAll();
    audio.setVolumes(0, 0, 0, true);
    document.body.append(recovery);
    if (ready) engine.renderer.dispose();
  });
  glCanvas.addEventListener('webglcontextrestored', () => {
    if (!ready) { location.reload(); return; }
    try {
      engine.restoreGraphics(new RetroRenderer(glCanvas));
      recovery.remove();
      engine.startLoop();
    } catch {
      recovery.querySelector('p')!.textContent = 'The graphics device could not resume. Reload the flight deck to fly again.';
    }
  });

  try {
    await engine.initializeAssets((pct, label) => ui.updateLoading(pct, label));
  } catch (err) {
    if (renderer.gl.isContextLost()) return;
    throw err;
  }
  if (renderer.gl.isContextLost()) return;
  ready = true;

  ui.showMainMenu();
  engine.startLoop();
}

void boot();

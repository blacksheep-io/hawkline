import { preview as startPreview } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const rootDir = process.cwd();
const shotsDir = path.join(rootDir, 'test-results', 'screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Hit-test actual finger positions. Hidden, clipped, or overlapping HUD buttons
// should fail here even when their elements exist in the document.
async function touchPoint(page, selector, id, isStick = false) {
  const center = await page.locator(selector).evaluate((el, stick) => {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!rect.width || !rect.height || !(stick ? hit?.tagName === 'CANVAS' : el.contains(hit))) {
      throw new Error(`${el.id} is covered or out of view, hit ${hit?.id || hit?.tagName}`);
    }
    return {x, y};
  }, isStick);
  return {...center, id};
}

async function run() {
  const preview = await startPreview({ preview: { host: '127.0.0.1', port: 0 } });
  const url = preview.resolvedUrls.local[0];

  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    // 1. DESKTOP E2E FLOW
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[desktop] ${m.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('#btn-play', { timeout: 15000 });
    await wait(900);
    await page.screenshot({ path: path.join(shotsDir, '01-desktop-main-menu.png') });

    // Open 3D Hangar & inspect aircraft preview
    await page.click('#btn-hangar');
    await wait(600);
    await page.screenshot({ path: path.join(shotsDir, '02-desktop-hangar.png') });
    await page.click('#btn-hangar-back');
    await wait(300);

    // Open Sortie Lobby & Launch 8v8
    await page.click('#btn-play');
    await wait(300);
    await page.screenshot({ path: path.join(shotsDir, '03-desktop-lobby.png') });
    await page.click('#btn-launch-sortie');
    await wait(500);
    await page.screenshot({ path: path.join(shotsDir, '04-desktop-carrier-takeoff.png') });

    // Hold ShiftLeft to launch off carrier deck + steer & fire
    await page.keyboard.down('ShiftLeft');
    await page.waitForFunction(() => window.__HAWKLINE_DEBUG__?.().player.phase === 'airborne');
    await page.keyboard.up('ShiftLeft');

    const afterTakeoff = await page.evaluate(() => window.__HAWKLINE_DEBUG__?.());
    console.log('Desktop after takeoff:', JSON.stringify(afterTakeoff));
    if (!afterTakeoff || afterTakeoff.player.phase !== 'airborne') {
      throw new Error(`Expected player airborne after carrier takeoff, got ${JSON.stringify(afterTakeoff)}`);
    }

    // Steer and fire together.
    await page.keyboard.down('KeyD');
    await page.keyboard.down('Space');
    await page.waitForFunction(ammo => {
      const state = window.__HAWKLINE_DEBUG__();
      return state.inputSteer[0] > 0.5 && state.player.ammo < ammo;
    }, afterTakeoff.player.ammo);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('Space');
    await page.screenshot({ path: path.join(shotsDir, '05-desktop-dogfight.png') });

    // Keyboard.press sends keydown/keyup without holding through a render frame.
    await page.keyboard.press('KeyC');
    await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().cameraMode === 'above');
    await page.keyboard.press('KeyC');
    await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().cameraMode === 'cockpit');
    await page.screenshot({ path: path.join(shotsDir, '06-desktop-cockpit.png') });

    // Pause & check Intel overlay
    await page.keyboard.press('Escape');
    await wait(300);
    await page.click('#btn-p-intel');
    await wait(250);
    await page.screenshot({ path: path.join(shotsDir, '07-desktop-intel.png') });
    await page.click('#btn-intel-close');
    await page.click('#btn-resume');
    await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().screen === 'play' && document.getElementById('hud-btn-menu'));
    await ctx.close();

    // 2. MOBILE PORTRAIT E2E FLOW
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true
    });
    const mobPage = await mobCtx.newPage();
    mobPage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[mobile] ${m.text()}`);
    });
    mobPage.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

    await mobPage.goto(url, { waitUntil: 'networkidle' });
    await mobPage.waitForSelector('#btn-play', { timeout: 15000 });
    await wait(700);
    await mobPage.screenshot({ path: path.join(shotsDir, '08-mobile-menu.png') });
    await mobPage.tap('#btn-hangar');
    await mobPage.locator('#btn-hangar-back').waitFor();
    await mobPage.screenshot({ path: path.join(shotsDir, '13-mobile-hangar.png') });
    await mobPage.tap('#btn-hangar-back');

    await mobPage.click('#btn-practice');
    await wait(500);
    // Dispatch touch through Chromium so pointer capture, hit testing and multitouch stay active.
    const touch = await mobCtx.newCDPSession(mobPage);
    const dispatch = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', {type, touchPoints});
    const boost = await touchPoint(mobPage, '#m-btn-boost', 1);
    await dispatch('touchStart', [boost]);
    await mobPage.waitForFunction(() => window.__HAWKLINE_DEBUG__?.().player.phase === 'airborne');
    await dispatch('touchEnd', []);
    const mobSnap = await mobPage.evaluate(() => window.__HAWKLINE_DEBUG__?.());
    console.log('Mobile after launch:', JSON.stringify(mobSnap));
    const stick = await touchPoint(mobPage, '#m-stick', 1, true);
    const gun = await touchPoint(mobPage, '#m-btn-gun', 2);
    await dispatch('touchStart', [stick]);
    const turn = {...stick, x: stick.x + 44};
    await dispatch('touchMove', [turn]);
    await dispatch('touchStart', [turn, gun]);
    await mobPage.waitForFunction(ammo => {
      const state = window.__HAWKLINE_DEBUG__();
      return state.inputSteer[0] > 0.5 && state.player.ammo < ammo;
    }, mobSnap.player.ammo);
    await dispatch('touchEnd', []);
    await mobPage.waitForFunction(() => window.__HAWKLINE_DEBUG__().inputSteer[0] === 0);
    await mobPage.tap('#m-btn-lock');
    await mobPage.screenshot({ path: path.join(shotsDir, '09-mobile-gameplay.png') });
    await mobPage.tap('#m-btn-cam');
    await mobPage.waitForFunction(() => window.__HAWKLINE_DEBUG__().cameraMode === 'above');

    await mobPage.tap('#hud-btn-menu');
    await mobPage.tap('#btn-p-settings');
    await mobPage.tap('[data-qual="high"]');
    const highSelection = mobPage.locator('[data-qual="high"].hl-btn-active');
    await highSelection.waitFor();
    await mobPage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const highHeight = await mobPage.evaluate(() => window.__HAWKLINE_DEBUG__().renderStats.lowResH);
    await mobPage.tap('[data-qual="low"]');
    await mobPage.waitForFunction(height => window.__HAWKLINE_DEBUG__().renderStats.lowResH < height, highHeight);
    await mobPage.screenshot({ path: path.join(shotsDir, '11-mobile-settings.png') });
    await mobPage.tap('#btn-set-done');
    await mobPage.tap('#btn-resume');
    await mobPage.waitForFunction(() => window.__HAWKLINE_DEBUG__().screen === 'play' && document.getElementById('hud-btn-menu'));

    await mobPage.setViewportSize({width: 844, height: 390});
    await mobPage.waitForFunction(() => {
      const {lowResW, lowResH} = window.__HAWKLINE_DEBUG__().renderStats;
      return lowResW > lowResH * 2;
    });
    for (const id of ['boost', 'cam', 'gun', 'msl', 'lock', 'roll']) {
      await touchPoint(mobPage, '#m-btn-' + id, 1);
    }
    await touchPoint(mobPage, '#m-stick', 1, true);
    await mobPage.screenshot({ path: path.join(shotsDir, '12-mobile-landscape.png') });
    await mobCtx.close();

    // 3. OFFLINE SELF-CONTAINED FILE:// EDITION VERIFICATION
    const offCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const offPage = await offCtx.newPage();
    const externalRequests = [];
    offPage.on('request', (req) => {
      if (/^(https?|wss?):/.test(req.url())) externalRequests.push(req.url());
    });
    offPage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[offline] ${m.text()}`);
    });
    offPage.on('pageerror', (err) => pageErrors.push(`[offline] ${err.message}`));

    const offlineFileUrl = pathToFileURL(path.join(rootDir, 'dist-offline', 'hawkline-offline.html')).href;
    await offPage.goto(offlineFileUrl, { waitUntil: 'load' });
    await offPage.waitForSelector('#btn-play', { timeout: 15000 });
    await wait(500);
    await offPage.click('#btn-practice');
    await offPage.waitForFunction(() => {
      const state = window.__HAWKLINE_DEBUG__();
      return state.screen === 'play' && state.modeId === 'practice' && state.player.phase === 'carrier_ready';
    });
    const offSnap = await offPage.evaluate(() => window.__HAWKLINE_DEBUG__?.());
    console.log('Offline file:// check:', JSON.stringify(offSnap));
    await offPage.screenshot({ path: path.join(shotsDir, '10-offline-file-verified.png') });
    await offCtx.close();

    if (externalRequests.length > 0) {
      throw new Error(`Offline edition made unexpected network requests: ${externalRequests.join(', ')}`);
    }
    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      throw new Error(`Browser errors found:\n${[...consoleErrors, ...pageErrors].join('\n')}`);
    }
    console.log('ALL E2E BROWSER CHECKS PASSED WITH ZERO ERRORS!');
  } finally {
    await browser.close();
    await new Promise(resolve => preview.httpServer.close(resolve));
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

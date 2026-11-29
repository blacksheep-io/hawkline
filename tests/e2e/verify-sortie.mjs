import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const evidence = 'test-results/breakwater';
await mkdir(evidence, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
await server.listen();
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
});
const errors = [];

// Exercise the regular controller path. Telemetry supplies aim, while the live
// flight model, target acquisition, ammunition, collisions and rewards run normally.
function installPilot() {
  let contact = '';
  let missileHeld = false;
  let turnAwayUntil = 0;
  let lastApproachAt = 0;
  const trim = (v, limit = 1) => Math.max(-limit, Math.min(limit, v));
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => {
    if (!window.flyTestSortie) return [];
    const debug = window.__HAWKLINE_DEBUG__?.();
    if (!debug?.sortie || debug.screen !== 'play') return [];
    const p = debug.player, t = debug.sortie.target;
    const pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
    const now = performance.now();
    if (p.phase.startsWith('carrier')) {
      missileHeld = false;
      pad.buttons[6].pressed = true;
    } else if (t) {
      if (t.callsign !== contact) {
        contact = t.callsign;
        missileHeld = false;
        lastApproachAt = now;
        turnAwayUntil = 0;
        console.info('Intercepting ' + contact);
      }
      const range = Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z);
      const lead = Math.min(0.65, range / (p.speed + 840));
      const locked = p.lockProgress >= 1;
      const aimLead = range < 480 || locked ? lead : lead * .4;
      const dx = t.x + Math.sin(t.yaw) * Math.cos(t.pitch) * t.speed * aimLead - p.x;
      const dy = t.y + Math.sin(t.pitch) * t.speed * aimLead - p.y;
      const dz = t.z - Math.cos(t.yaw) * Math.cos(t.pitch) * t.speed * aimLead - p.z;
      const angle = Math.atan2(dx, -dz) - p.yaw;
      const yawError = Math.atan2(Math.sin(angle), Math.cos(angle));
      const pitchError = Math.atan2(dy, Math.hypot(dx, dz)) - p.pitch;
      pad.axes[0] = trim(yawError * 4.5);
      pad.axes[1] = -trim(pitchError * 4.5, 0.85);
      if (range > 800 || Math.abs(yawError) < .5) lastApproachAt = now;
      if (contact === 'ROOK' && turnAwayUntil <= now && now - lastApproachAt > 2200) {
        turnAwayUntil = now + 4000;
        lastApproachAt = turnAwayUntil;
      }
      if (turnAwayUntil > now) {
        pad.axes[0] = 0;
        pad.axes[1] = p.y < 300 ? -.3 : 0;
        pad.buttons[6].pressed = true;
      } else {
        pad.buttons[6].pressed = range > 530 && Math.abs(yawError) < .6;
        pad.buttons[7].pressed = range < 900 && Math.abs(yawError) < .13 && Math.abs(pitchError) < .13;
      }
      // The real gamepad path fires on release. Alternate only while acquiring
      // a valid firing solution so we do not burn the rack on the approach.
      const missileInFlight = debug.activeMissiles.some(missile => missile.ownerId === 'player');
      missileHeld = turnAwayUntil <= now && range > 180 && range < 1160 && locked &&
        p.missileCooldown <= 0 && p.missiles > 0 && !missileInFlight && !missileHeld;
      pad.buttons[5].pressed = missileHeld;
    } else {
      pad.axes[1] = p.y < 145 ? -.58 : 0;
      missileHeld = false;
    }
    return [pad];
  } });
}

async function pageFor(phone) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 720 },
    hasTouch: phone, isMobile: phone
  });
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
    if (m.text().startsWith('Intercepting ')) console.log(m.text());
  });
  await page.addInitScript(installPilot);
  await page.goto(server.resolvedUrls.local[0]);
  if (!phone) {
    await page.click('#btn-play');
    await page.click('[data-diff="recruit"]');
    await page.click('#btn-back-main');
  }
  await page.click('#btn-practice');
  await page.locator('#sortie-brief').waitFor();
  return page;
}

try {
  const desktop = await pageFor(false);
  await desktop.screenshot({ path: evidence + '/desktop-brief.png' });
  await desktop.evaluate(() => { window.flyTestSortie = true; });
  await desktop.waitForFunction(() => window.__HAWKLINE_DEBUG__().sortie?.target);
  await desktop.locator('#sortie-objective').waitFor();
  await desktop.screenshot({ path: evidence + '/desktop-intercept.png' });
  try {
    await desktop.locator('.flight-report').waitFor({ timeout: 240_000 });
  } catch (error) {
    await desktop.screenshot({ path: evidence + '/desktop-incomplete.png' });
    console.error('Last flight state', await desktop.evaluate(() => window.__HAWKLINE_DEBUG__?.()), errors);
    throw error;
  }
  const report = await desktop.locator('.flight-report').innerText();
  assert.match(report, /CHANNEL CLEAR/);
  assert.doesNotMatch(report, /UNCONFIRMED/);
  assert.match(report, /TERN/);
  assert.match(report, /ROOK/);
  assert.match(report, /\+[1-9][0-9]* XP/);
  assert.equal(await desktop.evaluate(() => window.__HAWKLINE_DEBUG__().player.kills), 2);
  await desktop.screenshot({ path: evidence + '/desktop-report.png' });
  await desktop.evaluate(() => { window.flyTestSortie = false; });
  await desktop.click('#btn-res-again');
  await desktop.locator('#sortie-brief').waitFor();
  assert.equal(await desktop.evaluate(() => window.__HAWKLINE_DEBUG__().sortie.confirmed), 0);
  console.log('Desktop completed both contacts and replayed.\n' + report);
  await desktop.close();

  const phone = await pageFor(true);
  await phone.screenshot({ path: evidence + '/phone-brief.png' });
  const boost = await phone.locator('#m-btn-boost').boundingBox();
  assert.ok(boost);
  const touch = await phone.context().newCDPSession(phone);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart',
    touchPoints: [{ x: boost.x + boost.width / 2, y: boost.y + boost.height / 2, id: 1 }] });
  await phone.waitForFunction(() => window.__HAWKLINE_DEBUG__().player.phase === 'airborne');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await phone.locator('#sortie-objective').waitFor();
  await phone.screenshot({ path: evidence + '/phone-intercept.png' });
  await phone.keyboard.press('KeyX');
  await phone.locator('.flight-report').waitFor();
  assert.match(await phone.locator('.flight-report').innerText(), /AIRCRAFT LOST/);
  await phone.screenshot({ path: evidence + '/phone-report.png' });
  await phone.click('#btn-res-menu');
  await phone.locator('#btn-practice').waitFor();
  await phone.close();
  assert.deepEqual(errors, []);
  console.log('Phone touch launch, loss and return to Flight Deck passed.');
} finally {
  await browser.close();
  await server.close();
}

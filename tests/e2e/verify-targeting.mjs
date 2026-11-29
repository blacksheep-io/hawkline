import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

const evidence = path.resolve('test-results/targeting');
await mkdir(evidence, { recursive: true });
const archivePath = process.argv[2];
let offlinePath = path.resolve('dist-offline/hawkline-offline.html');
if (archivePath) {
  const archive = unzipSync(await readFile(archivePath), {
    filter: entry => entry.name === 'Hawkline/dist-offline/hawkline-offline.html'
  });
  const edition = archive['Hawkline/dist-offline/hawkline-offline.html'];
  assert(edition?.length, 'The archive must contain the offline edition.');
  offlinePath = path.join(evidence, 'portable-offline.html');
  await writeFile(offlinePath, edition);
}

const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
});
const networkRequests = [];
const browserErrors = [];

// Drive the regular gamepad steering input from read-only game telemetry.
// Weapons in this test can only be fired with physical browser input events.
function installSteering() {
  const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
  const pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  Object.defineProperty(navigator, 'getGamepads', { value: () => {
    if (window.stopSteering) return [];
    const state = window.__HAWKLINE_DEBUG__?.();
    const target = state?.sortie?.target;
    if (!target) return [];
    const plane = state.player;
    const x = target.x - plane.x;
    const y = target.y - plane.y;
    const z = target.z - plane.z;
    const relativeYaw = Math.atan2(x, -z) - plane.yaw;
    const yaw = Math.atan2(Math.sin(relativeYaw), Math.cos(relativeYaw));
    const pitch = Math.atan2(y, Math.hypot(x, z)) - plane.pitch;
    pad.axes[0] = clamp(yaw * 5, 1);
    pad.axes[1] = -clamp(pitch * 5, .85);
    pad.buttons[6].pressed = Math.hypot(x, y, z) > 1000 && Math.abs(yaw) < .65;
    return [pad];
  } });
}

async function openOffline(mobile) {
  const context = await browser.newContext({
    offline: true, hasTouch: mobile, isMobile: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1000, height: 700 }
  });
  const page = await context.newPage();
  page.on('pageerror', err => browserErrors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') browserErrors.push(msg.text()); });
  page.on('request', req => { if (/^https?:/.test(req.url())) networkRequests.push(req.url()); });
  page.on('websocket', socket => networkRequests.push(socket.url()));
  await page.goto(pathToFileURL(offlinePath).href);
  return { context, page };
}

async function startPractice(mobile) {
  const { context, page } = await openOffline(mobile);
  await page.evaluate(installSteering);
  if (mobile) await page.tap('#btn-practice');
  else await page.click('#btn-practice');
  await page.locator('#sortie-brief').waitFor();
  return { context, page };
}

const snapshot = page => page.evaluate(() => window.__HAWKLINE_DEBUG__());
const waitForFullLock = page => page.waitForFunction(() => {
  const { player, sortie } = window.__HAWKLINE_DEBUG__();
  const target = sortie?.target;
  return target && player.locks.some(lock => lock.progress >= 1) &&
    Math.hypot(target.x - player.x, target.y - player.y, target.z - player.z) < 1200;
}, undefined, { timeout: 22000 });
const waitForLockCount = page => page.waitForFunction(() => document.querySelector('#hud-lock-count')?.textContent?.trim() === '1/4');

async function touchPoint(page, selector, id, useCanvas = false) {
  return page.locator(selector).evaluate((el, { id, useCanvas }) => {
    const rect = el.getBoundingClientRect();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (useCanvas ? hit?.id !== 'gl-canvas' : !el.contains(hit)) {
      throw new Error(`${el.id} has no usable touch area.`);
    }
    return { x, y, id };
  }, { id, useCanvas });
}

try {
  const desktop = await startPractice(false);
  let page = desktop.page;
  await page.keyboard.down('ShiftLeft');
  await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().player.phase === 'airborne');
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.down('KeyF');
  await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().player.locks.some(lock => lock.progress > 0 && lock.progress < 1));
  await waitForFullLock(page);
  const before = await snapshot(page);
  assert(before.player.lockedTargetId, 'There must be a selected hostile contact.');
  assert.equal(before.player.missileHeld, true);
  assert.equal(before.player.missiles, 6, 'Holding the trigger must preserve ammunition.');
  await waitForLockCount(page);
  await page.screenshot({ path: path.join(evidence, 'offline-desktop-lock.png') });
  await page.keyboard.up('KeyF');
  const launchHandle = await page.waitForFunction(({ ammo, targetId }) => {
    const state = window.__HAWKLINE_DEBUG__();
    const missile = state.activeMissiles.find(item => item.targetId === targetId);
    if (state.player.missiles !== ammo - 1 || state.player.missileCooldown <= 0 || !missile) return false;
    const { x, y, z } = state.sortie.target;
    return { id: missile.id, targetId, range: Math.hypot(x - missile.x, y - missile.y, z - missile.z) };
  }, { ammo: before.player.missiles, targetId: before.player.lockedTargetId });
  const launch = await launchHandle.jsonValue();
  await page.waitForFunction(({ id, targetId, range }) => {
    const state = window.__HAWKLINE_DEBUG__();
    const target = state.sortie?.target;
    const missile = state.activeMissiles.find(item => item.id === id && item.targetId === targetId);
    return target && missile && Math.hypot(target.x - missile.x, target.y - missile.y, target.z - missile.z) < range - 85;
  }, launch, { timeout: 6000 });
  console.log('Offline keyboard acquired a progressive lock, fired on release and guided a missile toward Tern.');
  await desktop.context.close();

  const raid = await openOffline(false);
  page = raid.page;
  await page.click('#btn-play');
  await page.click('[data-mode="raid"]');
  await page.click('#btn-launch-sortie');
  await page.keyboard.down('ShiftLeft');
  await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().player.phase === 'airborne');
  await page.keyboard.up('ShiftLeft');
  await page.mouse.move(540, 350);
  await page.mouse.down({ button: 'right' });
  await page.waitForFunction(() => {
    const { player } = window.__HAWKLINE_DEBUG__();
    return player.locks.length === 4 && player.locks.every(lock => lock.targetId.startsWith('turret-') && lock.progress >= 1);
  }, undefined, { timeout: 12000 });
  const raidBefore = await snapshot(page);
  assert.equal(raidBefore.player.missiles, 6);
  assert.equal(raidBefore.player.missileHeld, true);
  await page.waitForFunction(() => document.querySelector('#hud-lock-count')?.textContent?.trim() === '4/4');
  await page.keyboard.press('Tab');
  await page.waitForFunction(id => {
    const { player } = window.__HAWKLINE_DEBUG__();
    return player.pinnedTargetId && player.pinnedTargetId !== id;
  }, raidBefore.player.lockedTargetId);
  const priority = (await snapshot(page)).player.pinnedTargetId;
  await page.evaluate(() => {
    const seen = new Set();
    window.raidShots = [];
    function record(now) {
      const missiles = window.__HAWKLINE_DEBUG__().activeMissiles;
      for (const missile of missiles) {
        if (missile.ownerId !== 'player' || seen.has(missile.id)) continue;
        seen.add(missile.id);
        window.raidShots.push({ id: missile.targetId, time: now });
      }
      if (seen.size < 4) requestAnimationFrame(record);
    }
    requestAnimationFrame(record);
  });
  await page.mouse.up({ button: 'right' });
  try {
    await page.waitForFunction(() => window.raidShots.length === 4, undefined, { timeout: 6000 });
  } catch (error) {
    console.error('Raid release state', await page.evaluate(() => ({
      raidShots: window.raidShots, state: window.__HAWKLINE_DEBUG__()
    })));
    throw error;
  }
  const shots = await page.evaluate(() => window.raidShots);
  assert.equal(shots[0].id, priority, 'The manually selected contact should launch first.');
  assert.deepEqual(shots.map(shot => shot.id).sort(), raidBefore.player.locks.map(lock => lock.targetId).sort());
  assert(shots[3].time - shots[0].time > 200, 'The rack must stagger its launches.');
  assert.equal((await snapshot(page)).player.missiles, 2);
  await page.screenshot({ path: path.join(evidence, 'offline-staggered-salvo.png') });
  await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().raidTurrets?.some(turret => turret.hp < 220));
  console.log('Offline mouse held and released a four-target Raid salvo with unique, staggered turret assignments and hit the ship.');
  await raid.context.close();

  const mobile = await startPractice(true);
  page = mobile.page;
  const touch = await mobile.context.newCDPSession(page);
  const sendTouch = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
  await sendTouch('touchStart', [await touchPoint(page, '#m-btn-boost', 1)]);
  await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().player.phase === 'airborne');
  await sendTouch('touchEnd', []);
  const stick = await touchPoint(page, '#m-stick', 1, true);
  const trigger = await touchPoint(page, '#m-btn-msl', 2);
  const ammo = (await snapshot(page)).player.missiles;
  await sendTouch('touchStart', [stick]);
  const nudge = { ...stick, x: stick.x + 26 };
  await sendTouch('touchMove', [nudge]);
  await sendTouch('touchStart', [nudge, trigger]);
  await page.waitForFunction(() => {
    const state = window.__HAWKLINE_DEBUG__();
    return state.inputSteer[0] > .25 && state.player.missileHeld;
  });
  await sendTouch('touchCancel', []);
  await page.waitForFunction(() => !window.__HAWKLINE_DEBUG__().player.missileHeld);
  assert.equal((await snapshot(page)).player.missiles, ammo, 'A touch cancellation must not fire a missile.');

  const markerHandle = await page.waitForFunction(() => {
    const { player, targetMarkers } = window.__HAWKLINE_DEBUG__();
    return player.lockedTargetId && targetMarkers.find(marker =>
      marker.id === player.lockedTargetId && document.elementFromPoint(marker.x, marker.y)?.id === 'gl-canvas');
  });
  const marker = await markerHandle.jsonValue();
  await page.touchscreen.tap(marker.x, marker.y);
  await page.waitForFunction(id => window.__HAWKLINE_DEBUG__().player.pinnedTargetId === id, marker.id);

  await sendTouch('touchStart', [await touchPoint(page, '#m-btn-msl', 4)]);
  await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().player.missileHeld);
  await waitForFullLock(page);
  const mobileBefore = await snapshot(page);
  assert.equal(mobileBefore.player.missiles, ammo);
  assert.equal(mobileBefore.player.missileHeld, true);
  await waitForLockCount(page);
  await page.screenshot({ path: path.join(evidence, 'offline-mobile-lock.png') });
  await sendTouch('touchEnd', []);
  await page.waitForFunction(ammo => window.__HAWKLINE_DEBUG__().player.missiles === ammo - 1, ammo);
  await page.tap('#m-btn-lock');
  const gun = await touchPoint(page, '#m-btn-gun', 3);
  const rounds = (await snapshot(page)).player.ammo;
  await sendTouch('touchStart', [gun]);
  await page.waitForFunction(rounds => window.__HAWKLINE_DEBUG__().player.ammo < rounds - 1, rounds);
  await sendTouch('touchEnd', []);
  console.log('Offline touch verified simultaneous steering and missile hold, cancellation, target-marker selection, release and sustained cannon fire.');
  await mobile.context.close();
  assert.deepEqual(networkRequests, []);
  assert.deepEqual(browserErrors, []);
} finally {
  await browser.close();
}

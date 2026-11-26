import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const rootDir = process.cwd();
const shotsDir = path.join(rootDir, 'docs', 'screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  // Start Vite preview server on port 4173
  const preview = spawn('npm.cmd', ['run', 'preview', '--', '--port', '4173', '--strictPort'], {
    cwd: rootDir,
    shell: true,
    stdio: 'pipe'
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Preview server timeout')), 15000);
    preview.stdout.on('data', (d) => {
      const s = d.toString();
      if (s.includes('4173')) {
        clearTimeout(timer);
        resolve();
      }
    });
    preview.stderr.on('data', (d) => {
      // keep draining stderr
      void d;
    });
  });

  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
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

    await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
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
    await wait(2400);
    await page.keyboard.up('ShiftLeft');

    const afterTakeoff = await page.evaluate(() => window.__HAWKLINE_DEBUG__?.());
    console.log('Desktop after takeoff:', JSON.stringify(afterTakeoff));
    if (!afterTakeoff || afterTakeoff.player.phase !== 'airborne') {
      throw new Error(`Expected player airborne after carrier takeoff, got ${JSON.stringify(afterTakeoff)}`);
    }

    // Steer right, fire cannon, toggle perf telemetry screenshot
    await page.keyboard.down('KeyD');
    await page.keyboard.down('Space');
    await wait(700);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('Space');
    await page.screenshot({ path: path.join(shotsDir, '05-desktop-dogfight.png') });

    // Switch to Cockpit view (C twice: behind -> above -> cockpit)
    await page.keyboard.press('KeyC');
    await wait(200);
    await page.keyboard.press('KeyC');
    await wait(450);
    const cockpitSnap = await page.evaluate(() => window.__HAWKLINE_DEBUG__?.());
    console.log('Cockpit mode:', cockpitSnap?.cameraMode);
    await page.screenshot({ path: path.join(shotsDir, '06-desktop-cockpit.png') });

    // Pause & check Intel overlay
    await page.keyboard.press('Escape');
    await wait(300);
    await page.click('#btn-p-intel');
    await wait(250);
    await page.screenshot({ path: path.join(shotsDir, '07-desktop-intel.png') });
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

    await mobPage.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
    await mobPage.waitForSelector('#btn-play', { timeout: 15000 });
    await wait(700);
    await mobPage.screenshot({ path: path.join(shotsDir, '08-mobile-menu.png') });

    await mobPage.click('#btn-practice');
    await wait(500);
    // Hold mobile boost button using pointer dispatch
    const boostBox = await mobPage.locator('#m-btn-boost').boundingBox();
    if (!boostBox) throw new Error('Mobile boost button missing');
    await mobPage.mouse.move(boostBox.x + boostBox.width / 2, boostBox.y + boostBox.height / 2);
    await mobPage.mouse.down();
    await wait(2500);
    await mobPage.mouse.up();
    await wait(400);
    const mobSnap = await mobPage.evaluate(() => window.__HAWKLINE_DEBUG__?.());
    console.log('Mobile after launch:', JSON.stringify(mobSnap));
    await mobPage.screenshot({ path: path.join(shotsDir, '09-mobile-gameplay.png') });
    await mobCtx.close();

    // 3. OFFLINE SELF-CONTAINED FILE:// EDITION VERIFICATION
    const offCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const offPage = await offCtx.newPage();
    const externalRequests = [];
    offPage.on('request', (req) => {
      if (!req.url().startsWith('file://')) externalRequests.push(req.url());
    });
    offPage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[offline] ${m.text()}`);
    });
    offPage.on('pageerror', (err) => pageErrors.push(`[offline] ${err.message}`));

    const offlineFileUrl = `file:///${path.join(rootDir, 'dist-offline', 'hawkline-offline.html').replace(/\\/g, '/')}`;
    await offPage.goto(offlineFileUrl, { waitUntil: 'load' });
    await offPage.waitForSelector('#btn-play', { timeout: 15000 });
    await wait(500);
    await offPage.click('#btn-practice');
    await wait(700);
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
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

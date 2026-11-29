import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';

const out = path.resolve(process.env.HAWKLINE_QA_DIR || 'test-results/production/render');
await mkdir(out, {recursive: true});
const server = await preview({ build: {outDir: process.env.HAWKLINE_WEB_DIST || 'dist'}, preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
});
const rows = [];
const errors = [];
const baseline = process.argv.includes('--baseline');
try {
  for (const mobile of [false, true]) {
    const view = mobile ? 'portrait' : 'desktop';
    const page = await browser.newPage({
      viewport: mobile ? {width: 390, height: 844} : {width: 1280, height: 720},
      isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1
    });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => {
      if (msg.type() === 'error' || /INVALID_OPERATION|INVALID_FRAMEBUFFER|GL_INVALID/.test(msg.text())) errors.push(msg.text());
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.click('#btn-practice');
    // Keep flight state constant to compare the same deck view across the presets.
    for (const [quality, fps] of [['low', 60], ['auto', 60], ['high', 60], ['low', 30]]) {
      if (baseline && fps === 30) continue;
      await page.click('#hud-btn-menu');
      await page.click('#btn-p-settings');
      await page.click(`[data-qual="${quality}"]`);
      if (!baseline) await page.click(`[data-fps="${fps}"]`);
      await page.click('#btn-set-done');
      await page.click('#btn-resume');
      await page.waitForTimeout(1200);
      const stats = await page.evaluate(async () => {
        const state = () => window.__HAWKLINE_DEBUG__().renderStats;
        const sample = [];
        const start = performance.now(), first = state().frames;
        let previous = first;
        await new Promise(resolve => {
          function measure(now) {
            const s = state();
            if (s.frames === undefined || s.frames !== previous) sample.push({...s});
            previous = s.frames;
            if (now - start >= 3200) resolve();
            else requestAnimationFrame(measure);
          }
          requestAnimationFrame(measure);
        });
        const elapsed = performance.now() - start;
        const percentile = (key, q) => {
          const values = sample.map(s => s[key]).filter(Number.isFinite).sort((a,b) => a-b);
          return values.length ? values[Math.floor((values.length - 1) * q)] : null;
        };
        const s = state();
        return {
          measuredFps: Math.round(1000 * (first === undefined ? sample.length : s.frames-first) / elapsed),
          medianCpuMs: percentile('cpuFrameMs', .5), p95CpuMs: percentile('cpuFrameMs', .95),
          medianGpuMs: percentile('gpuFrameMs', .5), p95GpuMs: percentile('gpuFrameMs', .95),
          width: s.lowResW, height: s.lowResH, drawCalls: s.drawCalls, triangles: s.triangles
        };
      });
      rows.push({view, quality, target: fps, ...stats});
      if (!stats.measuredFps || (fps === 30 && stats.measuredFps > 32)) throw Error('Unexpected frame pacing');
    }
    if (!baseline) {
      const lose = await page.evaluateHandle(() => document.querySelector('#gl-canvas').getContext('webgl2').getExtension('WEBGL_lose_context'));
      for (let cycle = 0; cycle < 2; cycle++) {
        await lose.evaluate(ext => ext.loseContext());
        await page.locator('#graphics-recovery').waitFor();
        if (!cycle) await page.screenshot({path: path.join(out, view + '-gpu-interruption.png')});
        await lose.evaluate(ext => ext.restoreContext());
        await page.locator('#graphics-recovery').waitFor({state: 'detached'});
        await page.waitForFunction(() => window.__HAWKLINE_DEBUG__().renderStats.frames > 8);
        const recovered = await page.evaluate(() => window.__HAWKLINE_DEBUG__());
        if (recovered.screen !== 'play' || recovered.player.phase !== 'carrier_ready') throw Error('Sortie lost during graphics recovery');
      }
      await page.screenshot({path: path.join(out, view + '-restored.png')});
    }
    await page.close();
  }
  if (errors.length) throw Error(errors.join('\n'));
  console.table(rows);
  await writeFile(path.join(out, 'measurements.json'), JSON.stringify({backend:'Chromium ANGLE SwiftShader', samples:rows}, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}

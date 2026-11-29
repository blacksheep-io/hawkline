import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Record the production master bus. The worklet sends stereo PCM to the test only.
const meterModule = `
class Recorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = new Float32Array(2048);
    this.right = new Float32Array(2048);
    this.cursor = 0;
  }
  process([input]) {
    if (!input.length) return true;
    this.left.set(input[0], this.cursor);
    this.right.set(input[1] || input[0], this.cursor);
    this.cursor += input[0].length;
    if (this.cursor === this.left.length) {
      this.port.postMessage({ start: currentTime - (this.cursor - input[0].length) / sampleRate,
        left: this.left, right: this.right });
      this.cursor = 0;
    }
    return true;
  }
}
registerProcessor('hawkline-recorder', Recorder);`;

const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true, args: ['--autoplay-policy=no-user-gesture-required']
});

try {
  const page = await browser.newPage();
  await page.route('http://localhost/audio-check', route => route.fulfill({contentType: 'text/html', body: '<title>Hawkline audio QA</title>'}));
  await page.goto('http://localhost/audio-check');
  const bundle = await build({entryPoints: ['src/audio/soundEngine.ts'], format: 'iife', globalName: 'HawkAudio', bundle: true, write: false});
  await page.addScriptTag({content: bundle.outputFiles[0].text});
  const {measurements, runningAtRest, activeAfterClose, pcm, rate} = await page.evaluate(async moduleSource => {
    const NativeAudio = window.AudioContext;
    const ctx = new NativeAudio({sampleRate: 24000});
    await ctx.resume();
    const moduleUrl = URL.createObjectURL(new Blob([moduleSource], {type: 'text/javascript'}));
    await ctx.audioWorklet.addModule(moduleUrl);
    URL.revokeObjectURL(moduleUrl);
    const chunks = [];
    const recorder = new AudioWorkletNode(ctx, 'hawkline-recorder', {channelCount: 2, channelCountMode: 'explicit'});
    recorder.port.onmessage = ({data}) => chunks.push(data);
    recorder.connect(ctx.destination);
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (node, ...indices) {
      return connect.call(this, node === ctx.destination ? recorder : node, ...indices);
    };
    // A shared context keeps the recorder on the same clock as the game's gain envelopes.
    window.AudioContext = function () { return ctx; };
    let active = 0;
    for (const method of ['createOscillator', 'createBufferSource']) {
      const create = ctx[method].bind(ctx);
      ctx[method] = (...args) => {
        const source = create(...args);
        const start = source.start.bind(source);
        source.start = (...args) => { active++; return start(...args); };
        source.addEventListener('ended', () => active--);
        return source;
      };
    }
    const engine = new window.HawkAudio.SoundEngine();
    engine.unlock();
    engine.setVolumes(.85, 0, .75);
    const jet = {x: 0, y: 80, z: 0, speed: 0, spec: {id: 'falcon', baseSpeed: 232}, phase: 'carrier_ready',
      boosting: false, throttleCharge: 0, incomingMissileId: null, lockProgress: 0};
    const right = {x: 1, y: 0, z: 0};
    let scene = 'hangar';
    let missiles = [];
    const update = () => engine.updateContinuous(scene, jet, right, missiles, false);
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const windows = [];
    const record = async (label, seconds, settle = .09) => {
      const start = ctx.currentTime;
      while (ctx.currentTime < start + seconds) { update(); await sleep(12); }
      windows.push({label, start: start + settle, end: ctx.currentTime});
    };
    await record('hangar', .55);
    scene = 'deck';
    await record('deckIdle', .5);
    jet.boosting = true; jet.throttleCharge = 1;
    await record('deckSpool', .6, .2);
    engine.playLaunchRelease();
    scene = 'flight'; jet.phase = 'airborne'; jet.speed = 232; jet.boosting = false;
    await record('cruise', .85, .55);
    jet.boosting = true;
    await record('boost', .55);
    jet.boosting = false;
    missiles = [{active: true, x: -22, y: 80, z: 0}];
    await record('passLeft', .55, .2);
    missiles[0].x = 22;
    await record('passRight', .55, .2);
    missiles = []; scene = 'quiet';
    await record('settle', .6, .5);
    for (const [label, duration] of [['playCannon', .24], ['playMissileLaunch', .62], ['playImpact', .42], ['playHitConfirm', .2], ['playExplosion', 1.2]]) {
      engine[label]();
      await record(label, duration, 0);
    }
    engine.setVolumes(.85, .45, .75, true);
    scene = 'flight'; jet.boosting = true;
    await record('muted', .45, .25);
    const runningAtRest = active;
    engine.setVolumes(.85, .45, .75);
    engine.playExplosion(); engine.playCannon(); engine.playMissileLaunch();
    await record('stacked', .64, 0);
    await sleep(140);
    const metrics = {};
    for (const {label, start, end} of windows) {
      let l = 0, r = 0, peak = 0, count = 0;
      for (const block of chunks) {
        const first = Math.max(0, Math.ceil((start - block.start) * ctx.sampleRate));
        const last = Math.min(block.left.length, Math.floor((end - block.start) * ctx.sampleRate));
        for (let i = first; i < last; i++) {
          const a = block.left[i], b = block.right[i];
          l += a * a; r += b * b; peak = Math.max(peak, Math.abs(a), Math.abs(b)); count++;
        }
      }
      metrics[label] = {left: Math.sqrt(l / count), right: Math.sqrt(r / count), peak, count};
    }
    // Export the captured stereo demo as signed 16-bit interleaved WAV data.
    const bytes = new Uint8Array(chunks.length * 2048 * 4), view = new DataView(bytes.buffer);
    let offset = 0;
    for (const block of chunks) {
      for (let i = 0; i < block.left.length; i++) {
        view.setInt16(offset, Math.round(Math.max(-1, Math.min(1, block.left[i])) * 32767), true);
        view.setInt16(offset + 2, Math.round(Math.max(-1, Math.min(1, block.right[i])) * 32767), true);
        offset += 4;
      }
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    await sleep(700);
    engine.dispose();
    await sleep(30);
    AudioNode.prototype.connect = connect;
    window.AudioContext = NativeAudio;
    return {measurements: metrics, runningAtRest, activeAfterClose: ctx.state, pcm: btoa(binary), rate: ctx.sampleRate};
  }, meterModule);

  const out = 'test-results/audio';
  mkdirSync(out, {recursive: true});
  const samples = Buffer.from(pcm, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(samples.length + 36, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 4, 28); header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(samples.length, 40);
  writeFileSync(out + '/flight-mix.wav', Buffer.concat([header, samples]));
  writeFileSync(out + '/levels.json', JSON.stringify({measurements, runningAtRest, activeAfterClose}, null, 2));
  const m = measurements;
  for (const [label, metric] of Object.entries(m)) {
    assert(metric.count > 500, label + ' did not contain an audio measurement');
    assert(metric.peak < .96, label + ' clipped');
  }
  for (const name of ['hangar', 'deckIdle', 'cruise', 'playCannon', 'playMissileLaunch', 'playImpact', 'playHitConfirm', 'playExplosion']) {
    assert(m[name].peak > .008, name + ' was inaudible');
  }
  assert(m.deckSpool.left > m.deckIdle.left * 1.2, 'Spool-up did not raise engine level');
  assert(m.boost.left > m.cruise.left * 1.15, 'Afterburner did not raise engine level');
  assert(m.passLeft.left > m.passLeft.right * 1.3 && m.passRight.right > m.passRight.left * 1.3, 'Missile pass did not cross the stereo field');
  assert(m.muted.peak < .00005, 'Mute did not attenuate the master bus');
  assert.equal(runningAtRest, 6, 'One-shot voices outlived their sound');
  assert.equal(activeAfterClose, 'closed', 'Audio context outlived disposal');
  console.log('Flight mix passed: ' + Object.keys(m).length + ' measurements, six steady voices, stereo flyby, mute and peak checks.');
} finally {
  await browser.close();
}

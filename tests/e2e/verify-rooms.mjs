import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

// Exercise the exact executable and web assets shipped to the person hosting the game.
const temp = await mkdtemp(path.join(os.tmpdir(), 'hawkline-room-test-'));
let host, relay, browser;
const connections = new Set();
try {
  const archive = unzipSync(await readFile(process.argv[2] || 'Hawkline-Portable.zip'));
  for (const [name, bytes] of Object.entries(archive)) {
    if (!name.startsWith('Hawkline/dist/') && name !== 'Hawkline/host/server.cjs') continue;
    const destination = path.resolve(temp, name.slice('Hawkline/'.length));
    assert(destination.startsWith(temp + path.sep));
    await mkdir(path.dirname(destination), {recursive: true});
    await writeFile(destination, bytes);
  }
  host = spawn(process.execPath, ['host/server.cjs'], {
    cwd: temp, stdio: ['ignore','pipe','inherit'], windowsHide: true,
    env: {...process.env, HAWKLINE_SERVER_PORT: '0', HAWKLINE_HOST: '127.0.0.1'}
  });
  const hostPort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Portable host did not report its listening port')), 10000);
    const stopped = () => { clearTimeout(timer); reject(new Error('Portable host exited before listening')); };
    host.once('error', stopped);
    host.once('exit', stopped);
    let output = '';
    host.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/http:\/\/localhost:(\d+)\//);
      if (!match) return;
      clearTimeout(timer);
      host.off('exit', stopped);
      resolve(Number(match[1]));
    });
  });
  const origin = `http://127.0.0.1:${hostPort}`;
  assert.deepEqual(await (await fetch(origin + '/health')).json(), {ok: true});
  assert.match(await (await fetch(origin)).text(), /name="hawkline-rooms" content="\/rooms"/);

  // One pilot flies through a TCP relay. Dropping its live sockets reproduces a broken
  // connection while the second pilot remains online and can observe the simulated seat.
  relay = net.createServer(client => {
    const upstream = net.connect(hostPort, '127.0.0.1');
    connections.add(client);
    client.pipe(upstream).pipe(client);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('close', () => { connections.delete(client); upstream.destroy(); });
    upstream.on('close', () => client.destroy());
  });
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
    args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-timer-throttling','--disable-renderer-backgrounding']
  });
  const errors = [];
  async function enterRoom(address) {
    const page = await browser.newPage({viewport: {width: 640, height: 400}});
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(address);
    await page.click('#btn-play');
    await page.fill('#inp-room', 'COAST');
    await page.click('#btn-launch-sortie');
    return page;
  }
  const lead = await enterRoom(`http://127.0.0.1:${relay.address().port}`);
  const wing = await enterRoom(origin);
  const bothPresent = page => page.waitForFunction(() => window.__HAWKLINE_DEBUG__?.().room?.humanPilots === 2);
  await Promise.all([bothPresent(lead), bothPresent(wing)]);
  await lead.keyboard.down('Space');
  await lead.waitForFunction(() => window.__HAWKLINE_DEBUG__().player.ammo < 299);
  await lead.keyboard.up('Space');
  const before = await lead.evaluate(() => window.__HAWKLINE_DEBUG__());
  const other = await wing.evaluate(() => window.__HAWKLINE_DEBUG__().room);
  assert.notEqual(before.room.team, other.team);
  assert.equal(other.code, 'COAST');

  const restoredConnection = lead.waitForEvent('websocket', {predicate: socket => socket.url().includes('/rooms?')});
  const restoredFrame = restoredConnection.then(socket => socket.waitForEvent('framereceived', {
    predicate: event => {
      const frame = JSON.parse(event.payload.toString());
      return frame.type === 'snapshot' && frame.players.filter(p => !p.isBot).length === 2;
    }
  }));
  for (const socket of connections) socket.destroy();
  const incoming = JSON.parse((await restoredFrame).payload.toString());
  const restored = incoming.players.find(p => p.id === before.room.pilot);
  assert.equal(incoming.players.length, 16);
  assert.equal(restored?.isBot, false);
  assert.equal(restored.team, before.room.team);
  assert(restored.ammo <= before.player.ammo);
  await bothPresent(lead);
  await bothPresent(wing);
  const final = await lead.evaluate(() => window.__HAWKLINE_DEBUG__());
  assert.equal(final.room.pilot, before.room.pilot);
  assert.equal(final.room.team, before.room.team);
  assert.equal(final.room.code, 'COAST');
  await lead.keyboard.down('Space');
  await lead.waitForFunction(ammo => window.__HAWKLINE_DEBUG__().player.ammo < ammo, final.player.ammo);
  await lead.keyboard.up('Space');
  assert.deepEqual(errors, []);
  console.log(`Portable room COAST: two browsers, 14 AI seats, ${restored.id} restored on team ${restored.team} with ${restored.ammo} rounds.`);
} finally {
  await browser?.close();
  for (const socket of connections) socket.destroy();
  if (relay?.listening) await new Promise(resolve => relay.close(resolve));
  if (host && host.exitCode === null && host.signalCode === null) {
    const exited = once(host, 'exit');
    host.kill();
    await exited;
  }
  if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('hawkline-room-test-')) {
    await rm(temp, {recursive: true, force: true});
  }
}

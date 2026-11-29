import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { attachRooms } from '../../server/rooms';
import type { RoomFrame } from '../../src/networking/roomProtocol';

interface Welcome { type: 'welcome'; id: string; token: string; room: string }
type RoomMessage = Welcome | RoomFrame;

function nextMessage<T extends RoomMessage>(socket: WebSocket, accepts: (message: RoomMessage) => message is T): Promise<T> {
  return new Promise((resolve, reject) => {
    const read = (data: WebSocket.RawData) => {
      const message: RoomMessage = JSON.parse(data.toString());
      if (accepts(message)) { stop(); resolve(message); }
    };
    const closed = () => { stop(); reject(new Error('Socket closed while waiting for a room message')); };
    const stop = () => { socket.off('message', read); socket.off('close', closed); };
    socket.on('message', read);
    socket.once('close', closed);
  });
}

function welcome(socket: WebSocket) {
  return nextMessage(socket, (msg): msg is Welcome => msg.type === 'welcome');
}

function snapshot(socket: WebSocket, matches: (frame: RoomFrame) => boolean) {
  return nextMessage(socket, (msg): msg is RoomFrame => msg.type === 'snapshot' && matches(msg));
}

it('replicates human pilots, their flight and cannon fire in the same room', async () => {
  const server = createServer();
  attachRooms(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const pilot = new WebSocket(`ws://127.0.0.1:${port}/rooms?room=TEST&callsign=LEAD`);
  const observer = new WebSocket(`ws://127.0.0.1:${port}/rooms?room=TEST&callsign=WING`);
  try {
    const seenByWing = new Promise<RoomFrame>((resolve, reject) => {
      observer.on('error', reject);
      observer.on('message', bytes => {
        const frame = JSON.parse(bytes.toString());
        if (frame.type === 'snapshot' && (frame as RoomFrame).players.some(p => p.callsign === 'LEAD' && p.ammo < 300)) {
          resolve(frame);
        }
      });
    });
    await once(pilot, 'open');
    pilot.send(JSON.stringify({type: 'input', steerY: 0.35, boost: true, fireCannon: true}));
    const frame = await seenByWing;
    const humans = frame.players.filter(p => !p.isBot);
    expect(frame.players).toHaveLength(16);
    expect(humans.map(p => p.callsign).sort()).toEqual(['LEAD', 'WING']);
    expect(humans[0].team).not.toBe(humans[1].team);
    expect(humans.find(p => p.callsign === 'LEAD')?.boosting).toBe(true);
    expect(frame.bullets.length).toBeGreaterThan(0);
  } finally {
    pilot.terminate();
    observer.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it('acquires and pins a hostile on the server, then replicates a guided standard launch', async () => {
  const server = createServer();
  attachRooms(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/rooms?room=RADAR`;
  const lead = new WebSocket(url + '&callsign=LEAD');
  const wing = new WebSocket(url + '&callsign=WING');
  try {
    const [pilot, hostile] = await Promise.all([welcome(lead), welcome(wing)]);
    await snapshot(lead, f => {
      const target = f.radar?.lockIds.indexOf(hostile.id) ?? -1;
      return target >= 0 && f.radar?.lockProgresses[target] === 1;
    });
    lead.send(JSON.stringify({type: 'input', priority: hostile.id}));
    await snapshot(lead, f => f.radar?.pinnedTargetId === hostile.id);
    const observed = snapshot(wing, f => f.missiles.some(m => m.ownerId === pilot.id && m.targetId === hostile.id));
    lead.send(JSON.stringify({type: 'input', priority: pilot.id, fireMissile: true}));
    const frame = await observed;
    expect(frame.radar?.pinnedTargetId).toBeNull();
    expect(frame.players.find(p => p.id === pilot.id)?.lockedTargetId).toBe(hostile.id);
    expect(frame.missiles.filter(m => m.ownerId === pilot.id)).toHaveLength(1);
  } finally {
    lead.terminate();
    wing.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 15_000);

it('keeps a disconnected airframe in flight and restores its pilot, inventory and team', async () => {
  const server = createServer();
  attachRooms(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/rooms?room=RESCUE`;
  const connections: WebSocket[] = [];
  function connect(callsign: string, token?: string) {
    const socket = new WebSocket(url + '&callsign=' + callsign, token ? ['resume.' + token] : []);
    connections.push(socket);
    return socket;
  }
  try {
    const lead = connect('LEAD');
    const assigned = await welcome(lead);
    const wing = connect('WING');
    await welcome(wing);
    const beforeDrop = snapshot(wing, f => f.players.some(p => p.id === assigned.id && p.ammo < 300));
    lead.send(JSON.stringify({type: 'input', fireCannon: true}));
    const before = (await beforeDrop).players.find(p => p.id === assigned.id)!;
    const lost = snapshot(wing, f => f.players.some(p => p.id === assigned.id && p.isBot));
    lead.terminate();
    expect((await lost).players.filter(p => p.isBot)).toHaveLength(15);

    const newcomer = connect('COVER');
    expect((await welcome(newcomer)).id).not.toBe(assigned.id);
    const returning = connect('LEAD', assigned.token);
    const renewed = await welcome(returning);
    expect(renewed.id).toBe(assigned.id);
    expect(renewed.token).not.toBe(assigned.token);
    const frame = await snapshot(wing, f => f.players.some(p => p.id === assigned.id && !p.isBot));
    const restored = frame.players.find(p => p.id === assigned.id)!;
    expect(restored.team).toBe(before.team);
    expect(restored.callsign).toBe('LEAD');
    expect(restored.ammo).toBeLessThanOrEqual(before.ammo);
    expect(frame.players).toHaveLength(16);
    expect(frame.players.filter(p => !p.isBot)).toHaveLength(3);

    const staleConnection = connect('LEAD', assigned.token);
    const [closeCode] = await once(staleConnection, 'close');
    expect(closeCode).toBe(1008);
    const freed = snapshot(wing, f => f.players.some(p => p.id === assigned.id && p.isBot && p.callsign !== 'LEAD'));
    returning.close(1000, 'Left room');
    await freed;
    const replacement = connect('RELIEF');
    expect((await welcome(replacement)).id).toBe(assigned.id);
  } finally {
    for (const socket of connections) socket.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it('holds an empty room for its last returning pilot and releases it after the grace period', async () => {
  const server = createServer();
  attachRooms(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/rooms?room=LAST`;
  const pilot = new WebSocket(url);
  const connections = [pilot];
  const clock = vi.spyOn(Date, 'now');
  try {
    const assigned = await welcome(pilot);
    const disconnected = once(pilot, 'close');
    pilot.terminate();
    await disconnected;
    const restored = new WebSocket(url, 'resume.' + assigned.token);
    connections.push(restored);
    const renewed = await welcome(restored);
    expect(renewed.id).toBe(assigned.id);
    const disconnectedAgain = once(restored, 'close');
    restored.terminate();
    await disconnectedAgain;
    // A new HTTP request ensures the server has processed the preceding socket close.
    const witness = new WebSocket(url + '&callsign=WITNESS');
    connections.push(witness);
    expect((await welcome(witness)).id).not.toBe(assigned.id);
    clock.mockReturnValue(Date.now() + 12_001);
    const expired = new WebSocket(url, 'resume.' + renewed.token);
    connections.push(expired);
    expect((await once(expired, 'close'))[0]).toBe(1008);
    await snapshot(witness, frame => frame.players.some(p => p.id === assigned.id && p.isBot && p.callsign !== 'PILOT'));
    const next = new WebSocket(url);
    connections.push(next);
    expect((await welcome(next)).id).toBe(assigned.id);
  } finally {
    clock.mockRestore();
    for (const socket of connections) socket.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

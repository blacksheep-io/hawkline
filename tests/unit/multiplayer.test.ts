import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import WebSocket from 'ws';
import { attachRooms } from '../../server/rooms';
import type { RoomFrame } from '../../src/networking/roomProtocol';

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

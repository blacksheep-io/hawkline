/**
 * HAWKLINE Optional Dedicated Authoritative WebSocket Room Server
 * Zero external dependencies — uses Node's built-in HTTP + RFC 6455 WebSocket upgrade.
 * Demonstrates real room management, ping latency, and 20 Hz state snapshot broadcast.
 *
 * Run with: npm run server
 */
import http from 'node:http';
import crypto from 'node:crypto';
import type { Duplex } from 'node:stream';

interface PlayerSession {
  id: string;
  callsign: string;
  room: string;
  team: 0 | 1;
  socket: Duplex;
  state: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    roll: number;
    speed: number;
    hp: number;
  };
}

const PORT = Number(process.env.HAWKLINE_SERVER_PORT || 8787);
const rooms = new Map<string, Map<string, PlayerSession>>();

function encodeWsText(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  if (len < 126) {
    return Buffer.concat([Buffer.from([0x81, len]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(len, 2);
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(chunk: Buffer): string[] {
  const messages: string[] = [];
  let offset = 0;
  while (offset + 2 <= chunk.length) {
    const opcode = chunk[offset] & 0x0f;
    const masked = (chunk[offset + 1] & 0x80) !== 0;
    let len = chunk[offset + 1] & 0x7f;
    offset += 2;
    if (len === 126 && offset + 2 <= chunk.length) {
      len = chunk.readUInt16BE(offset);
      offset += 2;
    } else if (len === 127) {
      break;
    }
    if (opcode === 0x8) break; // Close frame
    let maskKey: Buffer | null = null;
    if (masked) {
      if (offset + 4 > chunk.length) break;
      maskKey = chunk.subarray(offset, offset + 4);
      offset += 4;
    }
    if (offset + len > chunk.length) break;
    const data = Buffer.from(chunk.subarray(offset, offset + len));
    offset += len;
    if (maskKey) {
      for (let i = 0; i < data.length; i++) data[i] ^= maskKey[i % 4];
    }
    if (opcode === 0x1) messages.push(data.toString('utf8'));
  }
  return messages;
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  res.writeHead(404);
  res.end('HAWKLINE Room Server');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n'
    ].join('\r\n')
  );

  const url = new URL(req.url || '/', `http://localhost:${PORT}`);
  const roomCode = (url.searchParams.get('room') || 'PUBLIC').slice(0, 16);
  const callsign = (url.searchParams.get('callsign') || 'PILOT').slice(0, 12);
  const id = crypto.randomUUID().slice(0, 8);

  if (!rooms.has(roomCode)) rooms.set(roomCode, new Map());
  const roomMap = rooms.get(roomCode)!;
  const team: 0 | 1 = roomMap.size % 2 === 0 ? 0 : 1;

  const session: PlayerSession = {
    id,
    callsign,
    room: roomCode,
    team,
    socket,
    state: { x: 0, y: 120, z: team ? -1800 : 1200, yaw: 0, pitch: 0, roll: 0, speed: 230, hp: 100 }
  };
  roomMap.set(id, session);

  socket.on('data', (buf) => {
    for (const text of decodeWsFrames(buf)) {
      try {
        const msg = JSON.parse(text) as Record<string, unknown>;
        if (msg.type === 'ping') {
          socket.write(encodeWsText(JSON.stringify({ type: 'pong', ts: msg.ts })));
        } else if (msg.type === 'state') {
          session.state.x = Number(msg.x) || 0;
          session.state.y = Number(msg.y) || 0;
          session.state.z = Number(msg.z) || 0;
          session.state.yaw = Number(msg.yaw) || 0;
          session.state.pitch = Number(msg.pitch) || 0;
          session.state.roll = Number(msg.roll) || 0;
          session.state.speed = Number(msg.speed) || 0;
          session.state.hp = Number(msg.hp) || 0;
        }
      } catch {
        // Ignore invalid frame
      }
    }
  });

  const cleanup = () => {
    roomMap.delete(id);
    if (roomMap.size === 0) rooms.delete(roomCode);
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

let tick = 0;
setInterval(() => {
  tick++;
  for (const [, roomMap] of rooms) {
    if (roomMap.size === 0) continue;
    const players = [...roomMap.values()].map((p) => ({
      id: p.id,
      callsign: p.callsign,
      team: p.team,
      specIndex: 0,
      ...p.state
    }));
    const payload = encodeWsText(
      JSON.stringify({
        type: 'snapshot',
        tick,
        score: [0, 0],
        timeRemaining: 300,
        players
      })
    );
    for (const p of roomMap.values()) {
      try {
        p.socket.write(payload);
      } catch {
        // Ignore broken socket; close handler removes it
      }
    }
  }
}, 50);

server.listen(PORT, () => {
  console.log(`HAWKLINE Authoritative WS Server listening on ws://localhost:${PORT}`);
});

import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { AIRCRAFT_SPECS } from '../src/aircraft/aircraftConfig';
import { computeAiPilotInput } from '../src/ai/aiPilot';
import { CombatSystem, STREAK_CATALOG, type StreakId } from '../src/combat/combatSystem';
import { buildWorldLayout } from '../src/environment/worldStructures';
import { sampleAircraft, sampleRadar, type RoomFrame } from '../src/networking/roomProtocol';
import { createAircraftEntity, placeAircraftForSpawn, stepAircraftPhysics, type PilotInput } from '../src/physics/flightPhysics';

const neutral = (): PilotInput => ({
  steerX: 0, steerY: 0, boost: false, snapRoll: false, fireCannon: false, fireMissile: false, eject: false
});
const colliders = buildWorldLayout().colliders;
const clampIndex = (value: string | null, count: number) => Math.min(count - 1, Math.max(0, Math.trunc(Number(value)) || 0));
const cleanName = (value: string | null, fallback: string) => (value || '').replace(/[^\w -]/g, '').trim().slice(0, 16).toUpperCase() || fallback;
const axis = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;

function newPilot(slot: number, options?: URLSearchParams) {
  const human = Boolean(options);
  const team = (slot % 2) as 0 | 1;
  const jet = createAircraftEntity({
    id: `flight-${slot}`, team, isPlayer: human, isBot: !human,
    callsign: human ? cleanName(options!.get('callsign'), 'PILOT') : `${team ? 'KESTREL' : 'HAWK'}-${(slot >> 1) + 1}`,
    specIndex: human ? clampIndex(options!.get('airframe'), AIRCRAFT_SPECS.length) : slot % AIRCRAFT_SPECS.length,
    liveryIndex: clampIndex(options?.get('paint') ?? null, 4), x: 0, y: 0, z: 0, yaw: 0
  });
  placeAircraftForSpawn(jet, false, slot >> 1);
  return jet;
}

interface Seat {
  socket: WebSocket;
  token: string;
  input: PilotInput;
  cannonPressed: boolean;
  slots: [StreakId, StreakId];
  assist: 'auto' | 'easy' | 'expert';
  receivedAt: number;
}

class Room {
  readonly seats = new Map<number, Seat>();
  readonly reservations = new Map<string, { slot: number; until: number }>();
  readonly jets = Array.from({ length: 16 }, (_, slot) => newPilot(slot));
  readonly combat = new CombatSystem();
  readonly score: [number, number] = [0, 0];
  remaining = 300;

  get complete() { return this.remaining <= 0 || Math.max(...this.score) >= 75; }

  step(dt: number) {
    for (const [slot, jet] of this.jets.entries()) {
      const seat = this.seats.get(slot);
      if (jet.phase === 'destroyed' || jet.phase === 'ejected') {
        stepAircraftPhysics(jet, neutral(), 'auto', colliders, dt);
        if (jet.respawnTimer <= 0) placeAircraftForSpawn(jet, false, slot >> 1);
        continue;
      }
      const input = seat
        ? Date.now() - seat.receivedAt < 600 ? seat.input : neutral()
        : computeAiPilotInput(jet, this.jets, colliders, this.combat, 'veteran', true, dt);
      const ev = stepAircraftPhysics(jet, input, seat?.assist ?? 'auto', colliders, dt);
      if (ev.crashed) this.combat.spawnExplosion(jet.x, jet.y, jet.z, 25);
      if (seat) {
        this.combat.updateTargetLock(jet, this.jets, null, dt);
        if (input.fireCannon || seat.cannonPressed) this.combat.fireCannon(jet);
        if (seat.input.fireMissile) this.combat.fireMissileSalvo(jet, seat.input.fireMultiMissile === true);
        seat.cannonPressed = false;
        seat.input.fireMissile = seat.input.fireMultiMissile = seat.input.snapRoll = seat.input.eject = false;
      }
    }
    this.combat.step(this.jets, null, this.score, dt);
    this.remaining = Math.max(0, this.remaining - dt);
  }

  frame(): RoomFrame {
    return {
      type: 'snapshot', players: this.jets.map(sampleAircraft), score: this.score,
      timeRemaining: this.remaining, complete: this.complete, feed: this.combat.killFeed,
      bullets: this.combat.bullets.filter(b => b.active).map(({x,y,z,vx,vy,vz,team}) => ({x,y,z,vx,vy,vz,team})),
      missiles: this.combat.missiles.filter(m => m.active).map(({id,ownerId,targetId,x,y,z,yaw,pitch}) => ({id,ownerId,targetId,x,y,z,yaw,pitch})),
      particles: this.combat.particles.filter(p => p.active).slice(0, 110).map(
        ({x,y,z,size,r,g,b,a,life,maxLife}) => ({x,y,z,size,r,g,b,a: a * life / maxLife})
      )
    };
  }
}

/** One game clock and one set of hit/score decisions per room. Vite's HMR has its own upgrade path. */
export function attachRooms(http: Server, standalone = false): void {
  const rooms = new Map<string, Room>();
  const sockets = new WebSocketServer({
    noServer: true, maxPayload: 2048,
    perMessageDeflate: { threshold: 1024, serverNoContextTakeover: true }
  });
  http.on('upgrade', (request, socket, head) => {
    let url: URL;
    try { url = new URL(request.url || '/', 'http://localhost'); }
    catch { socket.destroy(); return; }
    if (url.pathname !== '/rooms' && !(standalone && url.pathname === '/')) {
      if (standalone) socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, ws => {
      const name = cleanName(url.searchParams.get('room'), 'PUBLIC');
      const existing = rooms.get(name);
      const resumeKey = ws.protocol.startsWith('resume.') ? ws.protocol.slice(7) : '';
      const held = existing?.reservations.get(resumeKey);
      // A changing network can deliver the new handshake before TCP reports the
      // old link dead. The active ticket proves ownership in either order.
      const active = resumeKey && existing ? [...existing.seats].find(([, seat]) => seat.token === resumeKey) : undefined;
      if (resumeKey && !active && (!held || held.until <= Date.now())) { ws.close(1008, 'Seat expired'); return; }
      if (!existing && rooms.size >= 32) { ws.close(1013, 'Flight deck full'); return; }
      const room = existing ?? new Room();
      const reserved = new Set(Array.from(room.reservations.values(), r => r.slot));
      const slot = active?.[0] ?? held?.slot ?? room.jets.findIndex((_, i) => !room.seats.has(i) && !reserved.has(i));
      if (slot < 0 || (room.complete && !resumeKey)) { ws.close(1008, 'Room unavailable'); return; }
      room.reservations.delete(resumeKey);
      rooms.set(name, room);
      const urlSlots = url.searchParams.getAll('streak');
      const validStreak = (i: number, fallback: StreakId) => Object.hasOwn(STREAK_CATALOG, urlSlots[i]) ? urlSlots[i] as StreakId : fallback;
      const assist = url.searchParams.get('assist');
      const seat: Seat = {
        socket: ws, token: randomUUID(), input: neutral(), cannonPressed: false, receivedAt: Date.now(),
        slots: [validStreak(0, 'shield'), validStreak(1, 'drone')],
        assist: assist === 'easy' || assist === 'expert' ? assist : 'auto'
      };
      room.seats.set(slot, seat);
      active?.[1].socket.close(1008, 'Pilot reconnected');
      const jet = resumeKey ? room.jets[slot] : (room.jets[slot] = newPilot(slot, url.searchParams));
      jet.isBot = false;
      jet.isPlayer = true;
      ws.send(JSON.stringify({ type: 'welcome', id: jet.id, room: name, token: seat.token }));
      ws.on('error', () => ws.terminate());
      let windowStart = Date.now(), count = 0;
      ws.on('message', (data, binary) => {
        if (room.seats.get(slot) !== seat) return;
        if (binary) { ws.close(1003, 'Text inputs required'); return; }
        if (Date.now() - windowStart >= 1000) { windowStart = Date.now(); count = 0; }
        if (++count > 160) { ws.close(1008, 'Input rate exceeded'); return; }
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type !== 'input' || room.complete) return;
          seat.receivedAt = Date.now();
          seat.cannonPressed ||= msg.fireCannon === true;
          seat.input = {
            steerX: axis(msg.steerX), steerY: axis(msg.steerY), boost: msg.boost === true,
            snapRoll: seat.input.snapRoll || msg.snapRoll === true, eject: seat.input.eject || msg.eject === true,
            fireCannon: msg.fireCannon === true,
            fireMissile: seat.input.fireMissile || msg.fireMissile === true,
            fireMultiMissile: seat.input.fireMultiMissile || (msg.fireMissile === true && msg.multi === true)
          };
          if (msg.cycle === true) room.combat.cycleTarget(jet, room.jets, null);
          if (typeof msg.priority === 'string' && /^flight-(?:[0-9]|1[0-5])$/.test(msg.priority)) {
            room.combat.pinTarget(jet, msg.priority);
          }
          if (msg.slot === 0 || msg.slot === 1) {
            const idx = msg.slot as 0 | 1;
            room.combat.activateStreak(jet, idx, seat.slots[idx]);
          }
        } catch { /* Ignore incomplete input. */ }
      });
      ws.on('close', code => {
        if (room.seats.get(slot) !== seat) return;
        room.seats.delete(slot);
        if (code === 1006 || code === 1001) {
          jet.isBot = true;
          jet.isPlayer = false;
          room.reservations.set(seat.token, {slot, until: Date.now() + 12_000});
        } else {
          room.jets[slot] = newPilot(slot);
        }
        if (!room.seats.size && !room.reservations.size) rooms.delete(name);
      });
    });
  });

  let previous = performance.now();
  let elapsed = 0;
  let tick = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    elapsed += Math.min(0.1, (now - previous) / 1000);
    previous = now;
    while (elapsed >= 1 / 60) {
      elapsed -= 1 / 60;
      tick++;
      for (const [name, room] of rooms) {
        for (const [key, reservation] of room.reservations) {
          if (reservation.until <= Date.now()) {
            room.reservations.delete(key);
            room.jets[reservation.slot] = newPilot(reservation.slot);
          }
        }
        if (!room.seats.size) {
          if (!room.reservations.size) rooms.delete(name);
          continue;
        }
        if (!room.complete) room.step(1 / 60);
        if (tick % 4 !== 0) continue;
        const round = (_: string, value: unknown) => typeof value === 'number' ? Math.round(value * 100) / 100 : value;
        const shared = JSON.stringify(room.frame(), round).slice(0, -1);
        for (const [slot, {socket}] of room.seats) {
          if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 128_000) {
            socket.send(shared + ',"radar":' + JSON.stringify(sampleRadar(room.jets[slot]), round) + '}');
          }
        }
      }
    }
  }, 16);
  timer.unref();
  http.on('close', () => { clearInterval(timer); for (const ws of sockets.clients) ws.terminate(); sockets.close(); });
}

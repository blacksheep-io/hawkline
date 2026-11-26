export interface RemoteAircraftState {
  id: string;
  callsign: string;
  team: 0 | 1;
  specIndex: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  hp: number;
}

export interface RoomSnapshotMsg {
  type: 'snapshot';
  tick: number;
  score: [number, number];
  timeRemaining: number;
  players: RemoteAircraftState[];
}

const WS_URL = (import.meta.env?.VITE_MULTIPLAYER_WS_URL as string | undefined) ?? '';

export function isMultiplayerConfigured(): boolean {
  return Boolean(WS_URL);
}

/**
 * Optional WebSocket client for connecting to HAWKLINE's dedicated authoritative server (`server/index.ts`).
 * Never required for offline play; clearly marks offline fallback when unconfigured.
 */
export class MultiplayerClient {
  private ws: WebSocket | null = null;
  connected = false;
  roomCode = '';
  pingMs: number | null = null;

  connect(
    roomCode: string,
    callsign: string,
    onSnapshot: (snap: RoomSnapshotMsg) => void,
    onStatus: (status: string) => void
  ): void {
    if (!WS_URL) {
      onStatus('Offline mode (no multiplayer server configured)');
      return;
    }
    this.disconnect();
    this.roomCode = roomCode;
    try {
      const ws = new WebSocket(`${WS_URL}?room=${encodeURIComponent(roomCode)}&callsign=${encodeURIComponent(callsign)}`);
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        onStatus(`Connected to room ${roomCode}`);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as RoomSnapshotMsg | { type: 'pong'; ts: number };
          if (msg.type === 'pong') {
            this.pingMs = Math.round(performance.now() - msg.ts);
          } else if (msg.type === 'snapshot') {
            onSnapshot(msg);
          }
        } catch {
          // Ignore malformed packet
        }
      };
      ws.onclose = () => {
        this.connected = false;
        onStatus('Disconnected from multiplayer room');
      };
      ws.onerror = () => {
        this.connected = false;
        onStatus('Multiplayer connection failed — using offline AI');
      };
    } catch {
      onStatus('Multiplayer unavailable');
    }
  }

  sendInputState(state: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    roll: number;
    speed: number;
    hp: number;
  }): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'state', ...state }));
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
  }
}

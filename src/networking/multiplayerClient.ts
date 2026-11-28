import type { InputActions } from '../input/inputManager';
import type { HawklineProfileV2 } from '../persistence/saveStore';
import type { RoomFrame } from './roomProtocol';

function roomEndpoint(): string {
  if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return '';
  const configured = import.meta.env?.VITE_MULTIPLAYER_WS_URL;
  if (configured) return configured;
  return import.meta.env?.DEV ? `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/rooms` : '';
}

export function isMultiplayerConfigured(): boolean { return Boolean(roomEndpoint()); }

export class MultiplayerClient {
  private socket: WebSocket | null = null;
  private lastSent = 0;
  private lastActions = '';
  id = '';
  roomCode = '';
  get connected(): boolean { return Boolean(this.id); }

  connect(code: string, profile: HawklineProfileV2, onFrame: (frame: RoomFrame) => void, onLost: () => void): void {
    this.disconnect();
    try {
      const url = new URL(roomEndpoint());
      url.searchParams.set('room', code || 'PUBLIC');
      url.searchParams.set('callsign', profile.callsign);
      url.searchParams.set('airframe', String(profile.selectedJet));
      url.searchParams.set('paint', String(profile.liveries[profile.selectedJet] || 0));
      url.searchParams.set('assist', profile.settings.assistMode);
      for (const slot of profile.streakSlots) url.searchParams.append('streak', slot);
      const ws = this.socket = new WebSocket(url);
      ws.onmessage = event => {
        if (this.socket !== ws) return;
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg.type === 'welcome') {
          this.id = msg.id;
          this.roomCode = msg.room;
        } else if (msg.type === 'snapshot' && this.id) {
          onFrame(msg as RoomFrame);
        }
      };
      ws.onclose = () => {
        if (this.socket !== ws) return;
        this.disconnect();
        onLost();
      };
    } catch { onLost(); }
  }

  sendControls(input: InputActions, paused: boolean): void {
    const socket = this.socket;
    if (!this.connected || socket?.readyState !== WebSocket.OPEN) return;
    const p = input.pilot;
    const message = {
      type: 'input', steerX: paused ? 0 : Math.round(p.steerX * 100) / 100,
      steerY: paused ? 0 : Math.round(p.steerY * 100) / 100,
      boost: !paused && p.boost, fireCannon: !paused && p.fireCannon, fireMissile: !paused && p.fireMissile,
      snapRoll: !paused && p.snapRoll, eject: !paused && p.eject, cycle: !paused && input.cycleTargetPressed,
      slot: paused ? -1 : input.streak1Pressed ? 0 : input.streak2Pressed ? 1 : -1
    };
    const state = JSON.stringify(message);
    const now = performance.now();
    if (state === this.lastActions && now - this.lastSent < 180) return;
    this.lastActions = state;
    this.lastSent = now;
    socket.send(state);
  }

  disconnect(): void {
    const ws = this.socket;
    this.socket = null;
    this.id = '';
    this.roomCode = '';
    this.lastActions = '';
    if (ws) { ws.onclose = null; ws.onmessage = null; ws.close(); }
  }
}

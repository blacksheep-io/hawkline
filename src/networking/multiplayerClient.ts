import type { InputActions } from '../input/inputManager';
import type { HawklineProfileV2 } from '../persistence/saveStore';
import type { RoomFrame } from './roomProtocol';

function roomEndpoint(): string {
  if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return '';
  const configured = import.meta.env?.VITE_MULTIPLAYER_WS_URL || document.querySelector<HTMLMetaElement>('meta[name="hawkline-rooms"]')?.content;
  if (!configured && !import.meta.env?.DEV) return '';
  try {
    const url = new URL(configured || '/rooms', location.origin);
    if (url.protocol === 'http:') url.protocol = 'ws:';
    if (url.protocol === 'https:') url.protocol = 'wss:';
    return /^wss?:$/.test(url.protocol) ? url.href : '';
  } catch { return ''; }
}

export function isMultiplayerConfigured(): boolean { return Boolean(roomEndpoint()); }

export class MultiplayerClient {
  private socket: WebSocket | null = null;
  private lastSent = 0;
  private lastActions = '';
  private retryTimer?: ReturnType<typeof setTimeout>;
  reconnecting = false;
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
      let token = '';
      let attempts = 0;
      const open = () => {
        const ws = this.socket = token ? new WebSocket(url, 'resume.' + token) : new WebSocket(url);
        ws.onmessage = event => {
          if (this.socket !== ws) return;
          let msg;
          try { msg = JSON.parse(event.data); } catch { return; }
          if (msg.type === 'welcome') {
            this.id = msg.id;
            this.roomCode = msg.room;
            token = msg.token;
            attempts = 0;
            this.lastActions = '';
            this.reconnecting = false;
          } else if (msg.type === 'snapshot' && this.id) {
            onFrame(msg as RoomFrame);
          }
        };
        ws.onclose = event => {
          if (this.socket !== ws) return;
          if (token && event.code !== 1008 && attempts < 4) {
            this.reconnecting = true;
            this.retryTimer = setTimeout(open, [250, 600, 1200, 2400][attempts++]);
            return;
          }
          this.disconnect();
          onLost();
        };
      };
      open();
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
      multi: !paused && p.fireMissile && p.fireMultiMissile === true,
      priority: paused ? null : input.selectTargetId,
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
    clearTimeout(this.retryTimer);
    this.reconnecting = false;
    const ws = this.socket;
    this.socket = null;
    this.id = '';
    this.roomCode = '';
    this.lastActions = '';
    if (ws) { ws.onclose = null; ws.onmessage = null; ws.close(1000, 'Left room'); }
  }
}

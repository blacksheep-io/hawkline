import type { KillFeedItem } from '../combat/combatSystem';
import { createAircraftEntity, type AircraftEntity } from '../physics/flightPhysics';

export const BREAKWATER_TIME = 180;
export const BREAKWATER_NAME = 'BREAKWATER RUN';
export const BREAKWATER_CONTACTS = [
  { callsign: 'TERN', station: 'Lantern Cay', role: 'Scout', spec: 1, x: -70, y: 115, z: -1020, yaw: -.13 },
  { callsign: 'ROOK', station: 'Split Crown', role: 'Interceptor', spec: 0, x: 125, y: 205, z: -2470, yaw: 2.94 }
] as const;

export interface ContactReport {
  callsign: string;
  weapon: 'GUN' | 'MSL';
  elapsed: number;
}

/** The sortie clock starts at wheels-up. Each intercept is confirmed by a recorded combat kill. */
export class BreakwaterSortie {
  elapsed = 0;
  reports: ContactReport[] = [];
  activeContact: AircraftEntity | null = null;
  status: 'on-deck' | 'intercept' | 'clear' | 'expired' | 'lost' = 'on-deck';
  private delay = 0;
  private attempt = 0;

  get contact() { return BREAKWATER_CONTACTS[this.reports.length]; }
  get remaining() { return Math.max(0, BREAKWATER_TIME - this.elapsed); }

  update(player: AircraftEntity, aircraft: AircraftEntity[], feed: readonly KillFeedItem[], dt: number): boolean | null {
    if (this.status === 'on-deck') {
      if (player.phase !== 'airborne') return null;
      this.status = 'intercept';
    }
    if (this.status === 'clear') {
      this.delay -= dt;
      return this.delay <= 0 ? true : null;
    }
    if (player.phase === 'ejected' || player.phase === 'destroyed') {
      this.status = 'lost';
      return player.respawnTimer <= 0 ? false : null;
    }
    this.elapsed += dt;
    if (this.remaining <= 0) { this.status = 'expired'; return false; }

    if (this.activeContact?.phase === 'destroyed') {
      const downed = this.activeContact;
      const kill = feed.find(entry => entry.victim === downed.callsign && entry.killerTeam === player.team && entry.age <= dt * 2);
      if (kill && (kill.weapon === 'GUN' || kill.weapon === 'MSL')) {
        this.reports.push({ callsign: downed.callsign, weapon: kill.weapon, elapsed: this.elapsed });
        if (!this.contact) this.status = 'clear';
      }
      const idx = aircraft.indexOf(downed);
      if (idx >= 0) aircraft.splice(idx, 1);
      this.activeContact = null;
      this.delay = 1.7;
      return null;
    }
    this.delay -= dt;
    if (!this.activeContact && this.delay <= 0) {
      const c = this.contact;
      this.activeContact = createAircraftEntity({
        id: 'breakwater-' + (++this.attempt), callsign: c.callsign, team: 1, isPlayer: false, isBot: true,
        specIndex: c.spec, x: c.x, y: c.y, z: c.z, yaw: c.yaw,
        personality: this.reports.length ? 'interceptor' : 'cautious'
      });
      this.activeContact.aiPatrolAngle = 0;
      this.activeContact.spawnInvuln = 0;
      aircraft.push(this.activeContact);
    }
    return null;
  }
}

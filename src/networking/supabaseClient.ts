import { isPublicSupabaseKey } from './publicKey';

export interface LeaderboardEntry {
  callsign: string;
  level: number;
  kills: number;
  wins: number;
}

const url = (import.meta.env?.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const publicKey = import.meta.env?.VITE_SUPABASE_ANON_KEY || '';

export function isSupabaseConfigured(): boolean {
  return Boolean(url && isPublicSupabaseKey(publicKey));
}

function isEntry(row: unknown): row is LeaderboardEntry {
  if (!row || typeof row !== 'object') return false;
  const entry = row as Partial<LeaderboardEntry>;
  const count = (n: unknown, min: number) => typeof n === 'number' && Number.isSafeInteger(n) && n >= min;
  return typeof entry.callsign === 'string' && /^[\w -]{1,16}$/.test(entry.callsign)
    && count(entry.level, 1) && count(entry.kills, 0) && count(entry.wins, 0);
}

/** Published standings are a read-only feed. Solo progression belongs to the local SaveStore. */
export async function fetchLeaderboard(): Promise<{ ok: boolean; entries: LeaderboardEntry[] }> {
  if (!isSupabaseConfigured()) return { ok: false, entries: [] };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const headers: Record<string, string> = { apikey: publicKey };
    if (!publicKey.startsWith('sb_publishable_')) headers.Authorization = 'Bearer ' + publicKey;
    const query = 'select=callsign,level,kills,wins&verified_at=not.is.null&order=kills.desc,wins.desc,callsign.asc&limit=15';
    const res = await fetch(url + '/rest/v1/leaderboards?' + query, {
      headers, credentials: 'omit', redirect: 'error', signal: controller.signal
    });
    if (!res.ok) return { ok: false, entries: [] };
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) return {ok: false, entries: []};
    return {ok: true, entries: rows.filter(isEntry).slice(0, 15)};
  } catch {
    return { ok: false, entries: [] };
  } finally {
    clearTimeout(timeout);
  }
}

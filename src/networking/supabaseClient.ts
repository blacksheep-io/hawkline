import type { HawklineProfileV2 } from '../persistence/saveStore';

export interface LeaderboardEntry {
  callsign: string;
  level: number;
  kills: number;
  wins: number;
}

const SUPABASE_URL = (import.meta.env?.VITE_SUPABASE_URL as string | undefined) ?? '';
const SUPABASE_ANON = (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '';

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON);
}

/**
 * Lightweight Supabase REST client (no external SDK required).
 * Operates strictly as an optional hosted persistence layer when VITE_SUPABASE_* env vars exist.
 */
export async function syncProfileToCloud(profile: HawklineProfileV2): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/leaderboards`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON,
        Authorization: `Bearer ${SUPABASE_ANON}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates'
      },
      body: JSON.stringify({
        callsign: profile.callsign,
        level: profile.level,
        kills: profile.stats.kills,
        wins: profile.stats.wins,
        raid_clears: profile.stats.raidClears
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchLeaderboard(): Promise<{ ok: boolean; entries: LeaderboardEntry[] }> {
  if (!isSupabaseConfigured()) return { ok: false, entries: [] };
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/leaderboards?select=callsign,level,kills,wins&order=kills.desc&limit=15`,
      {
        headers: {
          apikey: SUPABASE_ANON,
          Authorization: `Bearer ${SUPABASE_ANON}`
        }
      }
    );
    if (!res.ok) return { ok: false, entries: [] };
    const data = (await res.json()) as LeaderboardEntry[];
    return { ok: true, entries: Array.isArray(data) ? data : [] };
  } catch {
    return { ok: false, entries: [] };
  }
}

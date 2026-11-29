/** Build-time key classification. Supabase performs authentication on each read. */
export function isPublicSupabaseKey(value: string): boolean {
  if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(value)) return true;
  const parts = value.split('.');
  if (parts.length !== 3 || parts.some(part => !part)) return false;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload?.role === 'anon';
  } catch {
    return false;
  }
}

// lib/bc/bin-credentials.ts
// ─────────────────────────────────────────────────────────────────────────────
// Server-side only: the Bin API login IT keeps on /it/bc-credentials
// (`business_central_settings` rows with code `bin_check` / `bin_list`, see
// lib/bc-credential-presets.ts). The Bin readers (lib/bc/bin-content-check.ts,
// lib/bc/bin-round.ts, lib/bc/bin-check-audit.ts) ask here first and fall back to
// the `BC_API_BIN_*` env vars when no usable active row exists.
//
// Never throws: no DATABASE_URL (the pure test scripts), a missing table or a DB
// error all mean "nothing stored" → env. Read at most every 30 s per process; the
// bc-credentials routes clear it on every change.
// ─────────────────────────────────────────────────────────────────────────────

import type { ResolvedBusinessCentralSettings } from '@/lib/performance/business-central-settings';

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: Promise<ResolvedBusinessCentralSettings | null> }>();
let lastErrorLog = 0;

export function clearBinCredentialCache(): void {
  cache.clear();
}

function usable(s: ResolvedBusinessCentralSettings | null): ResolvedBusinessCentralSettings | null {
  if (!s || !s.apiUrl?.trim()) return null;
  if (s.authType === 'bearer') return s.bearerToken?.trim() ? s : null;
  return s.username?.trim() && s.password ? s : null;
}

async function load(code: string): Promise<ResolvedBusinessCentralSettings | null> {
  if (!process.env.DATABASE_URL) return null;
  try {
    const { getActiveBusinessCentralSettings } = await import('@/lib/performance/business-central-settings');
    const row = await getActiveBusinessCentralSettings(code);
    return row?.source === 'db' ? usable(row) : null;
  } catch (err) {
    if (Date.now() - lastErrorLog > 10 * 60_000) {
      lastErrorLog = Date.now();
      console.error(`[bin-credentials] reading ${code} from business_central_settings failed — using env:`, err instanceof Error ? err.message : err);
    }
    return null;
  }
}

/** The active stored row for `code`, or null (→ caller uses env). */
export async function getStoredBinSettings(code: string): Promise<ResolvedBusinessCentralSettings | null> {
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = load(code);
  cache.set(code, { at: Date.now(), value });
  return value;
}

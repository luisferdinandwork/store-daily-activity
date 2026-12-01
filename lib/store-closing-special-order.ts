// lib/store-closing-special-order.ts
// ─────────────────────────────────────────────────────────────────────────────
// Special Order on a Store Closing — client-safe (no DB imports), shared by the
// employee page, the server utils, Ops task progress and Finance.
//
// At closing the store types the day's Special Order money (one Rupiah total)
// and photographs its receipts. Both are optional, like Indodana: blank / 0 =
// no special order today, no photo needed. Once the amount is above Rp 0 at
// least one receipt photo is a must (up to SPECIAL_ORDER_PHOTO_MAX). An On Hold
// submit is let through without it, as for Indodana.
//
// Not behind the `store_closing_update` switch — it is always part of the
// closing. Not added to Total Sales (closingSalesTotal) either: it is shown on
// its own line.
//
// Stored on store_closing_tasks: special_order_amount (decimal, NULL = blank)
// and special_order_photos (JSON array of URLs in a text column, like the other
// multi-photo task columns — the 60-day photo cleanup reads that format).
// ─────────────────────────────────────────────────────────────────────────────

export const SPECIAL_ORDER_LABEL = 'Special Order';
export const SPECIAL_ORDER_PHOTO_LABEL = 'Foto Struk Special Order';

/** How many receipt photos one closing can carry. */
export const SPECIAL_ORDER_PHOTO_MAX = 5;

/** A special order happened: the typed amount is above Rp 0. */
export function specialOrderPhotoRequired(amount: number | string | null | undefined): boolean {
  if (amount == null || amount === '') return false;
  const n = Number(amount);
  return Number.isFinite(n) && n > 0;
}

export const SPECIAL_ORDER_PHOTO_REQUIRED_MESSAGE =
  `${SPECIAL_ORDER_PHOTO_LABEL} wajib diupload karena ada Special Order. Kosongkan/isi 0 nominal bila tidak ada Special Order.`;

/** The photo column (JSON array in text, or a single URL from elsewhere) → URLs. Never throws. */
export function parseSpecialOrderPhotos(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
    } catch {
      return [];
    }
  }
  return [trimmed];
}

/**
 * Untrusted client list → what goes in the column: trimmed http(s) URLs, no
 * repeats, at most SPECIAL_ORDER_PHOTO_MAX. Empty list → null.
 */
export function specialOrderPhotosValue(raw: unknown): { ok: true; value: string | null; count: number } | { ok: false; error: string } {
  if (raw == null) return { ok: true, value: null, count: 0 };
  if (!Array.isArray(raw)) return { ok: false, error: 'Data foto Special Order tidak valid.' };
  const urls: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') return { ok: false, error: 'Data foto Special Order tidak valid.' };
    const url = item.trim();
    if (!url) continue;
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Data foto Special Order tidak valid.' };
    if (!urls.includes(url)) urls.push(url);
  }
  if (urls.length > SPECIAL_ORDER_PHOTO_MAX) {
    return { ok: false, error: `Maksimal ${SPECIAL_ORDER_PHOTO_MAX} ${SPECIAL_ORDER_PHOTO_LABEL}.` };
  }
  return { ok: true, value: urls.length ? JSON.stringify(urls) : null, count: urls.length };
}

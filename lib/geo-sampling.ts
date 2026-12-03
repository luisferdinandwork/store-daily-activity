// lib/geo-sampling.ts
// Pure rules for how long the browser keeps listening for a location fix —
// no DOM, no timers, so `npm run test:geo-sampling` can run them in Node.
// The glue that talks to navigator.geolocation is lib/client/location.ts.
//
// Why these rules (2026-12-03, "check-in location is slow + wrong on laptops"):
//   • A phone answers a low-accuracy (Wi-Fi/cell) request in well under a
//     second, while a cold high-accuracy GPS fix indoors can take 10–20 s. We
//     ask for both at once and judge every fix as it arrives.
//   • We stop the moment the answer is clear: a precise fix (≤ 20 m), or a
//     usable fix (≤ 50 m) that already puts the employee inside the store's
//     fence (the server accepts exactly that), or one that is clearly far away.
//   • A usable-but-not-decisive fix gets a short 2 s to improve; a poor one
//     (> 50 m) gets 8 s from the first fix for the GPS to lock — no longer the
//     old flat "5 s after the first fix, whatever it was".
//   • A fix from another page in the last 45 s is reused, so opening a task
//     right after checking in needs no new GPS run at all.

import {
  evaluateGeofence,
  MAX_ACCURACY_ALLOWANCE_M,
  MIN_GEOFENCE_RADIUS_M,
  parseAccuracy,
  type Geofence,
  type GeoPoint,
} from '@/lib/geo';

/** A fix this precise ends the search at once. */
export const GOOD_ACCURACY_M = 20;
/** At or under this the fix is fully absorbed by the geofence allowance (lib/geo.ts). */
export const USABLE_ACCURACY_M = MAX_ACCURACY_ALLOWANCE_M;
/** Worse than this is a network/IP guess (typical on laptops and desktops). */
export const COARSE_ACCURACY_M = 1_000;

/** After the first usable fix, wait this long for a better one. */
export const SHORT_SETTLE_MS = 2_000;
/** While every fix is still poor, give the GPS this long from the first fix. */
export const LONG_SETTLE_MS = 8_000;
/** No fix at all within this → give up with a timeout error. */
export const NO_FIX_TIMEOUT_MS = 20_000;
/** A fix (from any page) this young is reused instead of starting the GPS again. */
export const REUSE_FIX_MS = 45_000;
/** Positions the browser hands back from its own cache older than this are ignored. */
export const STALE_POSITION_MS = 60_000;
/** Beyond the fence's allowance by this much, a usable fix is clearly "not at the store". */
export const CLEARLY_OUTSIDE_M = 200;

export interface SampleState {
  /** Most precise fix so far. */
  best: GeoPoint | null;
  /** When the first fix of this run arrived (ms clock). */
  firstFixAt: number | null;
  /** When the first usable (≤ USABLE_ACCURACY_M) fix of this run arrived. */
  usableAt: number | null;
}

export const EMPTY_SAMPLE: SampleState = { best: null, firstFixAt: null, usableAt: null };

/** Reported accuracy in metres; a fix without one counts as imprecise. */
export function fixAccuracy(p: GeoPoint | null | undefined): number {
  return parseAccuracy(p?.accuracy) ?? Infinity;
}

export function isUsableFix(p: GeoPoint | null | undefined): boolean {
  return fixAccuracy(p) <= USABLE_ACCURACY_M;
}

export function isCoarseFix(p: GeoPoint | null | undefined): boolean {
  return p != null && fixAccuracy(p) > COARSE_ACCURACY_M;
}

/** Folds a new fix into the state: keeps the more precise one (ties → the newer). */
export function addFix(state: SampleState, fix: GeoPoint, now: number): SampleState {
  const best = fixAccuracy(fix) <= fixAccuracy(state.best) ? fix : state.best;
  return {
    best,
    firstFixAt: state.firstFixAt ?? now,
    usableAt: state.usableAt ?? (isUsableFix(fix) ? now : null),
  };
}

export type SettleDecision =
  /** Answer is clear — stop listening and use `best`. */
  | { kind: 'now' }
  /** Keep listening until this clock time unless a better fix ends it sooner. */
  | { kind: 'wait'; until: number }
  /** No fix yet — only the no-fix timeout can end it. */
  | { kind: 'no_fix' };

/**
 * When to stop listening. `fences` = the places the caller will judge the fix
 * against (the store's own fence on the attendance page); empty when the
 * caller doesn't know them — then only accuracy and time decide.
 */
export function settleDecision(state: SampleState, fences: readonly Geofence[] = []): SettleDecision {
  const { best, firstFixAt, usableAt } = state;
  if (!best || firstFixAt == null) return { kind: 'no_fix' };

  const acc = fixAccuracy(best);
  if (acc <= GOOD_ACCURACY_M) return { kind: 'now' };

  if (acc <= USABLE_ACCURACY_M && fences.length > 0) {
    const verdicts = fences.map((f) => evaluateGeofence(best, f));
    // Inside with a usable fix = exactly what the server accepts; a better
    // fix can't make it "more inside".
    if (verdicts.some((v) => v.inside)) return { kind: 'now' };
    // Far outside every fence even allowing for the noise — waiting won't help.
    const clearlyOut = verdicts.every(
      (v) => v.distanceM > Math.max(v.radiusM, MIN_GEOFENCE_RADIUS_M) + acc + CLEARLY_OUTSIDE_M,
    );
    if (clearlyOut) return { kind: 'now' };
  }

  const longUntil = firstFixAt + LONG_SETTLE_MS;
  if (usableAt != null) return { kind: 'wait', until: Math.min(longUntil, usableAt + SHORT_SETTLE_MS) };
  return { kind: 'wait', until: longUntil };
}

/** Is a cached fix still good enough to reuse without asking the GPS again? */
export function canReuseFix(fix: { point: GeoPoint; at: number } | null, now: number, maxAgeMs = REUSE_FIX_MS): boolean {
  return fix != null && now - fix.at <= maxAgeMs && isUsableFix(fix.point);
}

// ─── Device + wording ────────────────────────────────────────────────────────

/**
 * Best guess whether this is a laptop/desktop browser (no GPS chip): uses
 * User-Agent Client Hints where available, else the UA string. iPadOS
 * pretends to be a Mac but has touch points — counted as a phone/tablet.
 */
export function isDesktopUserAgent(ua: string | null | undefined, opts?: { mobileHint?: boolean | null; maxTouchPoints?: number }): boolean {
  if (typeof opts?.mobileHint === 'boolean') return !opts.mobileHint;
  const s = ua ?? '';
  if (!s) return false;
  if (/Android|iPhone|iPad|iPod|Mobile|Mobi|Tablet|Silk|Kindle/i.test(s)) return false;
  if (/Macintosh/i.test(s) && (opts?.maxTouchPoints ?? 0) > 1) return false;
  return /Windows|Macintosh|Linux|CrOS|X11/i.test(s);
}

export { locationTip, LAPTOP_LOCATION_TIP, WEAK_GPS_TIP as PHONE_LOCATION_TIP } from '@/lib/geo';

export function deniedMessage(desktop: boolean): string {
  return desktop
    ? 'Izin lokasi ditolak. Klik ikon gembok/pengaturan di kiri alamat situs → Lokasi → "Izinkan", lalu muat ulang halaman.'
    : 'Izin lokasi ditolak. Buka pengaturan browser → Izin situs → Lokasi, pilih "Izinkan", lalu coba lagi.';
}

export function unavailableMessage(desktop: boolean): string {
  return desktop
    ? 'Lokasi laptop tidak tersedia. Aktifkan Layanan lokasi di Windows (Pengaturan → Privasi & keamanan → Lokasi) dan nyalakan Wi-Fi, lalu coba lagi.'
    : 'GPS tidak aktif atau sinyal tidak ditemukan. Nyalakan Lokasi (GPS) di HP lalu coba lagi.';
}

export function timeoutMessage(desktop: boolean): string {
  return desktop
    ? 'Lokasi belum didapat (waktu habis). Nyalakan Wi-Fi dan Layanan lokasi Windows, lalu coba lagi — atau absen dari HP.'
    : 'Lokasi belum didapat (waktu habis). Pastikan GPS aktif, lalu coba lagi di dekat pintu atau jendela.';
}

export const UNSUPPORTED_MESSAGE = 'Browser ini tidak mendukung lokasi.';
export const INSECURE_MESSAGE = 'Lokasi hanya bisa dibaca lewat koneksi aman (https). Buka aplikasi dari alamat resminya.';

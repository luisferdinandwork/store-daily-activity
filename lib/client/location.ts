// lib/client/location.ts
// The one place the employee app talks to navigator.geolocation. Every page
// that needs a fix (attendance check-in, task access guards, Item Receiving)
// goes through useGeo() → here, so they share:
//   • ONE running sample at a time — two components asking at once share it;
//   • the last fix, reused for REUSE_FIX_MS across pages (attendance → task
//     opens instantly instead of starting the GPS again);
//   • a quick low-accuracy request (Wi-Fi/cell, < 1 s on phones) fired next to
//     the high-accuracy GPS watch, so the first answer comes fast and the GPS
//     only has to improve on it;
//   • the stop rules of lib/geo-sampling.ts (stop as soon as the answer is
//     clear instead of a flat wait).
// Browser-only; import from client components/hooks.

import type { Geofence, GeoPoint } from '@/lib/geo';
import {
  addFix,
  canReuseFix,
  deniedMessage,
  EMPTY_SAMPLE,
  INSECURE_MESSAGE,
  isDesktopUserAgent,
  NO_FIX_TIMEOUT_MS,
  settleDecision,
  STALE_POSITION_MS,
  timeoutMessage,
  unavailableMessage,
  UNSUPPORTED_MESSAGE,
  type SampleState,
} from '@/lib/geo-sampling';

export type LocationErrorCode = 'denied' | 'unavailable' | 'timeout' | 'unsupported' | 'insecure' | 'cancelled';

export type LocationResult =
  | { ok: true; point: GeoPoint }
  | { ok: false; code: LocationErrorCode; message: string };

/** Laptop/desktop browser (no GPS chip)? Safe to call during SSR (→ false). */
export function isDesktopDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  return isDesktopUserAgent(navigator.userAgent, {
    mobileHint: typeof uaData?.mobile === 'boolean' ? uaData.mobile : null,
    maxTouchPoints: navigator.maxTouchPoints,
  });
}

// ─── Shared state ─────────────────────────────────────────────────────────────

interface Subscriber {
  fences: readonly Geofence[];
  onFix?: (best: GeoPoint) => void;
}

interface Run {
  promise: Promise<LocationResult>;
  subscribers: Set<Subscriber>;
  /** Re-judge the stop rules (a subscriber joined or its fences changed). */
  evaluate: () => void;
  cancel: () => void;
  best: () => GeoPoint | null;
}

let current: Run | null = null;
let lastFix: { point: GeoPoint; at: number } | null = null;

/** The last settled fix of any page, with when it settled (Date.now()). */
export function lastLocationFix(): { point: GeoPoint; at: number } | null {
  return lastFix;
}

/** The last fix if it is young and precise enough to reuse without asking the GPS again. */
export function reusableLocationFix(maxAgeMs?: number): GeoPoint | null {
  return canReuseFix(lastFix, Date.now(), maxAgeMs) ? lastFix!.point : null;
}

function toFix(pos: GeolocationPosition): GeoPoint | null {
  // Browsers may hand back a cached position from a while ago (laptops after
  // sleep, a tab restored from the background) — that's not where we are now.
  const age = Date.now() - pos.timestamp;
  if (Number.isFinite(age) && age > STALE_POSITION_MS && age < 7 * 86_400_000) return null;
  const { latitude, longitude, accuracy } = pos.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { lat: latitude, lng: longitude, accuracy: Number.isFinite(accuracy) && accuracy > 0 ? accuracy : null };
}

function startRun(): Run {
  const desktop = isDesktopDevice();
  const subscribers = new Set<Subscriber>();
  const geo = navigator.geolocation;

  let state: SampleState = EMPTY_SAMPLE;
  let lastErrorCode: number | null = null;
  let done = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let resolve!: (r: LocationResult) => void;
  const promise = new Promise<LocationResult>((r) => { resolve = r; });

  const finish = (r: LocationResult) => {
    if (done) return;
    done = true;
    geo.clearWatch(watchId);
    clearTimeout(settleTimer);
    clearTimeout(noFixTimer);
    if (r.ok) lastFix = { point: r.point, at: Date.now() };
    if (current === run) current = null;
    resolve(r);
  };

  const evaluate = () => {
    if (done) return;
    const fences = [...subscribers].flatMap((s) => s.fences);
    const d = settleDecision(state, fences);
    if (d.kind === 'now') return finish({ ok: true, point: state.best! });
    if (d.kind === 'wait') {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => { if (state.best) finish({ ok: true, point: state.best }); }, Math.max(0, d.until - Date.now()));
    }
  };

  const onPosition = (pos: GeolocationPosition) => {
    if (done) return;
    const fix = toFix(pos);
    if (!fix) return;
    const before = state.best;
    state = addFix(state, fix, Date.now());
    if (state.best !== before) for (const s of subscribers) s.onFix?.(state.best!);
    evaluate();
  };

  const onError = (err: GeolocationPositionError) => {
    // Denied is final; "unavailable"/"timeout" can clear up while we keep watching.
    if (err.code === err.PERMISSION_DENIED) finish({ ok: false, code: 'denied', message: deniedMessage(desktop) });
    else lastErrorCode = err.code;
  };

  // High accuracy: the GPS on phones (ignored on laptops). A position the OS
  // computed in the last 5 s is as good as a new one and comes at once.
  const watchId = geo.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 5_000 });
  // Quick answer from Wi-Fi/cell (or the OS's fix of the last 30 s) — often
  // already enough to prove "inside the store" before the GPS has locked.
  geo.getCurrentPosition(onPosition, (err) => { if (err.code === err.PERMISSION_DENIED) onError(err); }, {
    enableHighAccuracy: false,
    maximumAge: 30_000,
    timeout: 6_000,
  });

  const noFixTimer = setTimeout(() => {
    if (state.best) return; // a fix arrived — the settle timer decides
    finish({
      ok: false,
      code: lastErrorCode === 2 /* POSITION_UNAVAILABLE */ ? 'unavailable' : 'timeout',
      message: lastErrorCode === 2 ? unavailableMessage(desktop) : timeoutMessage(desktop),
    });
  }, NO_FIX_TIMEOUT_MS);

  const run: Run = {
    promise,
    subscribers,
    evaluate,
    cancel: () => finish({ ok: false, code: 'cancelled', message: timeoutMessage(desktop) }),
    best: () => state.best,
  };
  return run;
}

export interface LocationRequest {
  promise: Promise<LocationResult>;
  /** Replace the fences this caller judges against (re-checks the stop rules). */
  setFences: (fences: readonly Geofence[]) => void;
  /** Stop listening; the GPS is released once nobody listens any more. */
  leave: () => void;
}

/**
 * Join the running sample, or start one. `fences` let the run stop as soon as
 * a usable fix is inside (or clearly outside) them; `onFix` sees every
 * improvement while it runs (for "accuracy now ±85 m" progress text).
 */
export function requestLocation(fences: readonly Geofence[] = [], onFix?: (best: GeoPoint) => void): LocationRequest {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { promise: Promise.resolve({ ok: false, code: 'unsupported', message: UNSUPPORTED_MESSAGE }), setFences: () => {}, leave: () => {} };
  }
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return { promise: Promise.resolve({ ok: false, code: 'insecure', message: INSECURE_MESSAGE }), setFences: () => {}, leave: () => {} };
  }

  const run = current ?? (current = startRun());
  const sub: Subscriber = { fences, onFix };
  run.subscribers.add(sub);
  const best = run.best();
  if (best) onFix?.(best);
  run.evaluate();

  return {
    promise: run.promise,
    setFences: (next) => { sub.fences = next; run.evaluate(); },
    leave: () => {
      if (!run.subscribers.delete(sub)) return;
      if (run.subscribers.size === 0) run.cancel();
      else run.evaluate();
    },
  };
}

// ─── Permission ──────────────────────────────────────────────────────────────

export type LocationPermission = 'granted' | 'denied' | 'prompt' | 'unknown';

/** Current permission without prompting ('unknown' where the Permissions API can't tell, e.g. older Safari). */
export async function locationPermission(): Promise<LocationPermission> {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unknown';
    const s = await navigator.permissions.query({ name: 'geolocation' });
    return s.state;
  } catch {
    return 'unknown';
  }
}

/** Calls `cb` whenever the geolocation permission changes (e.g. allowed in settings). Returns an unsubscribe. */
export function onLocationPermissionChange(cb: (state: LocationPermission) => void): () => void {
  let status: PermissionStatus | null = null;
  let stopped = false;
  const handler = () => { if (status) cb(status.state); };
  if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
    navigator.permissions.query({ name: 'geolocation' }).then((s) => {
      if (stopped) return;
      status = s;
      s.addEventListener('change', handler);
    }).catch(() => {});
  }
  return () => {
    stopped = true;
    status?.removeEventListener('change', handler);
  };
}

/**
 * Start finding the location early — only when the permission is ALREADY
 * granted, so it never pops a prompt. The dashboard and the attendance page
 * call it while their data loads; the check-in card then has a fix waiting.
 */
export function primeLocation(): void {
  if (current || reusableLocationFix()) return;
  void locationPermission().then((p) => {
    if (p !== 'granted' || current || reusableLocationFix()) return;
    const req = requestLocation();
    void req.promise.finally(() => req.leave());
  });
}

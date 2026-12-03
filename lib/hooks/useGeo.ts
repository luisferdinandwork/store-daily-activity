'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Geofence, GeoPoint } from '@/lib/geo';
import {
  isDesktopDevice,
  lastLocationFix,
  onLocationPermissionChange,
  requestLocation,
  reusableLocationFix,
  type LocationRequest,
} from '@/lib/client/location';

export type { GeoPoint };

// Browser geolocation for the employee app. The sampling itself (shared run,
// quick network fix + GPS watch, stop rules, cross-page reuse) lives in
// lib/client/location.ts + lib/geo-sampling.ts; this hook only turns it into
// React state.

const noopSubscribe = () => () => {};

/** Back on the tab with a fix older than this → look again quietly in the background. */
const RECHECK_ON_RETURN_MS = 120_000;

export interface UseGeoOptions {
  /**
   * The fence the page will judge the fix against (attendance: the store's).
   * Lets sampling stop the moment a usable fix is inside it — usually within
   * a second or two — instead of waiting for the settle window.
   */
  fence?: Geofence | null;
}

/**
 * Samples a fix on mount while `enabled` (default true); when disabled it
 * reports ready with no fix and never prompts for permission.
 *
 * - `geo` / `geoReady` / `geoError`: the settled result (what pages judge and send).
 * - `liveGeo`: the best fix so far while still searching (progress text only).
 * - `desktop`: laptop/desktop browser — no GPS chip, use laptop wording.
 * - `refresh()`: a fresh fix (ignores the cache); concurrent calls share one run.
 * - `recentOrRefresh(ms)`: reuses the last fix if younger than `ms`, so a
 *   check-in right after the preview sends the fix the employee saw.
 *
 * A fix settled on another page in the last 45 s is reused at once; coming
 * back to the tab or allowing location in the settings re-checks by itself.
 */
export function useGeo(enabled = true, options?: UseGeoOptions) {
  const fence = options?.fence ?? null;
  const fenceLat = fence?.lat;
  const fenceLng = fence?.lng;
  const fenceRadius = fence?.radiusM;

  const [geo, setGeo] = useState<GeoPoint | null>(null);
  const [liveGeo, setLiveGeo] = useState<GeoPoint | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoReady, setGeoReady] = useState(false);
  const desktop = useSyncExternalStore(noopSubscribe, isDesktopDevice, () => false);

  const request = useRef<LocationRequest | null>(null);
  const inflight = useRef<Promise<GeoPoint | null> | null>(null);
  const fencesRef = useRef<Geofence[]>([]);
  /** Whether the hook currently shows a fix (read by the visibility handler). */
  const hasFix = useRef(false);

  const stop = useCallback(() => {
    request.current?.leave();
    request.current = null;
    inflight.current = null;
  }, []);

  /**
   * `force` ignores the reusable fix. `background` keeps the current fix on
   * screen (geoReady stays true) and only replaces it when the new one settles;
   * a failed background look keeps the old fix.
   */
  const sample = useCallback((force: boolean, background = false): Promise<GeoPoint | null> => {
    if (!enabled) {
      stop();
      hasFix.current = false;
      setGeo(null);
      setLiveGeo(null);
      setGeoError(null);
      setGeoReady(true);
      return Promise.resolve(null);
    }
    if (inflight.current) return inflight.current;

    if (!force) {
      const reuse = reusableLocationFix();
      if (reuse) {
        hasFix.current = true;
        setGeo(reuse);
        setLiveGeo(reuse);
        setGeoError(null);
        setGeoReady(true);
        return Promise.resolve(reuse);
      }
    }

    if (!background) {
      setGeoReady(false);
      setGeoError(null);
      setLiveGeo(null);
    }

    const req = requestLocation(fencesRef.current, (best) => {
      if (request.current === req && !background) setLiveGeo(best);
    });
    request.current = req;
    const p: Promise<GeoPoint | null> = req.promise.then((r) => {
      if (request.current !== req) return null; // stopped (unmount / disabled / superseded)
      request.current = null;
      inflight.current = null;
      if (r.ok) {
        hasFix.current = true;
        setGeo(r.point);
        setLiveGeo(r.point);
        setGeoError(null);
      } else if (!background) {
        hasFix.current = false;
        setGeo(null);
        setGeoError(r.message);
      }
      setGeoReady(true);
      return r.ok ? r.point : null;
    });
    inflight.current = p;
    return p;
  }, [enabled, stop]);

  const refresh = useCallback(() => sample(true), [sample]);

  const recentOrRefresh = useCallback((maxAgeMs: number): Promise<GeoPoint | null> => {
    const l = lastLocationFix();
    return l && Date.now() - l.at <= maxAgeMs ? Promise.resolve(l.point) : sample(true);
  }, [sample]);

  // Keep the running sample informed of the fence (it may arrive after the
  // GPS already started, e.g. while the attendance API was still loading).
  useEffect(() => {
    fencesRef.current = fenceLat != null && fenceLng != null && fenceRadius != null
      ? [{ lat: fenceLat, lng: fenceLng, radiusM: fenceRadius }]
      : [];
    request.current?.setFences(fencesRef.current);
  }, [fenceLat, fenceLng, fenceRadius]);

  useEffect(() => {
    const timer = setTimeout(() => { void sample(false); }, 0);
    return () => clearTimeout(timer);
  }, [sample]);

  // Back on the tab (the phone was locked, the employee walked to the store):
  // with no fix, look again; with an old one, look again in the background so
  // a form in use is never locked by it (a gallery picker on a phone also
  // "leaves" the tab). Permission granted in the browser's settings → look
  // again straight away.
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (!hasFix.current) { void sample(false); return; }
      const l = lastLocationFix();
      if (!l || Date.now() - l.at > RECHECK_ON_RETURN_MS) void sample(true, true);
    };
    document.addEventListener('visibilitychange', onVisible);
    const unwatch = onLocationPermissionChange((state) => { if (state === 'granted') void sample(true); });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      unwatch();
    };
  }, [enabled, sample]);

  // Release the GPS if the page unmounts mid-sample.
  useEffect(() => stop, [stop]);

  return { geo, liveGeo, geoError, geoReady, desktop, refresh, recentOrRefresh };
}

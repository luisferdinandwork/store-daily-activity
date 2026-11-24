// lib/store-storage-locations.ts
// Client-safe rules for a store's storage locations (store_storage_locations):
// extra geotags used ONLY by Item Receiving, see lib/db/schema/core.ts. IT sets
// them in Store Management; the API and the edit sheet share these limits.

import { DEFAULT_GEOFENCE_RADIUS_M, haversineMetres } from '@/lib/geo';

export const STORAGE_LOCATIONS_MAX = 10;
export const STORAGE_NAME_MAX = 60;
export const STORAGE_RADIUS_MIN_M = 1;
export const STORAGE_RADIUS_MAX_M = 100_000;

/** What the stores API sends and the edit sheet shows. Coordinates as the DB returns them. */
export interface StorageLocationView {
  id: number;
  name: string;
  latitude: string;
  longitude: string;
  geofenceRadiusM: string;
}

/** One validated row to save; `id` = an existing row of the same store, absent = new. */
export interface StorageLocationInput {
  id?: number;
  name: string;
  latitude: string;
  longitude: string;
  geofenceRadiusM: string;
}

function toFixedNumber(raw: unknown, min: number, max: number, digits: number): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n.toFixed(digits);
}

/**
 * Validates the full list IT sends (it replaces what the store had). English
 * errors — Store Management is an English page.
 */
export function parseStorageLocations(
  raw: unknown,
): { ok: true; value: StorageLocationInput[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: 'Storage locations must be a list.' };
  if (raw.length > STORAGE_LOCATIONS_MAX) {
    return { ok: false, error: `A store can have at most ${STORAGE_LOCATIONS_MAX} storage locations.` };
  }

  const out: StorageLocationInput[] = [];
  const seenIds = new Set<number>();
  const seenNames = new Set<string>();

  for (const [i, item] of raw.entries()) {
    const label = `Storage location ${i + 1}`;
    if (!item || typeof item !== 'object') return { ok: false, error: `${label} is invalid.` };
    const r = item as Record<string, unknown>;

    const name = typeof r.name === 'string' ? r.name.trim().replace(/\s+/g, ' ') : '';
    if (!name) return { ok: false, error: `${label}: name is required.` };
    if (name.length > STORAGE_NAME_MAX) {
      return { ok: false, error: `${label}: name is longer than ${STORAGE_NAME_MAX} characters.` };
    }
    const key = name.toLowerCase();
    if (seenNames.has(key)) return { ok: false, error: `Two storage locations are both named "${name}".` };
    seenNames.add(key);

    const latitude = toFixedNumber(r.latitude, -90, 90, 7);
    if (!latitude) return { ok: false, error: `${name}: latitude must be between -90 and 90.` };
    const longitude = toFixedNumber(r.longitude, -180, 180, 7);
    if (!longitude) return { ok: false, error: `${name}: longitude must be between -180 and 180.` };

    const radiusBlank = r.geofenceRadiusM === null || r.geofenceRadiusM === undefined || r.geofenceRadiusM === '';
    const geofenceRadiusM = radiusBlank
      ? DEFAULT_GEOFENCE_RADIUS_M.toFixed(2)
      : toFixedNumber(r.geofenceRadiusM, STORAGE_RADIUS_MIN_M, STORAGE_RADIUS_MAX_M, 2);
    if (!geofenceRadiusM) return { ok: false, error: `${name}: radius must be a positive number of metres.` };

    let id: number | undefined;
    if (r.id !== undefined && r.id !== null) {
      const n = Number(r.id);
      if (!Number.isSafeInteger(n) || n <= 0) return { ok: false, error: `${name}: invalid id.` };
      if (seenIds.has(n)) return { ok: false, error: `${name}: listed twice.` };
      seenIds.add(n);
      id = n;
    }

    out.push({ id, name, latitude, longitude, geofenceRadiusM });
  }
  return { ok: true, value: out };
}

/** Rounded metres from the store's own point, or null when either side has no valid coordinates. */
export function distanceFromStoreM(
  store: { latitude: string | null | undefined; longitude: string | null | undefined },
  point: { latitude: string; longitude: string },
): number | null {
  const a = { lat: Number(store.latitude), lng: Number(store.longitude) };
  const b = { lat: Number(point.latitude), lng: Number(point.longitude) };
  if (!store.latitude || !store.longitude || !point.latitude || !point.longitude) return null;
  if (![a.lat, a.lng, b.lat, b.lng].every(Number.isFinite)) return null;
  return Math.round(haversineMetres(a, b));
}

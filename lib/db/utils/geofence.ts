// lib/db/utils/geofence.ts
// The one server-side store geofence check. Attendance check-in, the task
// access probe and every task submit call into here, so they all apply the
// same GPS-noise allowances (see evaluateGeofence in lib/geo.ts). Item
// Receiving alone also accepts the store's storage locations (bottom).

import { asc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { storeStorageLocations, stores } from '@/lib/db/schema';
import {
  DEFAULT_GEOFENCE_RADIUS_M,
  evaluateGeofence,
  evaluateGeofences,
  geofenceErrorMessage,
  multiGeofenceErrorMessage,
  type GeoPoint,
  type Geofence,
  type GeofenceVerdict,
  type MultiGeofenceVerdict,
  type NamedGeofence,
} from '@/lib/geo';

/** undefined = no such store; null = store has no coordinates (radius check skipped). */
async function loadStoreGeofence(storeId: number): Promise<Geofence | null | undefined> {
  const [store] = await db
    .select({ lat: stores.latitude, lng: stores.longitude, radius: stores.geofenceRadiusM })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);

  if (!store) return undefined;
  if (!store.lat || !store.lng) return null;
  return {
    lat:     parseFloat(store.lat),
    lng:     parseFloat(store.lng),
    radiusM: store.radius ? parseFloat(store.radius) : DEFAULT_GEOFENCE_RADIUS_M,
  };
}

/** The store's fence for client-side previews; null when it has no coordinates. */
export async function getStoreGeofence(storeId: number): Promise<Geofence | null> {
  return (await loadStoreGeofence(storeId)) ?? null;
}

/** Verdict for a fix, or null when the store has no coordinates (nothing to check). */
export async function checkStoreGeofence(storeId: number, geo: GeoPoint): Promise<GeofenceVerdict | null> {
  const fence = await loadStoreGeofence(storeId);
  return fence ? evaluateGeofence(geo, fence) : null;
}

/**
 * Null when the fix is acceptable, otherwise an Indonesian error for the
 * employee. `desktop` (from the request's User-Agent) only changes the tips.
 */
export async function assertInGeofence(storeId: number, geo: GeoPoint, opts?: { desktop?: boolean }): Promise<string | null> {
  const fence = await loadStoreGeofence(storeId);
  if (fence === undefined) return 'Toko tidak ditemukan.';
  if (fence === null)      return null;

  const verdict = evaluateGeofence(geo, fence);
  return verdict.inside ? null : geofenceErrorMessage(verdict, opts);
}

// ─── Item Receiving: the store OR one of its storage locations ───────────────
// Only Item Receiving (Terima Fisik, confirmItemDropping + its access probe)
// calls these. A store with no coordinates of its own stays unchecked, exactly
// like every other task — the storage tags only ADD places, never take the
// store's own fence away.

/** undefined = no such store; null = store has no coordinates (check skipped). */
async function loadReceivingFences(storeId: number): Promise<NamedGeofence[] | null | undefined> {
  const fence = await loadStoreGeofence(storeId);
  if (fence === undefined) return undefined;
  if (fence === null) return null;
  const storage = await db
    .select({
      name:   storeStorageLocations.name,
      lat:    storeStorageLocations.latitude,
      lng:    storeStorageLocations.longitude,
      radius: storeStorageLocations.geofenceRadiusM,
    })
    .from(storeStorageLocations)
    .where(eq(storeStorageLocations.storeId, storeId))
    .orderBy(asc(storeStorageLocations.id));
  return [
    { ...fence, kind: 'store', name: 'toko' },
    ...storage.map((s): NamedGeofence => ({
      kind:    'storage',
      name:    s.name,
      lat:     parseFloat(s.lat),
      lng:     parseFloat(s.lng),
      radiusM: s.radius ? parseFloat(s.radius) : DEFAULT_GEOFENCE_RADIUS_M,
    })),
  ];
}

/** Verdict over the store + its storage locations, or null when the store has no coordinates. */
export async function checkReceivingGeofence(storeId: number, geo: GeoPoint): Promise<MultiGeofenceVerdict | null> {
  const fences = await loadReceivingFences(storeId);
  return fences ? evaluateGeofences(geo, fences) : null;
}

/** Item Receiving's gate: null when inside the store or any storage location, else an Indonesian error. */
export async function assertInReceivingGeofence(storeId: number, geo: GeoPoint): Promise<string | null> {
  const fences = await loadReceivingFences(storeId);
  if (fences === undefined) return 'Toko tidak ditemukan.';
  if (fences === null)      return null;

  const verdict = evaluateGeofences(geo, fences);
  return !verdict || verdict.inside ? null : multiGeofenceErrorMessage(verdict);
}

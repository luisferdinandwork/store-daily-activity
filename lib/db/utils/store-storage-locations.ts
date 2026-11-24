// lib/db/utils/store-storage-locations.ts
// Read + replace a store's storage locations (store_storage_locations). These
// geotags count ONLY for Item Receiving — see assertInReceivingGeofence in
// lib/db/utils/geofence.ts. Writing is IT-only; the route checks that.

import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { storeStorageLocations } from '@/lib/db/schema';
import type { StorageLocationInput, StorageLocationView } from '@/lib/store-storage-locations';

function toView(row: typeof storeStorageLocations.$inferSelect): StorageLocationView {
  return {
    id: row.id,
    name: row.name,
    latitude: row.latitude,
    longitude: row.longitude,
    geofenceRadiusM: row.geofenceRadiusM,
  };
}

/** storeId → its storage locations, in the order IT added them. Stores without any are absent. */
export async function getStorageLocationsByStore(storeIds: number[]): Promise<Map<number, StorageLocationView[]>> {
  const out = new Map<number, StorageLocationView[]>();
  if (storeIds.length === 0) return out;
  const rows = await db
    .select()
    .from(storeStorageLocations)
    .where(inArray(storeStorageLocations.storeId, storeIds))
    .orderBy(asc(storeStorageLocations.storeId), asc(storeStorageLocations.id));
  for (const row of rows) {
    const list = out.get(row.storeId) ?? [];
    list.push(toView(row));
    out.set(row.storeId, list);
  }
  return out;
}

export async function getStorageLocations(storeId: number): Promise<StorageLocationView[]> {
  return (await getStorageLocationsByStore([storeId])).get(storeId) ?? [];
}

/**
 * Makes the store's list exactly `list` (already validated by
 * parseStorageLocations): rows not in it are deleted, rows with an id are
 * updated, rows without one are added. One transaction, so a half-saved list
 * never reaches the Receiving check. An id that isn't this store's is refused.
 */
export async function replaceStorageLocations(
  storeId: number,
  list: StorageLocationInput[],
  actorId: string,
): Promise<{ success: true; data: StorageLocationView[] } | { success: false; error: string }> {
  const existing = await db
    .select({ id: storeStorageLocations.id })
    .from(storeStorageLocations)
    .where(eq(storeStorageLocations.storeId, storeId));
  const own = new Set(existing.map((r) => r.id));
  const stranger = list.find((l) => l.id !== undefined && !own.has(l.id));
  if (stranger) {
    return { success: false, error: `Storage location "${stranger.name}" no longer exists — reload and try again.` };
  }

  const keep = new Set(list.flatMap((l) => (l.id !== undefined ? [l.id] : [])));
  const drop = existing.map((r) => r.id).filter((id) => !keep.has(id));
  const now = new Date();

  await db.transaction(async (tx) => {
    if (drop.length > 0) {
      await tx.delete(storeStorageLocations)
        .where(and(inArray(storeStorageLocations.id, drop), eq(storeStorageLocations.storeId, storeId)));
    }
    for (const l of list) {
      const values = {
        name: l.name,
        latitude: l.latitude,
        longitude: l.longitude,
        geofenceRadiusM: l.geofenceRadiusM,
        updatedBy: actorId,
        updatedAt: now,
      };
      if (l.id !== undefined) {
        await tx.update(storeStorageLocations).set(values).where(and(eq(storeStorageLocations.id, l.id), eq(storeStorageLocations.storeId, storeId)));
      } else {
        await tx.insert(storeStorageLocations).values({ ...values, storeId, createdAt: now });
      }
    }
  });

  return { success: true, data: await getStorageLocations(storeId) };
}

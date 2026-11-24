// scripts/test-receiving-geofence.ts
// Pure-logic checks for the store storage locations (Item Receiving only) — no DB.
//   npm run test:receiving-geofence
//
// Covers: evaluateGeofences (inside the store, inside a storage point, outside
// all → the nearest point is reported), the Receiving error wording, and
// parseStorageLocations (what IT may save) + distanceFromStoreM.

import assert from 'node:assert/strict';

import {
  DEFAULT_GEOFENCE_RADIUS_M,
  evaluateGeofences,
  multiGeofenceErrorMessage,
  type NamedGeofence,
} from '../lib/geo';
import {
  STORAGE_LOCATIONS_MAX,
  distanceFromStoreM,
  parseStorageLocations,
} from '../lib/store-storage-locations';

let checks = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
};

// Around FF001 Daan Mogot. 0.001° latitude ≈ 111 m.
const STORE: NamedGeofence = { kind: 'store', name: 'toko', lat: -6.1630687, lng: 106.7739266, radiusM: 100 };
const GUDANG: NamedGeofence = { kind: 'storage', name: 'Gudang lantai 3', lat: -6.1630687 + 0.006, lng: 106.7739266, radiusM: 80 };
const BELAKANG: NamedGeofence = { kind: 'storage', name: 'Storage belakang', lat: -6.1630687 - 0.009, lng: 106.7739266, radiusM: 100 };
const at = (dLat: number, accuracy?: number) => ({ lat: STORE.lat + dLat, lng: STORE.lng, accuracy });

console.log('Several fences');

ok('no fences → null (nothing to check)', () => {
  assert.equal(evaluateGeofences(at(0), []), null);
});

ok('in the store → inside, the store is the place', () => {
  const v = evaluateGeofences(at(0.0002), [STORE, GUDANG])!;
  assert.equal(v.inside, true);
  assert.equal(v.fence.kind, 'store');
  assert.equal(v.storageCount, 1);
});

ok('at the storage point, ~670 m from the store → inside, place = the storage', () => {
  const v = evaluateGeofences(at(0.006), [STORE, GUDANG, BELAKANG])!;
  assert.equal(v.inside, true);
  assert.equal(v.fence.name, 'Gudang lantai 3');
  assert.equal(v.store!.inside, false, 'the store alone would have refused it');
  assert.ok(v.store!.distanceM > 600);
});

ok('the same spot with the store fence only → outside (storage tags are what let it through)', () => {
  const v = evaluateGeofences(at(0.006), [STORE])!;
  assert.equal(v.inside, false);
  assert.equal(v.storageCount, 0);
});

ok('outside everything → the point it is closest to passing is reported', () => {
  const v = evaluateGeofences(at(0.0045), [STORE, GUDANG, BELAKANG])!; // ~500 m from store, ~170 m from Gudang
  assert.equal(v.inside, false);
  assert.equal(v.fence.name, 'Gudang lantai 3');
  const msg = multiGeofenceErrorMessage(v);
  assert.match(msg, /dari toko \(batas: 100m\)/);
  assert.match(msg, /dari Gudang lantai 3 \(batas: 80m\)/);
  assert.match(msg, /lokasi storage/);
});

ok('GPS accuracy allowance applies per fence, like the single check', () => {
  // 130 m from Gudang's centre: outside its 80 m without accuracy, inside with ±50 m.
  const dLat = 0.006 - 130 / 111_195;
  assert.equal(evaluateGeofences(at(dLat), [STORE, GUDANG])!.inside, false);
  assert.equal(evaluateGeofences(at(dLat, 50), [STORE, GUDANG])!.inside, true);
});

ok('no storage points → the message is the usual store one', () => {
  const v = evaluateGeofences(at(0.006), [STORE])!;
  assert.match(multiGeofenceErrorMessage(v), /dari toko \(batas: 100m\)\. Pastikan kamu berada di dalam toko/);
});

console.log('\nWhat IT may save');

ok('valid list: trimmed, fixed to 7 / 2 decimals, empty radius = default', () => {
  const r = parseStorageLocations([
    { name: '  Gudang   lantai 3 ', latitude: '-6.157', longitude: 106.7739266, geofenceRadiusM: '' },
    { id: 4, name: 'Storage belakang', latitude: -6.17, longitude: '106.77', geofenceRadiusM: 150 },
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.value[0], {
    id: undefined, name: 'Gudang lantai 3', latitude: '-6.1570000', longitude: '106.7739266',
    geofenceRadiusM: DEFAULT_GEOFENCE_RADIUS_M.toFixed(2),
  });
  assert.equal(r.value[1].id, 4);
  assert.equal(r.value[1].geofenceRadiusM, '150.00');
});

ok('empty list is fine (removes every storage point)', () => {
  const r = parseStorageLocations([]);
  assert.ok(r.ok);
  assert.equal(r.value.length, 0);
});

ok('refused: not a list, no name, bad coordinates, bad radius, duplicate name / id, too many', () => {
  const bad = (raw: unknown, re: RegExp) => {
    const r = parseStorageLocations(raw);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, re);
  };
  const row = { name: 'A', latitude: -6.1, longitude: 106.7 };
  bad('nope', /must be a list/);
  bad([{ ...row, name: '  ' }], /name is required/);
  bad([{ ...row, name: 'x'.repeat(61) }], /longer than 60/);
  bad([{ ...row, latitude: 91 }], /latitude/);
  bad([{ ...row, longitude: '' }], /longitude/);
  bad([{ ...row, geofenceRadiusM: 0 }], /radius/);
  bad([{ ...row, geofenceRadiusM: 'abc' }], /radius/);
  bad([row, { ...row, name: 'a' }], /both named/);
  bad([{ ...row, id: 3 }, { ...row, name: 'B', id: 3 }], /listed twice/);
  bad([{ ...row, id: -1 }], /invalid id/);
  bad(Array.from({ length: STORAGE_LOCATIONS_MAX + 1 }, (_, i) => ({ ...row, name: `S${i}` })), /at most/);
});

ok('distance from the store: rounded metres, null when either side lacks coordinates', () => {
  const d = distanceFromStoreM({ latitude: String(STORE.lat), longitude: String(STORE.lng) }, { latitude: String(GUDANG.lat), longitude: String(GUDANG.lng) });
  assert.ok(d !== null && d > 660 && d < 675, `got ${d}`);
  assert.equal(distanceFromStoreM({ latitude: null, longitude: null }, { latitude: '-6.1', longitude: '106.7' }), null);
  assert.equal(distanceFromStoreM({ latitude: '-6.1', longitude: '106.7' }, { latitude: '', longitude: '106.7' }), null);
});

console.log(`\n${checks} checks passed.`);

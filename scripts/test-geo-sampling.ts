// scripts/test-geo-sampling.ts
// Checks for the location sampler used by check-in and the task guards:
//   • the pure stop rules (lib/geo-sampling.ts),
//   • the browser glue (lib/client/location.ts) against a fake
//     navigator.geolocation with mocked timers — no browser, no GPS.
//   npm run test:geo-sampling

import assert from 'node:assert/strict';
import { mock } from 'node:test';

import {
  addFix,
  canReuseFix,
  EMPTY_SAMPLE,
  isCoarseFix,
  isDesktopUserAgent,
  LONG_SETTLE_MS,
  NO_FIX_TIMEOUT_MS,
  settleDecision,
  SHORT_SETTLE_MS,
  type SampleState,
} from '../lib/geo-sampling';
import { evaluateGeofence, geofenceErrorMessage, type Geofence, type GeoPoint } from '../lib/geo';

let checks = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
};

// A store in Jakarta with a 50 m fence (what staging stores have).
const STORE: Geofence = { lat: -6.1630687, lng: 106.7739266, radiusM: 50 };
/** A point `northM` metres north of the store. */
const at = (northM: number, accuracy: number | null): GeoPoint => ({
  lat: STORE.lat + northM / 111_320,
  lng: STORE.lng,
  accuracy,
});
const state = (...fixes: [GeoPoint, number][]): SampleState =>
  fixes.reduce((s, [f, t]) => addFix(s, f, t), EMPTY_SAMPLE);

async function main() {
  console.log('Stop rules');

  await ok('no fix → keep waiting for the no-fix timeout', () => {
    assert.deepEqual(settleDecision(EMPTY_SAMPLE, [STORE]), { kind: 'no_fix' });
  });

  await ok('a precise fix (≤ 20 m) ends it at once, fence or not', () => {
    assert.equal(settleDecision(state([at(500, 12), 1000])).kind, 'now');
    assert.equal(settleDecision(state([at(5, 18), 1000]), [STORE]).kind, 'now');
  });

  await ok('usable fix (≤ 50 m) inside the fence ends it at once', () => {
    assert.equal(settleDecision(state([at(30, 45), 1000]), [STORE]).kind, 'now');
  });

  await ok('usable fix far outside (> allowance + 200 m) ends it at once', () => {
    assert.equal(settleDecision(state([at(900, 40), 1000]), [STORE]).kind, 'now');
  });

  await ok('usable fix just outside waits 2 s for a better one', () => {
    const d = settleDecision(state([at(130, 40), 1000]), [STORE]);
    assert.deepEqual(d, { kind: 'wait', until: 1000 + SHORT_SETTLE_MS });
  });

  await ok('usable fix without a fence waits 2 s', () => {
    assert.deepEqual(settleDecision(state([at(0, 35), 1000])), { kind: 'wait', until: 1000 + SHORT_SETTLE_MS });
  });

  await ok('poor fix inside the fence is NOT enough — the GPS gets 8 s', () => {
    assert.deepEqual(settleDecision(state([at(0, 400), 1000]), [STORE]), { kind: 'wait', until: 1000 + LONG_SETTLE_MS });
  });

  await ok('poor first fix, usable one later: the earlier of the two deadlines', () => {
    const s = state([at(0, 800), 1000], [at(150, 45), 7500]);
    assert.deepEqual(settleDecision(s, [STORE]), { kind: 'wait', until: 1000 + LONG_SETTLE_MS });
    const s2 = state([at(0, 800), 1000], [at(150, 45), 3000]);
    assert.deepEqual(settleDecision(s2, [STORE]), { kind: 'wait', until: 3000 + SHORT_SETTLE_MS });
  });

  await ok('a fix without accuracy counts as imprecise', () => {
    assert.deepEqual(settleDecision(state([at(0, null), 1000]), [STORE]), { kind: 'wait', until: 1000 + LONG_SETTLE_MS });
  });

  await ok('best fix is kept; a worse later fix does not replace it', () => {
    const s = state([at(0, 30), 1000], [at(300, 900), 2000]);
    assert.equal(s.best?.accuracy, 30);
    assert.equal(s.usableAt, 1000);
  });

  await ok('any one of several fences is enough', () => {
    const storage: Geofence = { lat: STORE.lat + 2_000 / 111_320, lng: STORE.lng, radiusM: 100 };
    assert.equal(settleDecision(state([at(2_010, 40), 1000]), [STORE, storage]).kind, 'now');
  });

  await ok('stop rule "inside" agrees with the server verdict', () => {
    for (const [north, acc] of [[60, 40], [95, 45], [101, 50], [20, 49]] as const) {
      const d = settleDecision(state([at(north, acc), 0]), [STORE]);
      assert.equal(d.kind === 'now', evaluateGeofence(at(north, acc), STORE).inside, `${north} m ±${acc}`);
    }
  });

  await ok('reuse: only young AND usable fixes', () => {
    assert.equal(canReuseFix({ point: at(0, 30), at: 0 }, 40_000), true);
    assert.equal(canReuseFix({ point: at(0, 30), at: 0 }, 50_000), false);
    assert.equal(canReuseFix({ point: at(0, 300), at: 0 }, 1_000), false);
    assert.equal(canReuseFix(null, 0), false);
  });

  await ok('coarse = worse than 1 km (network/IP guess)', () => {
    assert.equal(isCoarseFix(at(0, 1_500)), true);
    assert.equal(isCoarseFix(at(0, 150)), false);
    assert.equal(isCoarseFix(null), false);
  });

  console.log('Device + wording');

  await ok('desktop detection from the User-Agent', () => {
    const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
    const android = 'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
    assert.equal(isDesktopUserAgent(win), true);
    assert.equal(isDesktopUserAgent(android), false);
    assert.equal(isDesktopUserAgent(iphone), false);
    assert.equal(isDesktopUserAgent(mac), true);
    assert.equal(isDesktopUserAgent(mac, { maxTouchPoints: 5 }), false, 'iPadOS');
    assert.equal(isDesktopUserAgent(win, { mobileHint: true }), false, 'client hint wins');
    assert.equal(isDesktopUserAgent(''), false);
  });

  await ok('server message: laptop wording only for laptops', () => {
    const v = evaluateGeofence(at(400, 300), STORE);
    assert.match(geofenceErrorMessage(v, { desktop: true }), /Laptop tidak punya GPS/);
    assert.match(geofenceErrorMessage(v), /Sinyal GPS lemah/);
    assert.doesNotMatch(geofenceErrorMessage(evaluateGeofence(at(400, 20), STORE), { desktop: true }), /GPS/);
  });

  console.log('Browser glue (fake geolocation, mocked clock)');
  await glueChecks();

  console.log(`\n${checks} checks passed.`);
}

// ─── Fake navigator.geolocation ──────────────────────────────────────────────

type Success = (p: GeolocationPosition) => void;
type Failure = (e: GeolocationPositionError) => void;

class FakeGeo {
  watchers = new Map<number, { ok: Success; err: Failure; high: boolean }>();
  oneShots: { ok: Success; err: Failure; high: boolean }[] = [];
  cleared: number[] = [];
  private nextId = 1;

  watchPosition(ok: Success, err: Failure, opts?: PositionOptions) {
    const id = this.nextId++;
    this.watchers.set(id, { ok, err, high: !!opts?.enableHighAccuracy });
    return id;
  }
  clearWatch(id: number) { this.watchers.delete(id); this.cleared.push(id); }
  getCurrentPosition(ok: Success, err: Failure, opts?: PositionOptions) {
    this.oneShots.push({ ok, err, high: !!opts?.enableHighAccuracy });
  }

  pos(p: GeoPoint, ageMs = 0): GeolocationPosition {
    return {
      timestamp: Date.now() - ageMs,
      coords: { latitude: p.lat, longitude: p.lng, accuracy: p.accuracy ?? NaN } as GeolocationCoordinates,
      toJSON() { return {}; },
    } as GeolocationPosition;
  }
  /** The GPS watch reports a fix. */
  gps(p: GeoPoint, ageMs = 0) { for (const w of this.watchers.values()) w.ok(this.pos(p, ageMs)); }
  /** The quick low-accuracy request answers. */
  quick(p: GeoPoint) { const q = this.oneShots.find((o) => !o.high); q?.ok(this.pos(p)); }
  fail(code: 1 | 2 | 3) {
    const e = { code, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: '' } as GeolocationPositionError;
    for (const w of this.watchers.values()) w.err(e);
  }
}

async function glueChecks() {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  const settled = async <T>(p: Promise<T>) => { let v: T | undefined; let done = false; void p.then((x) => { v = x; done = true; }); for (let i = 0; i < 5; i++) await Promise.resolve(); return { done, v }; };

  const install = (ua: string) => {
    const fake = new FakeGeo();
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: ua, maxTouchPoints: 0, geolocation: fake },
      configurable: true,
      writable: true,
    });
    return fake;
  };
  const PHONE = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
  const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

  const loc = await import('../lib/client/location');

  await ok('quick network fix inside the fence → done before the GPS locks', async () => {
    const g = install(PHONE);
    const req = loc.requestLocation([STORE]);
    assert.equal(g.watchers.size, 1, 'GPS watch started');
    assert.equal(g.oneShots.length, 1, 'quick request fired');
    mock.timers.tick(700);
    g.quick(at(25, 35));
    const r = await settled(req.promise);
    assert.ok(r.done && r.v?.ok);
    assert.equal(g.watchers.size, 0, 'GPS released');
    assert.equal(loc.lastLocationFix()?.point.accuracy, 35);
  });

  await ok('two callers share one GPS run', async () => {
    const g = install(PHONE);
    const a = loc.requestLocation([]);
    const b = loc.requestLocation([STORE]);
    assert.equal(g.watchers.size, 1);
    g.gps(at(10, 30)); // inside b's fence → stops for both
    const [ra, rb] = [await settled(a.promise), await settled(b.promise)];
    assert.ok(ra.done && rb.done && ra.v === rb.v);
  });

  await ok('fence given after start still ends it early', async () => {
    const g = install(PHONE);
    const req = loc.requestLocation([]);
    g.gps(at(10, 40));
    assert.equal((await settled(req.promise)).done, false, 'no fence: waits');
    req.setFences([STORE]);
    assert.equal((await settled(req.promise)).done, true);
    assert.equal(g.watchers.size, 0);
  });

  await ok('poor fixes only → settles 8 s after the first, with the best one', async () => {
    const g = install(PHONE);
    const req = loc.requestLocation([STORE]);
    mock.timers.tick(1_000);
    g.quick(at(0, 900));
    mock.timers.tick(3_000);
    g.gps(at(60, 120));
    assert.equal((await settled(req.promise)).done, false);
    mock.timers.tick(LONG_SETTLE_MS - 3_000);
    const r = await settled(req.promise);
    assert.ok(r.done && r.v?.ok && r.v.point.accuracy === 120);
  });

  await ok('stale browser-cached position is ignored', async () => {
    const g = install(PHONE);
    const req = loc.requestLocation([STORE]);
    g.gps(at(0, 10), 5 * 60_000);
    assert.equal((await settled(req.promise)).done, false);
    g.gps(at(0, 15));
    assert.equal((await settled(req.promise)).done, true);
  });

  await ok('permission denied → laptop wording on a laptop', async () => {
    const g = install(LAPTOP);
    const req = loc.requestLocation([STORE]);
    g.fail(1);
    const r = await settled(req.promise);
    assert.ok(r.done && r.v && !r.v.ok && r.v.code === 'denied');
    assert.match(!r.v.ok ? r.v.message : '', /ikon gembok/);
  });

  await ok('no fix at all → unavailable after 20 s (laptop wording)', async () => {
    const g = install(LAPTOP);
    const req = loc.requestLocation([STORE]);
    g.fail(2);
    mock.timers.tick(NO_FIX_TIMEOUT_MS);
    const r = await settled(req.promise);
    assert.ok(r.done && r.v && !r.v.ok && r.v.code === 'unavailable');
    assert.match(!r.v.ok ? r.v.message : '', /Windows/);
  });

  await ok('last caller leaving releases the GPS', async () => {
    const g = install(PHONE);
    const req = loc.requestLocation([STORE]);
    req.leave();
    assert.equal(g.watchers.size, 0);
  });

  mock.timers.reset();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

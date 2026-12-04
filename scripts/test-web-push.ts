// scripts/test-web-push.ts — `npm run test:web-push`
//
// Web push end to end, without a phone:
//   1. Pure rules: payload (clip, safe link, tag), subscription validation,
//      icons + service worker present and well-formed.
//   2. Real encryption + VAPID: a fake browser (its own P-256 key pair + auth
//      secret) and a fake push service on 127.0.0.1. deliverPush() must send a
//      VAPID-signed request whose body the fake browser can DECRYPT back to the
//      payload; 410 → "gone", 500 → "failed".
//   3. Staging DB (DUMMY-001 staff only): createNotification() — the path
//      every bell notification takes — really pushes to the user's device;
//      a 410 deletes the device; a device registered by another deployment
//      (app_origin) is never sent to; one browser signing in as someone else
//      moves its row. Everything it creates is removed again.
//
// Needs VAPID_* in .env.local. Refuses production (scripts/lib/not-production).

import './lib/not-production';

import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Script } from 'node:vm';
import type { AddressInfo } from 'node:net';

const require = createRequire(`${process.cwd()}/package.json`);
const ece = require('http_ece') as {
  decrypt: (buf: Buffer, params: { version: string; privateKey: ReturnType<typeof createECDH>; authSecret: string }) => Buffer;
};

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}`, detail ?? '');
  }
}

// ─── Fake browser + fake push service ─────────────────────────────────────────

function fakeBrowser() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16).toString('base64url');
  return { ecdh, p256dh: ecdh.getPublicKey().toString('base64url'), auth };
}

interface Received {
  path: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

async function fakePushService() {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) });
      const status = req.url?.startsWith('/gone') ? 410 : req.url?.startsWith('/fail') ? 500 : 201;
      res.writeHead(status).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function waitFor(path: string, ms = 10_000): Promise<Received | null> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const hit = received.find((r) => r.path === path);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  }
  return { base, received, waitFor, close: () => new Promise((r) => server.close(r)) };
}

function decryptFor(browser: ReturnType<typeof fakeBrowser>, body: Buffer): unknown {
  return JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: browser.ecdh, authSecret: browser.auth }).toString('utf8'));
}

/** Checks the VAPID JWT the way a push service does: signature, audience, expiry. */
function vapidValid(authorization: string | undefined, publicKey: string, audience: string): boolean {
  const m = /^vapid t=([^,]+),\s*k=(.+)$/.exec(authorization ?? '');
  if (!m || m[2] !== publicKey) return false;
  const [h, p, s] = m[1].split('.');
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
  const raw = Buffer.from(publicKey, 'base64url'); // 0x04 | x | y
  const key = createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') },
    format: 'jwk',
  });
  const ok = verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  return ok && claims.aud === audience && claims.exp * 1000 > Date.now() && typeof claims.sub === 'string';
}

async function main() {
  const { buildPushPayload, safePushUrl, pushTag, PUSH_BODY_MAX, PUSH_ICON, PUSH_BADGE } = await import('@/lib/push/payload');
  const { getVapidConfig } = await import('@/lib/push/config');
  const push = await import('@/lib/db/utils/push');

  // ── 1. Pure rules ──────────────────────────────────────────────────────────
  console.log('\n1 · Payload, validation, assets');
  check('in-app link kept', safePushUrl('/employee/item-transfers') === '/employee/item-transfers');
  check('other site refused', safePushUrl('https://evil.example/x') === '/');
  check('protocol-relative refused', safePushUrl('//evil.example') === '/' && safePushUrl('/\\evil.example') === '/');
  check('no link → home', safePushUrl(null) === '/');
  check(
    'tag groups by related entity',
    pushTag({ type: 'issue_reported', title: 'x', relatedType: 'issue', relatedId: 7 }) === 'issue_reported:issue:7',
  );
  check('tag falls back to notification id', pushTag({ id: 42, type: 't', title: 'x' }) === 'notification:42');
  const long = buildPushPayload({ id: 1, type: 't', title: '  Judul\n panjang ', body: 'a'.repeat(1000) });
  check('title whitespace flattened', long.title === 'Judul panjang', long.title);
  check('body clipped with ellipsis', long.body.length === PUSH_BODY_MAX && long.body.endsWith('…'));
  check('icon + badge are PRISM icons', long.icon === PUSH_ICON && long.badge === PUSH_BADGE);
  check('payload stays small', Buffer.byteLength(JSON.stringify(long)) < 3000);

  const b = fakeBrowser();
  check('valid subscription accepted', !!push.parseBrowserSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: b.p256dh, auth: b.auth } }));
  check('http endpoint refused', !push.parseBrowserSubscription({ endpoint: 'http://x.example/a', keys: { p256dh: b.p256dh, auth: b.auth } }));
  check('missing keys refused', !push.parseBrowserSubscription({ endpoint: 'https://x.example/a', keys: {} }));
  check('garbage key refused', !push.parseBrowserSubscription({ endpoint: 'https://x.example/a', keys: { p256dh: '<script>', auth: b.auth } }));

  const png = (f: string) => {
    const buf = readFileSync(`public/${f}`);
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  };
  const icon = png('icons/push-icon-192.png');
  const badge = png('icons/push-badge-96.png');
  const mask = png('icons/maskable-512.png');
  check('push icon 192×192', icon.w === 192 && icon.h === 192);
  check('badge 96×96', badge.w === 96 && badge.h === 96);
  check('maskable 512×512', mask.w === 512 && mask.h === 512);
  const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
  check('manifest standalone + maskable icon', manifest.display === 'standalone' && manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable'));
  let swOk = true;
  const sw = readFileSync('public/sw.js', 'utf8');
  try {
    new Script(sw);
  } catch (e) {
    swOk = false;
    console.log(e);
  }
  check('sw.js compiles', swOk);
  check('sw.js handles push, click, subscription change', ['push', 'notificationclick', 'pushsubscriptionchange'].every((e) => sw.includes(`'${e}'`)));

  // ── 2. Encryption + VAPID against a fake push service ─────────────────────
  console.log('\n2 · Encrypted delivery (fake browser + fake push service)');
  const vapid = getVapidConfig();
  if (!vapid) {
    check('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY set in .env.local', false);
    return;
  }
  const service = await fakePushService();
  try {
    const payload = buildPushPayload({ id: 99, type: 'issue_reported', title: 'Issue baru', body: 'FF001 · AC rusak', link: '/ops/issues' });
    const device = { id: -1, userId: 'x', endpoint: `${service.base}/ok/one`, p256dh: b.p256dh, auth: b.auth };
    check('deliverPush → sent', (await push.deliverPush(device, payload, vapid)) === 'sent');
    const hit = service.received.find((r) => r.path === '/ok/one');
    check('aes128gcm body', hit?.headers['content-encoding'] === 'aes128gcm');
    check('TTL + high urgency', Number(hit?.headers.ttl) > 0 && hit?.headers.urgency === 'high');
    check('VAPID JWT valid (signature, audience, expiry)', vapidValid(hit?.headers.authorization, vapid.publicKey, service.base));
    let decrypted: unknown = null;
    try {
      decrypted = hit ? decryptFor(b, hit.body) : null;
    } catch (e) {
      decrypted = e;
    }
    check('fake browser decrypts the exact payload', JSON.stringify(decrypted) === JSON.stringify(payload), decrypted);
    const other = fakeBrowser();
    let leak = true;
    try {
      if (hit) decryptFor(other, hit.body);
    } catch {
      leak = false;
    }
    check('another browser cannot read it', !leak);
    check('410 → gone', (await push.deliverPush({ ...device, endpoint: `${service.base}/gone/x` }, payload, vapid)) === 'gone');
    check('500 → failed', (await push.deliverPush({ ...device, endpoint: `${service.base}/fail/x` }, payload, vapid)) === 'failed');

    // ── 3. Through the real notification path on staging ────────────────────
    console.log('\n3 · createNotification() → push (staging, DUMMY-001)');
    await dbChecks(service, b, push);
  } finally {
    await service.close();
  }
}

async function dbChecks(
  service: Awaited<ReturnType<typeof fakePushService>>,
  browser: ReturnType<typeof fakeBrowser>,
  push: typeof import('@/lib/db/utils/push'),
) {
  const { db } = await import('@/lib/db');
  const { and, eq, inArray, like } = await import('drizzle-orm');
  const { notifications, pushSubscriptions, stores, users } = await import('@/lib/db/schema');
  const { createNotification } = await import('@/lib/db/utils/notifications');
  const { currentAppOrigin } = await import('@/lib/push/config');

  const staff = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(stores, eq(users.homeStoreId, stores.id))
    .where(and(eq(stores.storeNo, 'DUMMY-001'), eq(users.isActive, true)))
    .limit(2);
  if (staff.length < 2) {
    check('DUMMY-001 has two active staff to test with', false);
    return;
  }
  const [a, bUser] = staff;
  const tag = `test-web-push-${Date.now()}`;
  const ep = (kind: string) => `${service.base}/${kind}/${tag}`;
  const now = new Date();
  const row = (userId: string, endpoint: string, appOrigin = currentAppOrigin()) => ({
    userId,
    endpoint,
    p256dh: browser.p256dh,
    auth: browser.auth,
    appOrigin,
    userAgent: 'test-web-push',
    createdAt: now,
    lastSeenAt: now,
  });

  try {
    // The fake push service is http://, which the API refuses — insert the device directly.
    await db.insert(pushSubscriptions).values([
      row(a.id, ep('ok')),
      row(a.id, ep('gone')),
      row(a.id, ep('ok-other-deployment'), 'https://some-other-prism.example'),
    ]);

    await createNotification({
      userId: a.id,
      type: 'push_test_e2e',
      title: 'Tes push PRISM',
      body: 'Dikirim oleh npm run test:web-push',
      link: '/employee/announcements',
      relatedType: 'push_test',
      relatedId: 1,
    });
    const [bell] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, a.id), eq(notifications.type, 'push_test_e2e')));
    check('bell notification still written', !!bell);

    const hit = await service.waitFor(`/ok/${tag}`);
    check('pushed to the user’s device', !!hit);
    const got = hit ? (decryptFor(browser, hit.body) as Record<string, unknown>) : {};
    check(
      'push carries title, body, link and the bell id',
      got.title === 'Tes push PRISM' && got.body === 'Dikirim oleh npm run test:web-push' && got.url === '/employee/announcements' && got.notificationId === bell?.id,
      got,
    );
    check('same-entity tag', got.tag === 'push_test_e2e:push_test:1', got.tag);

    await service.waitFor(`/gone/${tag}`);
    // The send round deletes "gone" devices right after the requests — give it a moment.
    let goneLeft = 1;
    for (let i = 0; i < 40 && goneLeft; i++) {
      await new Promise((r) => setTimeout(r, 100));
      goneLeft = (await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, ep('gone')))).length;
    }
    check('410 device deleted', goneLeft === 0);
    check('other deployment’s device never sent to', !service.received.some((r) => r.path === `/ok-other-deployment/${tag}`));
    const [okRow] = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, ep('ok')));
    check('delivered device stamped lastSuccessAt', !!okRow?.lastSuccessAt);

    // One browser, another person signs in: the row moves, never duplicates.
    const httpsEndpoint = `https://push.test.invalid/${tag}`;
    await push.savePushSubscription(a.id, { endpoint: httpsEndpoint, keys: { p256dh: browser.p256dh, auth: browser.auth } }, 'ua');
    await push.savePushSubscription(bUser.id, { endpoint: httpsEndpoint, keys: { p256dh: browser.p256dh, auth: browser.auth } }, 'ua');
    const moved = await db.select({ userId: pushSubscriptions.userId }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, httpsEndpoint));
    check('same browser re-points to the new user', moved.length === 1 && moved[0].userId === bUser.id);
    check('removing needs the owner', !(await push.removePushSubscription(a.id, httpsEndpoint)) && (await push.removePushSubscription(bUser.id, httpsEndpoint)));

    const none = await push.sendPush([]);
    check('nothing to send → no-op', none.sent === 0 && none.devices === 0);
  } finally {
    await db.delete(pushSubscriptions).where(like(pushSubscriptions.endpoint, `%${tag}%`));
    await db.delete(notifications).where(and(inArray(notifications.userId, [a.id, bUser.id]), eq(notifications.type, 'push_test_e2e')));
  }
}

main()
  .catch((e) => {
    failed++;
    console.error(e);
  })
  .finally(async () => {
    console.log(`\n${passed} passed, ${failed} failed`);
    // Let fire-and-forget DB writes settle before closing the pool.
    await new Promise((r) => setTimeout(r, 300));
    process.exit(failed ? 1 : 0);
  });

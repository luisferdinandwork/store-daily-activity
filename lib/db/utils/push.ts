// lib/db/utils/push.ts
//
// Web push: keeps each user's devices (push_subscriptions) and sends every
// bell notification to them as a phone / desktop notification as well.
//
// Called fire-and-forget right after a notification row is inserted
// (lib/db/utils/notifications.ts + transfer-order-notifications.ts): a push
// that fails never fails the action that made the notification — the bell
// still has it. Off entirely while VAPID keys are missing (lib/push/config.ts).
//
// Encryption + VAPID signing come from the `web-push` package
// (generateRequestDetails); the HTTP request itself is a plain fetch, so the
// tests can point a subscription at a local fake push service.

import { and, eq, inArray, sql } from 'drizzle-orm';
import { generateRequestDetails } from 'web-push';

import { db } from '@/lib/db';
import { pushSubscriptions } from '@/lib/db/schema';
import { currentAppOrigin, getVapidConfig, type VapidConfig } from '@/lib/push/config';
import { buildPushPayload, type PushPayload, type PushSource } from '@/lib/push/payload';

/** How long a push service keeps trying an offline device. */
const PUSH_TTL_SECONDS = 3 * 24 * 60 * 60;
const SEND_TIMEOUT_MS = 10_000;
const SEND_CONCURRENCY = 10;
/** A device that failed this many times in a row (and never answered 404/410) is dropped. */
const MAX_FAILURES = 25;
const IN_LIST_CHUNK = 1000;

// ─── Devices ──────────────────────────────────────────────────────────────────

export interface BrowserSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Validates PushSubscription.toJSON() from the browser. */
export function parseBrowserSubscription(input: unknown): BrowserSubscription | null {
  if (!input || typeof input !== 'object') return null;
  const s = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(s.endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const p256dh = s.keys?.p256dh;
  const auth = s.keys?.auth;
  const b64url = /^[A-Za-z0-9_-]+=*$/;
  if (typeof p256dh !== 'string' || p256dh.length < 40 || p256dh.length > 200 || !b64url.test(p256dh)) return null;
  if (typeof auth !== 'string' || auth.length < 8 || auth.length > 100 || !b64url.test(auth)) return null;
  return { endpoint: s.endpoint, keys: { p256dh, auth } };
}

/**
 * Saves (or re-points) this browser's subscription to `userId`. The endpoint
 * is the device: signing in as someone else on the same phone moves it.
 */
export async function savePushSubscription(
  userId: string,
  sub: BrowserSubscription,
  userAgent: string | null,
): Promise<void> {
  const now = new Date();
  const values = {
    userId,
    endpoint: sub.endpoint,
    p256dh: sub.keys.p256dh,
    auth: sub.keys.auth,
    appOrigin: currentAppOrigin(),
    userAgent: userAgent?.slice(0, 300) ?? null,
    lastSeenAt: now,
  };
  await db
    .insert(pushSubscriptions)
    .values({ ...values, createdAt: now })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { ...values, failureCount: 0 },
    });
}

/** Forgets one device of `userId` (turned off, or signed out on it). */
export async function removePushSubscription(userId: string, endpoint: string): Promise<boolean> {
  const rows = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
    .returning({ id: pushSubscriptions.id });
  return rows.length > 0;
}

export async function countPushDevices(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.appOrigin, currentAppOrigin())));
  return row?.n ?? 0;
}

export async function isPushDeviceRegistered(userId: string, endpoint: string): Promise<boolean> {
  const [row] = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
    .limit(1);
  return !!row;
}

// ─── Sending ──────────────────────────────────────────────────────────────────

export interface PushTarget {
  userId: string;
  payload: PushPayload;
}

export interface PushSendResult {
  /** false = VAPID keys missing, nothing was tried. */
  configured: boolean;
  devices: number;
  sent: number;
  failed: number;
  /** Devices the push service said are gone (404/410) — deleted. */
  removed: number;
}

export interface DeviceRow {
  id: number;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

type Outcome = 'sent' | 'gone' | 'failed';

/** One push to one device (exported for the tests). */
export async function deliverPush(device: DeviceRow, payload: PushPayload, vapid: VapidConfig): Promise<Outcome> {
  let details;
  try {
    details = generateRequestDetails(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      JSON.stringify(payload),
      {
        vapidDetails: vapid,
        TTL: PUSH_TTL_SECONDS,
        // "high" lets Android wake the phone from Doze for it, like a chat message.
        urgency: 'high',
      },
    );
  } catch (err) {
    // Malformed keys — this device can never receive anything.
    console.warn('[push] cannot encrypt for device', device.id, (err as Error).message);
    return 'gone';
  }

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(details.headers)) {
    if (k.toLowerCase() === 'content-length' || v == null) continue; // fetch sets it
    headers[k] = String(v);
  }

  try {
    const res = await fetch(details.endpoint, {
      method: 'POST',
      headers,
      body: details.body ? new Uint8Array(details.body) : undefined,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (res.ok) return 'sent';
    if (res.status === 404 || res.status === 410) return 'gone';
    const text = await res.text().catch(() => '');
    console.warn('[push] push service answered', res.status, 'for device', device.id, text.slice(0, 200));
    return 'failed';
  } catch (err) {
    console.warn('[push] send failed for device', device.id, (err as Error).message);
    return 'failed';
  }
}

async function devicesOf(userIds: string[]): Promise<DeviceRow[]> {
  const origin = currentAppOrigin();
  const out: DeviceRow[] = [];
  for (let i = 0; i < userIds.length; i += IN_LIST_CHUNK) {
    const chunk = userIds.slice(i, i + IN_LIST_CHUNK);
    out.push(
      ...(await db
        .select({
          id: pushSubscriptions.id,
          userId: pushSubscriptions.userId,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
        })
        .from(pushSubscriptions)
        .where(and(inArray(pushSubscriptions.userId, chunk), eq(pushSubscriptions.appOrigin, origin)))),
    );
  }
  return out;
}

/** Sends each target's payload to every device of that user. Never throws. */
export async function sendPush(targets: PushTarget[]): Promise<PushSendResult> {
  const result: PushSendResult = { configured: false, devices: 0, sent: 0, failed: 0, removed: 0 };
  const vapid = getVapidConfig();
  if (!vapid || targets.length === 0) return result;
  result.configured = true;

  try {
    const byUser = new Map<string, PushPayload[]>();
    for (const t of targets) byUser.set(t.userId, [...(byUser.get(t.userId) ?? []), t.payload]);

    const devices = await devicesOf([...byUser.keys()]);
    const jobs = devices.flatMap((d) => (byUser.get(d.userId) ?? []).map((p) => ({ device: d, payload: p })));
    result.devices = devices.length;

    const sentIds = new Set<number>();
    const goneIds = new Set<number>();
    const failedIds = new Set<number>();

    let next = 0;
    async function worker() {
      while (next < jobs.length) {
        const job = jobs[next++];
        const outcome = await deliverPush(job.device, job.payload, vapid!);
        if (outcome === 'sent') {
          result.sent++;
          sentIds.add(job.device.id);
        } else if (outcome === 'gone') {
          goneIds.add(job.device.id);
        } else {
          result.failed++;
          failedIds.add(job.device.id);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(SEND_CONCURRENCY, jobs.length) }, worker));

    const now = new Date();
    if (goneIds.size) {
      const gone = await db
        .delete(pushSubscriptions)
        .where(inArray(pushSubscriptions.id, [...goneIds]))
        .returning({ id: pushSubscriptions.id });
      result.removed = gone.length;
    }
    const ok = [...sentIds].filter((id) => !goneIds.has(id));
    if (ok.length) {
      await db
        .update(pushSubscriptions)
        .set({ lastSuccessAt: now, failureCount: 0 })
        .where(inArray(pushSubscriptions.id, ok));
    }
    const bad = [...failedIds].filter((id) => !goneIds.has(id) && !sentIds.has(id));
    if (bad.length) {
      await db
        .update(pushSubscriptions)
        .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
        .where(inArray(pushSubscriptions.id, bad));
      await db
        .delete(pushSubscriptions)
        .where(and(inArray(pushSubscriptions.id, bad), sql`${pushSubscriptions.failureCount} >= ${MAX_FAILURES}`));
    }
  } catch (err) {
    console.warn('[push] send round failed', (err as Error).message);
  }
  return result;
}

/** A notification row as just inserted — enough to build its push. */
export type PushableNotification = PushSource & { userId: string };

/**
 * Pushes freshly created bell notifications. Fire-and-forget: returns at once,
 * never throws, never delays the caller's response.
 */
export function pushNotifications(rows: PushableNotification[]): void {
  if (rows.length === 0 || !getVapidConfig()) return;
  const now = Date.now();
  void sendPush(rows.map((r) => ({ userId: r.userId, payload: buildPushPayload(r, now) }))).catch(() => {});
}

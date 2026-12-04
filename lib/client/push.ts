// lib/client/push.ts
//
// Browser side of web push: registers /sw.js, asks permission, subscribes this
// browser and tells the server (/api/account/push). Server side:
// lib/db/utils/push.ts. UI: components/push/*.
//
// Rules worth knowing:
//  - The permission prompt only ever comes from a tap (enablePush) — browsers
//    (and iOS always) refuse a prompt that no gesture started.
//  - iPhone / iPad: push only exists for PRISM added to the Home Screen
//    (Safari → Share → Add to Home Screen) and opened from there, iOS 16.4+.
//  - Turning it off on a device is remembered (localStorage), so the silent
//    re-sync on the next open does not turn it back on.
//  - Signing out forgets the device on the server (forgetPushDevice) but keeps
//    the browser's subscription: whoever signs in next on it is re-synced.

export type PushState =
  | 'loading'
  /** Browser has no service worker / Push API (old browser, in-app webview, HTTP). */
  | 'unsupported'
  /** iPhone/iPad Safari tab: needs Add to Home Screen first. */
  | 'ios-install'
  /** Server has no VAPID keys. */
  | 'not-configured'
  /** User blocked notifications for PRISM in the browser settings. */
  | 'denied'
  | 'off'
  | 'on';

const OFF_FLAG = 'prism-push-off';
const CHANGE_EVENT = 'prism-push-change';

interface PushInfo {
  configured: boolean;
  publicKey: string | null;
  devices: number;
  registered: boolean;
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function hasPushApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

function announce() {
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function onPushChange(handler: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}

let registration: Promise<ServiceWorkerRegistration> | null = null;

// Enable / disable / sync run one at a time. Two subscribe() calls in flight at
// once (React dev runs effects twice; a tap racing the silent sync) can leave
// the browser with two different push endpoints — the phone then buzzes twice.
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration> | null {
  if (!hasPushApi()) return null;
  registration ??= navigator.serviceWorker
    .register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .then(() => navigator.serviceWorker.ready)
    .catch((err) => {
      registration = null;
      throw err;
    });
  return registration;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registerServiceWorker();
  return reg ? reg.pushManager.getSubscription() : null;
}

async function fetchInfo(endpoint?: string): Promise<PushInfo | null> {
  const qs = endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : '';
  const res = await fetch(`/api/account/push${qs}`, { cache: 'no-store' });
  if (!res.ok) return null;
  const json = await res.json();
  return json.success ? (json as PushInfo) : null;
}

export async function getPushState(): Promise<PushState> {
  if (typeof window === 'undefined') return 'loading';
  if (!hasPushApi()) return isIos() && !isStandalone() ? 'ios-install' : 'unsupported';
  const sub = await currentSubscription().catch(() => null);
  const info = await fetchInfo(sub?.endpoint).catch(() => null);
  if (!info?.configured) return 'not-configured';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted' || !sub) return 'off';
  return info.registered ? 'on' : 'off';
}

/** Subscribes this browser with the server key (re-subscribing when the key changed) and saves it. */
async function subscribeAndSave(publicKey: string): Promise<void> {
  const reg = await registerServiceWorker();
  if (!reg) throw new Error('Service worker unavailable');
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const res = await fetch('/api/account/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Could not save this device');
}

/** From a tap: asks permission if needed, then subscribes. Returns the new state. */
export async function enablePush(): Promise<PushState> {
  if (!hasPushApi()) return getPushState();
  // Ask first, straight from the tap — awaiting anything before it can cost the gesture on iOS.
  const permission =
    Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') {
    announce();
    return permission === 'denied' ? 'denied' : 'off';
  }
  return oneAtATime(async () => {
    const info = await fetchInfo();
    if (!info?.configured || !info.publicKey) return 'not-configured' as const;
    await subscribeAndSave(info.publicKey);
    localStorage.removeItem(OFF_FLAG);
    announce();
    return 'on' as const;
  });
}

/** Turns push off on this browser only (other devices of the user keep it). */
export function disablePush(): Promise<PushState> {
  localStorage.setItem(OFF_FLAG, '1');
  return oneAtATime(async () => {
    const sub = await currentSubscription().catch(() => null);
    if (sub) {
      await fetch('/api/account/push', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    announce();
    return 'off' as const;
  });
}

/** Before signing out: this device stops getting the leaving user's notifications. Never throws. */
export async function forgetPushDevice(): Promise<void> {
  try {
    if (!hasPushApi()) return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await fetch('/api/account/push', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    /* signing out must never wait on this */
  }
}

/**
 * On every app open (signed in): when this browser already allowed PRISM and
 * the user did not turn it off here, make sure the server has this device for
 * the current user — covers a new sign-in, a server key change and a rotated
 * subscription. Never prompts.
 */
export function syncPushSubscription(): Promise<void> {
  if (!hasPushApi()) return Promise.resolve();
  return oneAtATime(async () => {
    await registerServiceWorker();
    if (Notification.permission !== 'granted' || localStorage.getItem(OFF_FLAG) === '1') return;
    const sub = await currentSubscription();
    const info = await fetchInfo(sub?.endpoint);
    if (!info?.configured || !info.publicKey) return;
    if (sub && info.registered && sameKey(sub.options.applicationServerKey, keyBytes(info.publicKey))) return;
    await subscribeAndSave(info.publicKey);
    announce();
  });
}

/** Asks the server to push a test notification to every device of the user. */
export async function sendTestPush(): Promise<{ ok: boolean; sent: number; devices: number; error?: string }> {
  const res = await fetch('/api/account/push/test', { method: 'POST' });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) return { ok: false, sent: 0, devices: 0, error: json?.error };
  return { ok: true, sent: json.sent ?? 0, devices: json.devices ?? 0 };
}

/** The user turned push off on this browser on purpose (don't nag them about it). */
export function pushTurnedOffHere(): boolean {
  try {
    return localStorage.getItem(OFF_FLAG) === '1';
  } catch {
    return false;
  }
}

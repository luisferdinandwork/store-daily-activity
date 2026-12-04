// public/sw.js — PRISM service worker: web push only.
//
// Shows every PRISM notification on the phone / desktop (lock screen, status
// bar, Windows/macOS notification centre) even when the app is closed, and
// opens the right page when it is tapped. Payload shape: lib/push/payload.ts.
// Deliberately NO fetch handler / offline cache: pages always come from the
// server, so a deploy is never hidden behind a stale cached copy.
//
// Registered by lib/client/push.ts. Bump SW_VERSION when this file changes so
// browsers pick the new copy up promptly.

const SW_VERSION = '1';
const DEFAULT_ICON = '/icons/push-icon-192.png';
const DEFAULT_BADGE = '/icons/push-badge-96.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function readPayload(event) {
  if (!event.data) return {};
  try {
    return event.data.json();
  } catch {
    return { body: event.data.text() };
  }
}

function keyBytes(base64url) {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function safeUrl(url) {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? url : '/';
}

self.addEventListener('push', (event) => {
  const data = readPayload(event);
  const title = data.title || 'PRISM';
  const options = {
    body: data.body || '',
    icon: data.icon || DEFAULT_ICON,
    badge: data.badge || DEFAULT_BADGE,
    tag: data.tag || undefined,
    // A newer push with the same tag still buzzes the phone.
    renotify: !!data.tag,
    timestamp: data.timestamp || Date.now(),
    lang: 'id',
    data: { url: safeUrl(data.url), notificationId: data.notificationId ?? null, v: SW_VERSION },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url = '/', notificationId = null } = event.notification.data || {};
  const target = new URL(url, self.location.origin).href;

  event.waitUntil(
    (async () => {
      // Same as tapping it in the bell: mark it read (cookie session, same origin).
      if (notificationId != null) {
        fetch(`/api/account/notifications/${notificationId}`, { method: 'PATCH', credentials: 'same-origin' }).catch(() => {});
      }
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Prefer a PRISM tab/app window that is already open: bring it forward and go there.
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        if ('navigate' in open) {
          try {
            await open.navigate(target);
            return;
          } catch {
            /* not controlled by this worker yet — fall through to a message */
          }
        }
        open.postMessage({ type: 'prism-push-open', url });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The push service rotated this device's subscription: subscribe again with the
// same server key and tell the server (the session cookie rides along).
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const info = await fetch('/api/account/push', { credentials: 'same-origin' }).then((r) => r.json());
        if (!info || !info.publicKey) return;
        const sub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(info.publicKey),
        });
        await fetch('/api/account/push', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: sub.toJSON() }),
        });
      } catch {
        /* next app open re-syncs (lib/client/push.ts → syncPushSubscription) */
      }
    })(),
  );
});

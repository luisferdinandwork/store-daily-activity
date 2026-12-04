// lib/push/config.ts
//
// Server-only web push settings, read from env:
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY — the deployment's key pair
//     (generate once: `npx web-push generate-vapid-keys`). A browser subscribes
//     with the public key; changing the pair silently breaks every existing
//     device until it re-subscribes (the app does that on its next open).
//   VAPID_SUBJECT — mailto: or https: contact the push services may use.
// Missing keys = push is off: notifications still land in the bell as before.

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const DEFAULT_SUBJECT = 'mailto:no-reply@panatradeprestasi.com';

export function getVapidConfig(): VapidConfig | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const subject = process.env.VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;
  return { publicKey, privateKey, subject };
}

/**
 * Which deployment this server is (its NEXTAUTH_URL origin). Stored on every
 * subscription it registers, and it only ever sends to those — so a local
 * `next dev` pointed at the production DB can't push to real staff phones.
 */
export function currentAppOrigin(): string {
  try {
    return new URL(process.env.NEXTAUTH_URL ?? '').origin;
  } catch {
    return 'unknown';
  }
}

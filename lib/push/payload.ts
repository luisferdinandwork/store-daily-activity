// lib/push/payload.ts
//
// What a web push carries — shared by the server sender (lib/db/utils/push.ts),
// the service worker (public/sw.js reads the same fields) and the tests.
// Client-safe: no DB, no Node APIs.

/** Picture beside the title (phone + desktop). Built by scripts/generate-push-icons.py. */
export const PUSH_ICON = '/icons/push-icon-192.png';
/** Android status-bar icon (white silhouette — Android reads only its alpha). */
export const PUSH_BADGE = '/icons/push-badge-96.png';

/** Push services refuse payloads above ~4 KB; stay well under it. */
export const PUSH_TITLE_MAX = 120;
export const PUSH_BODY_MAX = 400;

export interface PushPayload {
  title: string;
  body: string;
  /** In-app path opened on tap. Always starts with a single "/". */
  url: string;
  /** Same tag = the newer push replaces the older one on the device instead of stacking. */
  tag: string;
  icon: string;
  badge: string;
  /** notifications.id — the service worker marks it read when the push is tapped. */
  notificationId: number | null;
  /** ms since epoch; shown as the notification's time. */
  timestamp: number;
}

export interface PushSource {
  id?: number | null;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  relatedType?: string | null;
  relatedId?: number | null;
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** Only an in-app path may be opened from a push — never another site. */
export function safePushUrl(link: string | null | undefined): string {
  if (!link || !link.startsWith('/') || link.startsWith('//') || link.startsWith('/\\')) return '/';
  return link;
}

/**
 * One tag per thing the notification is about, so e.g. three updates on the
 * same issue show as one entry on the lock screen (the newest), while
 * different issues stack.
 */
export function pushTag(source: PushSource): string {
  if (source.relatedType && source.relatedId != null) return `${source.type}:${source.relatedType}:${source.relatedId}`;
  if (source.id != null) return `notification:${source.id}`;
  return source.type;
}

export function buildPushPayload(source: PushSource, now = Date.now()): PushPayload {
  return {
    title: clip(source.title || 'PRISM', PUSH_TITLE_MAX) || 'PRISM',
    body: clip(source.body ?? '', PUSH_BODY_MAX),
    url: safePushUrl(source.link),
    tag: pushTag(source),
    icon: PUSH_ICON,
    badge: PUSH_BADGE,
    notificationId: source.id ?? null,
    timestamp: now,
  };
}

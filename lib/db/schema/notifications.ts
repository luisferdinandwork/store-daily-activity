// lib/db/schema/notifications.ts
//
// Generic in-app notification inbox. First consumer: OPS being notified of
// petty cash refill requests (scoped: ops_area gets their store's requests,
// ops_ho gets everything) — see lib/db/utils/notifications.ts. Deliberately
// generic (type/title/body/link) so future alerts can reuse the same table
// and the same OpsNavbar bell instead of inventing a new mechanism.

import { pgTable, serial, text, boolean, timestamp, integer, index } from 'drizzle-orm/pg-core';
import { users } from './core';

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),

    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),

    /** Stable machine key, e.g. 'petty_cash_refill_requested'. */
    type: text('type').notNull(),

    title: text('title').notNull(),
    body: text('body'),

    /** Where clicking the notification should navigate to. */
    link: text('link'),

    /**
     * Optional pointer back to the entity this notification is about, e.g.
     * relatedType: 'schedule', relatedId: <schedules.id>. Lets a later event
     * (an ops user correcting an auto-marked absence) find and remove the
     * notification it made obsolete, without parsing `link`.
     */
    relatedType: text('related_type'),
    relatedId:   integer('related_id'),

    isRead: boolean('is_read').default(false).notNull(),
    readAt: timestamp('read_at'),

    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index('notifications_user_idx').on(t.userId),
    userUnreadIdx: index('notifications_user_unread_idx').on(t.userId, t.isRead),
    relatedIdx: index('notifications_related_idx').on(t.relatedType, t.relatedId),
  }),
);

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

/**
 * Web push: one row per browser / installed app that allowed notifications
 * (a user has one per phone, laptop browser, …). Every bell notification is
 * also pushed to each of the user's rows — see lib/db/utils/push.ts.
 * `endpoint` is the push service URL the browser handed out; it identifies
 * the device, so a second sign-in on the same browser re-points it to the
 * new user instead of adding a row.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
    endpoint: text('endpoint').notNull().unique(),
    /** Keys from PushSubscription.toJSON().keys — needed to encrypt the payload. */
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    /**
     * The app origin that registered it (https://prism.example). Only the server
     * of that origin sends to it, so a dev server pointed at another
     * deployment's DB never pushes to that deployment's real phones.
     */
    appOrigin: text('app_origin').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at').notNull(),
    lastSeenAt: timestamp('last_seen_at').notNull(),
    lastSuccessAt: timestamp('last_success_at'),
    /** Failed sends in a row (not counting 404/410, which delete the row). */
    failureCount: integer('failure_count').default(0).notNull(),
  },
  (t) => ({
    userIdx: index('push_subscriptions_user_idx').on(t.userId),
  }),
);

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

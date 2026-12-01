// lib/db/schema/product-knowledge.ts
//
// Product Knowledge — product articles (photos, text, PDF/Excel attachments)
// written by any Ops user / IT at /ops/product-knowledge and read by every
// employee at /employee/product-knowledge. Rules: lib/product-knowledge.ts,
// DB: lib/db/utils/product-knowledge.ts.

import { boolean, index, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './core';
import type { PkAttachment } from '@/lib/product-knowledge';

export const productKnowledge = pgTable(
  'product_knowledge',
  {
    id: serial('id').primaryKey(),

    title: text('title').notNull(),
    brand: text('brand'),
    category: text('category'),
    /** Plain text; "-" lines are drawn as a list, "#" lines as headings (descriptionBlocks). */
    description: text('description').notNull().default(''),

    /** Storage URLs, the first one is the cover. */
    images: jsonb('images').$type<string[]>().notNull().default([]),
    attachments: jsonb('attachments').$type<PkAttachment[]>().notNull().default([]),

    /** false = hidden from employees (kept for Ops). */
    isActive: boolean('is_active').notNull().default(true),

    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('product_knowledge_active_idx').on(t.isActive, t.updatedAt)],
);

export type ProductKnowledgeRow = typeof productKnowledge.$inferSelect;

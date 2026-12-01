// lib/db/utils/product-knowledge.ts
//
// Product Knowledge — DB side. Ops (HO + Area) / IT manage every article
// (/api/ops/product-knowledge*); employees read only the visible ones
// (/api/employee/product-knowledge*). Rules + shapes: lib/product-knowledge.ts.

import { and, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { db } from '@/lib/db';
import { productKnowledge, users } from '@/lib/db/schema';
import type { ProductKnowledgeInput, ProductKnowledgeItem } from '@/lib/product-knowledge';
import { deleteFromStorage } from '@/lib/storage';

type Result<T> = { success: true; data: T } | { success: false; error: string; status?: number };

const creator = alias(users, 'pk_creator');
const updater = alias(users, 'pk_updater');

function baseQuery() {
  return db
    .select({ row: productKnowledge, createdByName: creator.name, updatedByName: updater.name })
    .from(productKnowledge)
    .leftJoin(creator, eq(productKnowledge.createdBy, creator.id))
    .leftJoin(updater, eq(productKnowledge.updatedBy, updater.id));
}

type Joined = Awaited<ReturnType<typeof baseQuery>>[number];

function toItem({ row, createdByName, updatedByName }: Joined): ProductKnowledgeItem {
  return {
    id: row.id,
    title: row.title,
    brand: row.brand,
    category: row.category,
    description: row.description,
    images: Array.isArray(row.images) ? row.images : [],
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    createdByName: createdByName ?? null,
    updatedByName: updatedByName ?? null,
  };
}

/** Newest change first. `visibleOnly` = what employees get. */
export async function listProductKnowledge(opts: { visibleOnly: boolean }): Promise<ProductKnowledgeItem[]> {
  const q = baseQuery();
  const rows = await (opts.visibleOnly ? q.where(eq(productKnowledge.isActive, true)) : q)
    .orderBy(desc(productKnowledge.updatedAt), desc(productKnowledge.id));
  return rows.map(toItem);
}

export async function getProductKnowledge(id: number, opts: { visibleOnly: boolean }): Promise<ProductKnowledgeItem | null> {
  const where = opts.visibleOnly
    ? and(eq(productKnowledge.id, id), eq(productKnowledge.isActive, true))
    : eq(productKnowledge.id, id);
  const [row] = await baseQuery().where(where).limit(1);
  return row ? toItem(row) : null;
}

export async function createProductKnowledge(
  input: ProductKnowledgeInput,
  actorId: string,
): Promise<Result<ProductKnowledgeItem>> {
  const now = new Date();
  const [created] = await db
    .insert(productKnowledge)
    .values({ ...input, createdBy: actorId, updatedBy: actorId, createdAt: now, updatedAt: now })
    .returning({ id: productKnowledge.id });
  const item = await getProductKnowledge(created.id, { visibleOnly: false });
  return item ? { success: true, data: item } : { success: false, error: 'Gagal menyimpan artikel.' };
}

/** Files no longer referenced by the article are removed from storage (best effort). */
function dropUnused(before: { images: string[]; attachments: { url: string }[] }, after: { images: string[]; attachments: { url: string }[] } | null) {
  const keep = new Set(after ? [...after.images, ...after.attachments.map((a) => a.url)] : []);
  const gone = [...before.images, ...before.attachments.map((a) => a.url)].filter((u) => !keep.has(u));
  if (gone.length) {
    deleteFromStorage(gone).catch((e) => console.warn('[product-knowledge] could not delete old files', e));
  }
}

export async function updateProductKnowledge(
  id: number,
  input: ProductKnowledgeInput,
  actorId: string,
): Promise<Result<ProductKnowledgeItem>> {
  const [before] = await db
    .select({ images: productKnowledge.images, attachments: productKnowledge.attachments })
    .from(productKnowledge)
    .where(eq(productKnowledge.id, id))
    .limit(1);
  if (!before) return { success: false, error: 'Artikel tidak ditemukan.', status: 404 };

  await db
    .update(productKnowledge)
    .set({ ...input, updatedBy: actorId, updatedAt: new Date() })
    .where(eq(productKnowledge.id, id));

  dropUnused(before, input);
  const item = await getProductKnowledge(id, { visibleOnly: false });
  return item ? { success: true, data: item } : { success: false, error: 'Artikel tidak ditemukan.', status: 404 };
}

/** Show / hide only — doesn't count as an edit of the content, so `updatedAt` stays. */
export async function setProductKnowledgeActive(id: number, isActive: boolean): Promise<Result<null>> {
  const [row] = await db
    .update(productKnowledge)
    .set({ isActive })
    .where(eq(productKnowledge.id, id))
    .returning({ id: productKnowledge.id });
  return row ? { success: true, data: null } : { success: false, error: 'Artikel tidak ditemukan.', status: 404 };
}

export async function deleteProductKnowledge(id: number): Promise<Result<null>> {
  const [row] = await db
    .delete(productKnowledge)
    .where(eq(productKnowledge.id, id))
    .returning({ images: productKnowledge.images, attachments: productKnowledge.attachments });
  if (!row) return { success: false, error: 'Artikel tidak ditemukan.', status: 404 };
  dropUnused(row, null);
  return { success: true, data: null };
}

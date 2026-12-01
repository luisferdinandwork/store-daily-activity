// app/api/ops/product-knowledge/[id]/route.ts
//
// PUT    — replace an article's content (same body as POST).
// PATCH  — { isActive } show / hide it for employees.
// DELETE — remove it (its photos / files are removed from storage too).
// Every Ops user (HO and Area) + IT.

import { NextRequest, NextResponse } from 'next/server';

import {
  deleteProductKnowledge,
  setProductKnowledgeActive,
  updateProductKnowledge,
} from '@/lib/db/utils/product-knowledge';
import { validateProductKnowledgeInput } from '@/lib/product-knowledge';
import { parsePkId, pkFail, requireProductKnowledgeManager } from '@/lib/product-knowledge-http';
import { isStorageUrl } from '@/lib/storage';

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Ctx) {
  const actor = await requireProductKnowledgeManager();
  if (!actor.ok) return actor.response;
  const id = parsePkId((await params).id);
  if (!id) return pkFail('Invalid id', 400);

  const parsed = validateProductKnowledgeInput(await req.json().catch(() => null), isStorageUrl);
  if (!parsed.ok) return pkFail(parsed.error, 400);

  try {
    const result = await updateProductKnowledge(id, parsed.value, actor.userId);
    if (!result.success) return pkFail(result.error, result.status ?? 500);
    return NextResponse.json({ success: true, item: result.data });
  } catch (error) {
    console.error('[PUT /api/ops/product-knowledge/:id]', error);
    return pkFail('Gagal menyimpan artikel.', 500);
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const actor = await requireProductKnowledgeManager();
  if (!actor.ok) return actor.response;
  const id = parsePkId((await params).id);
  if (!id) return pkFail('Invalid id', 400);

  const body = await req.json().catch(() => ({}));
  if (typeof body?.isActive !== 'boolean') return pkFail('isActive wajib diisi.', 400);

  const result = await setProductKnowledgeActive(id, body.isActive);
  if (!result.success) return pkFail(result.error, result.status ?? 500);
  return NextResponse.json({ success: true });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const actor = await requireProductKnowledgeManager();
  if (!actor.ok) return actor.response;
  const id = parsePkId((await params).id);
  if (!id) return pkFail('Invalid id', 400);

  const result = await deleteProductKnowledge(id);
  if (!result.success) return pkFail(result.error, result.status ?? 500);
  return NextResponse.json({ success: true });
}

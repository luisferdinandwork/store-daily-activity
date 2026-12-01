// app/api/ops/product-knowledge/route.ts
//
// GET  — every Product Knowledge article (visible + hidden), newest change first.
// POST — create one. Files are uploaded first via POST /api/ops/product-knowledge/upload.
// Every Ops user (HO and Area) + IT. Rules: lib/product-knowledge.ts.

import { NextRequest, NextResponse } from 'next/server';

import { createProductKnowledge, listProductKnowledge } from '@/lib/db/utils/product-knowledge';
import { validateProductKnowledgeInput } from '@/lib/product-knowledge';
import { pkFail, requireProductKnowledgeManager } from '@/lib/product-knowledge-http';
import { isStorageUrl } from '@/lib/storage';

export async function GET() {
  const actor = await requireProductKnowledgeManager();
  if (!actor.ok) return actor.response;
  try {
    const items = await listProductKnowledge({ visibleOnly: false });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error('[GET /api/ops/product-knowledge]', error);
    return pkFail('Gagal memuat Product Knowledge.', 500);
  }
}

export async function POST(req: NextRequest) {
  const actor = await requireProductKnowledgeManager();
  if (!actor.ok) return actor.response;

  const parsed = validateProductKnowledgeInput(await req.json().catch(() => null), isStorageUrl);
  if (!parsed.ok) return pkFail(parsed.error, 400);

  try {
    const result = await createProductKnowledge(parsed.value, actor.userId);
    if (!result.success) return pkFail(result.error, result.status ?? 500);
    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch (error) {
    console.error('[POST /api/ops/product-knowledge]', error);
    return pkFail('Gagal menyimpan artikel.', 500);
  }
}

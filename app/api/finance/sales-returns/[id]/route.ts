// app/api/finance/sales-returns/[id]/route.ts
//
// One sales return, Finance side (finance + IT).
//
// GET  — its history: every Finance decision and every fix by the store, oldest first.
// POST — Finance's decision: { action: 'verify' | 'needs_fix' | 'reject', comment, expected }
//        → { status, review } (the return's review state after the decision).
//        `expected` = the state the reviewer saw (409 if it changed meanwhile);
//        a note is required for needs_fix / reject. Rules: lib/sales-returns.ts.

import { NextRequest, NextResponse } from 'next/server';

import { guardApi } from '@/lib/auth/guards';
import { getSalesReturnForFix, getSalesReturnHistory, reviewSalesReturn } from '@/lib/db/utils/sales-returns';
import { isStoreHidden } from '@/lib/db/utils/it-only-stores';
import { isSalesReturnAction, isSalesReturnStatus } from '@/lib/sales-returns';

type Ctx = { params: Promise<{ id: string }> };

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const guard = await guardApi(['finance', 'it']);
  if (!guard.ok) return guard.response;
  const id = parseId((await params).id);
  if (!id) return fail('Invalid id.', 400);

  try {
    const row = await getSalesReturnForFix(id);
    if (!row || (await isStoreHidden(row.storeId))) return fail('Retur tidak ditemukan.', 404);
    return NextResponse.json({ success: true, history: await getSalesReturnHistory(id) });
  } catch (err) {
    console.error('[GET /api/finance/sales-returns/[id]]', err);
    return fail('Internal server error', 500);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const guard = await guardApi(['finance', 'it']);
  if (!guard.ok) return guard.response;
  const id = parseId((await params).id);
  if (!id) return fail('Invalid id.', 400);

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !isSalesReturnAction(body.action)) return fail('Pilih Verifikasi, Perlu Perbaikan, atau Tolak.', 400);
  if (!isSalesReturnStatus(body.expected)) return fail('Invalid expected status.', 400);

  try {
    const result = await reviewSalesReturn({
      id,
      action: body.action,
      comment: typeof body.comment === 'string' ? body.comment : '',
      expected: body.expected,
      actor: { userId: guard.user.id, role: guard.user.role },
    });
    if (!result.success) return fail(result.error, result.status);
    return NextResponse.json({ success: true, status: result.status, review: result.review });
  } catch (err) {
    console.error('[POST /api/finance/sales-returns/[id]]', err);
    return fail('Internal server error', 500);
  }
}

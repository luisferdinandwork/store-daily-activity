// app/api/ops/store-closing-correction/route.ts
//
// IT-only (page: /it/store-closing-correction; IT APIs stay under /api/ops/*).
// Finance has its own copy at /api/finance/store-closing-correction; the
// handling lives in lib/store-closing-correction-http.ts.

import { NextRequest, NextResponse } from 'next/server';

import { resolveItScope } from '@/lib/auth/it-scope';
import { handleClosingCorrectionGet, handleClosingCorrectionPost } from '@/lib/store-closing-correction-http';

export async function GET(req: NextRequest) {
  const scope = await resolveItScope();
  if (!scope.ok) return NextResponse.json({ success: false, error: scope.error }, { status: scope.status });
  return handleClosingCorrectionGet(req, '/api/ops/store-closing-correction');
}

export async function POST(req: NextRequest) {
  const scope = await resolveItScope();
  if (!scope.ok) return NextResponse.json({ success: false, error: scope.error }, { status: scope.status });
  return handleClosingCorrectionPost(req, { userId: scope.userId, role: 'it' }, '/api/ops/store-closing-correction');
}

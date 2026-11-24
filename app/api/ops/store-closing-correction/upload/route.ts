// app/api/ops/store-closing-correction/upload/route.ts — proof file for a correction (IT only).

import { NextRequest, NextResponse } from 'next/server';

import { resolveItScope } from '@/lib/auth/it-scope';
import { handleClosingCorrectionUpload } from '@/lib/store-closing-correction-http';

export async function POST(req: NextRequest) {
  const scope = await resolveItScope();
  if (!scope.ok) return NextResponse.json({ success: false, error: scope.error }, { status: scope.status });
  return handleClosingCorrectionUpload(req, '/api/ops/store-closing-correction');
}

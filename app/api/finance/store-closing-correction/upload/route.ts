// app/api/finance/store-closing-correction/upload/route.ts — proof file for a correction (Finance / IT).

import { NextRequest } from 'next/server';

import { guardApi } from '@/lib/auth/guards';
import { handleClosingCorrectionUpload } from '@/lib/store-closing-correction-http';

export async function POST(req: NextRequest) {
  const guard = await guardApi(['finance', 'it']);
  if (!guard.ok) return guard.response;
  return handleClosingCorrectionUpload(req, '/api/finance/store-closing-correction');
}

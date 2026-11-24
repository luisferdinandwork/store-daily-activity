// app/api/finance/store-closing-correction/route.ts
//
// Finance's "Koreksi Store Closing" (page: /finance/store-closing-correction).
// Same handling as IT's endpoint (/api/ops/store-closing-correction) — see
// lib/store-closing-correction-http.ts. The correction is recorded under the
// caller's own role (IT using the Finance panel is still recorded as IT).

import { NextRequest } from 'next/server';

import { guardApi } from '@/lib/auth/guards';
import { handleClosingCorrectionGet, handleClosingCorrectionPost } from '@/lib/store-closing-correction-http';

export async function GET(req: NextRequest) {
  const guard = await guardApi(['finance', 'it']);
  if (!guard.ok) return guard.response;
  return handleClosingCorrectionGet(req, '/api/finance/store-closing-correction');
}

export async function POST(req: NextRequest) {
  const guard = await guardApi(['finance', 'it']);
  if (!guard.ok) return guard.response;
  return handleClosingCorrectionPost(
    req,
    { userId: guard.user.id, role: guard.user.role === 'it' ? 'it' : 'finance' },
    '/api/finance/store-closing-correction',
  );
}

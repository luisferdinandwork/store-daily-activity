// app/api/employee/product-knowledge/route.ts
//
// GET — the visible Product Knowledge articles for the staff app, newest change first.

import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';
import { listProductKnowledge } from '@/lib/db/utils/product-knowledge';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  try {
    const items = await listProductKnowledge({ visibleOnly: true });
    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error('[GET /api/employee/product-knowledge]', error);
    return NextResponse.json({ success: false, error: 'Gagal memuat Product Knowledge.' }, { status: 500 });
  }
}

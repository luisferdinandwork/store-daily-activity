// app/api/employee/product-knowledge/[id]/route.ts
//
// GET — one visible Product Knowledge article (a hidden one answers 404).

import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';
import { getProductKnowledge } from '@/lib/db/utils/product-knowledge';
import { parsePkId } from '@/lib/product-knowledge-http';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const id = parsePkId((await params).id);
  if (!id) return NextResponse.json({ success: false, error: 'Artikel tidak ditemukan.' }, { status: 404 });

  try {
    const item = await getProductKnowledge(id, { visibleOnly: true });
    if (!item) return NextResponse.json({ success: false, error: 'Artikel tidak ditemukan.' }, { status: 404 });
    return NextResponse.json({ success: true, item });
  } catch (error) {
    console.error('[GET /api/employee/product-knowledge/:id]', error);
    return NextResponse.json({ success: false, error: 'Gagal memuat artikel.' }, { status: 500 });
  }
}

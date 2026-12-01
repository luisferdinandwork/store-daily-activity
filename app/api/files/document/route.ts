// app/api/files/document/route.ts
//
// GET ?url=<storage URL> → the file's bytes, from our own origin.
//
// The in-app PDF (pdf.js) and Excel viewers (components/manuals/ManualPreviewOverlay.tsx)
// have to fetch() the file, and the NOS bucket sends no CORS headers — so a direct
// fetch from the browser fails ("Failed to fetch"), on localhost and in production
// alike. This route reads it server-side instead. Any signed-in user (the files are
// public-read anyway); only Knowledge Base (manuals/) and Product Knowledge
// (product-knowledge/) files, so it is not a general proxy for the bucket.

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';
import { readStorageObject } from '@/lib/storage';

const FOLDERS = ['manuals', 'product-knowledge'] as const;

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const url = req.nextUrl.searchParams.get('url') ?? '';
  if (!url) return NextResponse.json({ success: false, error: 'url is required' }, { status: 400 });

  try {
    const file = await readStorageObject(url, FOLDERS);
    if (!file) return NextResponse.json({ success: false, error: 'File tidak ditemukan.' }, { status: 404 });
    return new NextResponse(Buffer.from(file.body), {
      headers: {
        'Content-Type': file.contentType ?? 'application/octet-stream',
        'Content-Length': String(file.body.byteLength),
        'Cache-Control': 'private, max-age=600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[GET /api/files/document]', error);
    return NextResponse.json({ success: false, error: 'Gagal membuka file.' }, { status: 502 });
  }
}

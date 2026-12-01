// app/api/upload/manual/route.ts
// Saves Knowledge Manual files to Biznet NOS (S3) storage under manuals/ — any
// Ops user / IT uploads a store-operations manual (PDF/Word/Excel/image) that
// becomes visible to every employee. Same whitelist/shape as
// /api/upload/issue-ba/route.ts.
//
// Expects multipart/form-data with:
//   file — a single File
// Returns: { url: string, fileType: string }

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { uploadToStorage, storageObjectExists } from '@/lib/storage';
import { validateImageOrDocument } from '@/lib/upload-validation';

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg':  'jpg',
  'image/png':  'png',
  'image/gif':  'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15MB

function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

async function resolveFilename(prefix: string, filename: string): Promise<string> {
  const dot  = filename.lastIndexOf('.');
  const base = dot !== -1 ? filename.slice(0, dot) : filename;
  const ext  = dot !== -1 ? filename.slice(dot)    : '';

  let candidate = filename;
  let counter   = 2;

  while (await storageObjectExists(`${prefix}/${candidate}`)) {
    candidate = `${base}_${counter}${ext}`;
    counter++;
  }

  return candidate;
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Same rule as POST /api/ops/manuals (requireManualsManager): IT or any Ops user
    // (HO and Area). This route once accepted ANY signed-in user, i.e. an open write
    // into the public manuals/ folder of the bucket.
    const canManageManuals = session.user.role === 'it' || session.user.role === 'ops';
    if (!canManageManuals) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const form = await req.formData();
    const file = form.get('file') as File | null;
    const title = form.get('title') as string | null;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    if (!(file.type in MIME_EXT)) {
      return NextResponse.json(
        { error: 'Only images, PDF, Word, or Excel files are allowed.' },
        { status: 415 },
      );
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'File is too large (max 15MB).' }, { status: 413 });
    }

    // The bytes must match the declared type; extension + Content-Type come from that check.
    const buffer = Buffer.from(await file.arrayBuffer());
    const checked = validateImageOrDocument(buffer, file.type);
    if (!checked) {
      return NextResponse.json(
        { error: 'File content does not match its type.' },
        { status: 415 },
      );
    }

    const slug     = slugify(title ?? file.name.replace(/\.[^.]+$/, ''));
    const filename = await resolveFilename('manuals', `${slug}.${checked.ext}`);
    const url = await uploadToStorage(buffer, `manuals/${filename}`, checked.mime);

    return NextResponse.json({ url, fileType: checked.ext }, { status: 201 });

  } catch (err) {
    console.error('[POST /api/upload/manual]', err);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}

// app/api/ops/product-knowledge/upload/route.ts
//
// POST multipart/form-data { file, kind: 'image' | 'file' } → { success, url, fileType, name }
//
// One Product Knowledge photo (JPG / PNG / WebP — the staff app shows it inline,
// so no HEIC) or attachment (PDF / Word / Excel / image). Stored under
// product-knowledge/<yyyy-mm>/ in NOS; only the URL is saved on the article
// when Ops presses Simpan. Every Ops user (HO and Area) + IT.

import { NextResponse } from 'next/server';

import { PK_FILE_MAX_BYTES, PK_IMAGE_MAX_BYTES } from '@/lib/product-knowledge';
import { pkFail, requireProductKnowledgeManager } from '@/lib/product-knowledge-http';
import { uploadToStorage } from '@/lib/storage';
import { sniffImageOf, validateImageOrDocument } from '@/lib/upload-validation';

const DOC_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const IMAGE_EXTS = ['jpg', 'png', 'webp'];

const slug = (v: string) =>
  v
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'file';

export async function POST(req: Request) {
  const actor = await requireProductKnowledgeManager();
  if (!actor.ok) return actor.response;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return pkFail('Data tidak terbaca. Coba kirim ulang — ukuran file mungkin terlalu besar.', 400);
  }

  const kind = form.get('kind') === 'file' ? 'file' : 'image';
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return pkFail('File wajib dipilih.', 400);

  const buffer = Buffer.from(await file.arrayBuffer());
  let checked: { mime: string; ext: string } | null;

  if (kind === 'image') {
    if (file.size > PK_IMAGE_MAX_BYTES) return pkFail('Foto terlalu besar (maksimal 8 MB).', 413);
    checked = sniffImageOf(buffer, IMAGE_EXTS);
    if (!checked) return pkFail('Format foto tidak didukung. Gunakan JPG, PNG, atau WebP.', 415);
  } else {
    if (file.size > PK_FILE_MAX_BYTES) return pkFail('File terlalu besar (maksimal 15 MB).', 413);
    checked = DOC_MIMES.has(file.type)
      ? validateImageOrDocument(buffer, file.type)
      : sniffImageOf(buffer, IMAGE_EXTS);
    if (!checked) return pkFail('Hanya PDF, Word, Excel, atau gambar (JPG/PNG/WebP).', 415);
  }

  try {
    const month = new Date().toISOString().slice(0, 7);
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const url = await uploadToStorage(
      buffer,
      `product-knowledge/${month}/${slug(file.name)}_${stamp}.${checked.ext}`,
      checked.mime,
    );
    return NextResponse.json({ success: true, url, fileType: checked.ext, name: file.name }, { status: 201 });
  } catch (error) {
    console.error('[POST /api/ops/product-knowledge/upload]', error);
    return pkFail('Gagal mengunggah file. Coba lagi.', 500);
  }
}

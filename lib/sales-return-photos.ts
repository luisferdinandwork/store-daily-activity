// lib/sales-return-photos.ts
//
// Server side of the Sales Return receipt photos: check the bytes, then upload
// them to NOS under `sales-return/<storeNo>/<day>/`. Used when a return is filed
// (POST /api/employee/sales-returns) and when the store fixes one after Finance's
// Perlu Perbaikan (PATCH /api/employee/sales-returns/[id]).
//
// Every file is checked before any is uploaded, so a bad second photo can't
// leave the first orphaned in the bucket; if an upload fails, the ones that made
// it are removed again before the error is thrown.

import { deleteFromStorage, uploadToStorage } from '@/lib/storage';
import { sniffImageOf } from '@/lib/upload-validation';
import { todayJakarta } from '@/lib/finance/dates';

// JPEG / PNG / WebP only: Ops and Finance view these in desktop browsers, which
// can't show HEIC. (The staff app re-encodes whatever the phone can decode to JPEG.)
const ALLOWED_EXTS = ['jpg', 'png', 'webp'] as const;

export type ReceiptKind = 'old' | 'new';

export interface CheckedReceiptPhoto {
  kind: ReceiptKind;
  buffer: Buffer;
  ext: string;
  mime: string;
}

const slug = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/** Bytes → checked photos; extension + Content-Type come from the bytes, never the name. */
export async function checkReceiptPhotos(
  files: { kind: ReceiptKind; file: File }[],
): Promise<{ ok: true; photos: CheckedReceiptPhoto[] } | { ok: false; error: string; status: 415 }> {
  const photos: CheckedReceiptPhoto[] = [];
  for (const { kind, file } of files) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const sniffed = sniffImageOf(buffer, ALLOWED_EXTS);
    if (!sniffed) return { ok: false, error: 'Format foto tidak didukung. Gunakan JPG, PNG, atau WebP.', status: 415 };
    photos.push({ kind, buffer, ext: sniffed.ext, mime: sniffed.mime });
  }
  return { ok: true, photos };
}

/**
 * Uploads every photo in parallel; resolves to the public URL per kind. Throws
 * (after removing whatever did upload) if any upload fails.
 */
export async function uploadReceiptPhotos(
  storeNo: string,
  receiptNumber: string,
  photos: CheckedReceiptPhoto[],
): Promise<Partial<Record<ReceiptKind, string>>> {
  const folder = `sales-return/${slug(storeNo)}/${todayJakarta()}`;
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const uploaded: Partial<Record<ReceiptKind, string>> = {};

  const results = await Promise.allSettled(
    photos.map(async ({ kind, buffer, ext, mime }) => {
      uploaded[kind] = await uploadToStorage(
        buffer,
        `${folder}/${slug(receiptNumber)}_${stamp}_${kind === 'old' ? 'lama' : 'baru'}.${ext}`,
        mime,
      );
    }),
  );
  if (results.some((r) => r.status === 'rejected')) {
    await removeReceiptPhotos(Object.values(uploaded));
    throw new Error('Receipt upload failed');
  }
  return uploaded;
}

/** Best effort — a photo left behind in the bucket is not worth failing a request over. */
export async function removeReceiptPhotos(urls: (string | null | undefined)[]): Promise<void> {
  const list = urls.filter((u): u is string => Boolean(u));
  if (list.length) await deleteFromStorage(list).catch(() => {});
}

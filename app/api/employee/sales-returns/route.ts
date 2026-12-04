// app/api/employee/sales-returns/route.ts
//
// Sales Return, staff app.
//
// GET  — the home store's latest returns (newest first) + every one Finance sent
//        back to fix, each with Finance's state; the employee's own marked.
//        (Fixing one: PATCH ./[id]/route.ts.)
// POST — `newReceiptNumber`, optional `oldReceiptNumber`, `transactionDate`
//        (YYYY-MM-DD the return was done — required), and exactly one each of
//        `oldReceiptPhoto` and `newReceiptPhoto` in multipart/form-data; answers
//        with the new row's id (the app then reloads the list).
//        The filer and the upload time are never taken from the request: the user
//        is the session user, `createdAt` is the moment this handler stores the row. Photos
//        go to object storage first (all validated before any is uploaded) and the
//        row is written last; if that write fails the uploads are removed again.

import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/lib/db';
import { stores } from '@/lib/db/schema';
import { guardApi } from '@/lib/auth/guards';
import { createSalesReturn, listStoreSalesReturns } from '@/lib/db/utils/sales-returns';
import { assertStoreOperational } from '@/lib/db/utils/store-status';
import { checkReceiptPhotos, removeReceiptPhotos, uploadReceiptPhotos, type ReceiptKind } from '@/lib/sales-return-photos';
import {
  validateSalesReturnPhotos,
  validateSalesReturnReceipts,
  validateTransactionDate,
} from '@/lib/sales-returns';

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function GET() {
  const guard = await guardApi(['employee', 'it']);
  if (!guard.ok) return guard.response;

  const { homeStoreId, id } = guard.user;
  if (!homeStoreId) return NextResponse.json({ success: true, returns: [] });

  try {
    const returns = await listStoreSalesReturns(homeStoreId, id);
    return NextResponse.json({ success: true, returns });
  } catch (err) {
    console.error('[GET /api/employee/sales-returns]', err);
    return fail('Internal server error', 500);
  }
}

export async function POST(req: NextRequest) {
  const guard = await guardApi(['employee', 'it']);
  if (!guard.ok) return guard.response;

  const { id: userId, homeStoreId } = guard.user;
  if (!homeStoreId) return fail('Kamu belum terdaftar di toko mana pun.', 403);

  const inactive = await assertStoreOperational(homeStoreId);
  if (inactive) return fail(inactive, 403);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('Data tidak terbaca. Coba kirim ulang — ukuran foto mungkin terlalu besar.', 400);
  }

  const receipt = validateSalesReturnReceipts(
    String(form.get('oldReceiptNumber') ?? ''),
    String(form.get('newReceiptNumber') ?? ''),
  );
  if (!receipt.ok) return fail(receipt.error, 400);

  const transactionDate = validateTransactionDate(String(form.get('transactionDate') ?? ''));
  if (!transactionDate.ok) return fail(transactionDate.error, 400);

  const photoCheck = validateSalesReturnPhotos(form);
  if (!photoCheck.ok) return fail(photoCheck.error, photoCheck.status);
  const { files } = photoCheck;

  // Every file is checked before any is uploaded (lib/sales-return-photos.ts).
  const checked = await checkReceiptPhotos([{ kind: 'old', file: files[0] }, { kind: 'new', file: files[1] }]);
  if (!checked.ok) return fail(checked.error, checked.status);

  const [store] = await db
    .select({ storeNo: stores.storeNo })
    .from(stores)
    .where(eq(stores.id, homeStoreId))
    .limit(1);
  if (!store) return fail('Toko tidak ditemukan.', 404);

  let uploaded: Partial<Record<ReceiptKind, string>> = {};
  let saved: { id: number; createdAt: string };
  try {
    uploaded = await uploadReceiptPhotos(store.storeNo, receipt.newReceiptNumber, checked.photos);
    saved = await createSalesReturn({
      storeId: homeStoreId,
      userId,
      oldReceiptNumber: receipt.oldReceiptNumber,
      newReceiptNumber: receipt.newReceiptNumber,
      oldReceiptImageUrl: uploaded.old!,
      newReceiptImageUrl: uploaded.new!,
      transactionDate: transactionDate.value,
    });
  } catch (err) {
    console.error('[POST /api/employee/sales-returns]', err);
    // Best effort: don't leave photos behind for a row that was never written.
    await removeReceiptPhotos(Object.values(uploaded));
    return fail('Gagal menyimpan retur. Coba lagi.', 500);
  }

  return NextResponse.json({ success: true, id: saved.id, createdAt: saved.createdAt }, { status: 201 });
}

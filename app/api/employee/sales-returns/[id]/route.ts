// app/api/employee/sales-returns/[id]/route.ts
//
// PATCH — the store fixes a return Finance marked Perlu Perbaikan, and sends it
//         back for verification. Anyone of the return's store may do it (not only
//         the filer — they may have moved on). multipart/form-data:
//           newReceiptNumber (required), oldReceiptNumber (optional),
//           transactionDate (YYYY-MM-DD; an unchanged date stays valid even if old),
//           oldReceiptPhoto / newReceiptPhoto (optional — only to retake one;
//           required where the return has no photo of that kind, e.g. legacy rows).
//         New photos are uploaded first; if the row can't be saved they're removed
//         again. The photos they replace stay (Finance sees them in the history).

import { NextRequest, NextResponse } from 'next/server';

import { guardApi } from '@/lib/auth/guards';
import { getSalesReturnForFix, resubmitSalesReturn } from '@/lib/db/utils/sales-returns';
import { checkReceiptPhotos, removeReceiptPhotos, uploadReceiptPhotos, type ReceiptKind } from '@/lib/sales-return-photos';
import {
  validateFixTransactionDate,
  validateSalesReturnFixPhotos,
  validateSalesReturnReceipts,
} from '@/lib/sales-returns';

type Ctx = { params: Promise<{ id: string }> };

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const guard = await guardApi(['employee', 'it']);
  if (!guard.ok) return guard.response;
  const { id: userId, homeStoreId, role } = guard.user;
  if (!homeStoreId) return fail('Kamu belum terdaftar di toko mana pun.', 403);

  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return fail('Invalid id.', 400);

  const row = await getSalesReturnForFix(id);
  if (!row || row.storeId !== homeStoreId) return fail('Retur tidak ditemukan.', 404);
  if (row.status !== 'needs_fix') return fail('Retur ini tidak sedang menunggu perbaikan. Muat ulang halaman.', 409);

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

  const date = validateFixTransactionDate(String(form.get('transactionDate') ?? ''), row.transactionDate);
  if (!date.ok) return fail(date.error, 400);

  const photoCheck = validateSalesReturnFixPhotos(form, {
    old: Boolean(row.oldReceiptImageUrl),
    new: Boolean(row.newReceiptImageUrl),
  });
  if (!photoCheck.ok) return fail(photoCheck.error, photoCheck.status);

  const files = (['old', 'new'] as ReceiptKind[])
    .map((kind) => ({ kind, file: photoCheck.files[kind] }))
    .filter((f): f is { kind: ReceiptKind; file: File } => f.file !== null);
  const checked = await checkReceiptPhotos(files);
  if (!checked.ok) return fail(checked.error, checked.status);

  let uploaded: Partial<Record<ReceiptKind, string>> = {};
  try {
    if (checked.photos.length) uploaded = await uploadReceiptPhotos(row.storeNo, receipt.newReceiptNumber, checked.photos);
    const result = await resubmitSalesReturn({
      id,
      storeId: homeStoreId,
      actor: { userId, role },
      oldReceiptNumber: receipt.oldReceiptNumber,
      newReceiptNumber: receipt.newReceiptNumber,
      transactionDate: date.value,
      photos: uploaded,
    });
    if (!result.success) {
      await removeReceiptPhotos(Object.values(uploaded));
      return fail(result.error, result.status);
    }
    return NextResponse.json({ success: true, status: result.status });
  } catch (err) {
    console.error('[PATCH /api/employee/sales-returns/[id]]', err);
    await removeReceiptPhotos(Object.values(uploaded));
    return fail('Gagal mengirim perbaikan. Coba lagi.', 500);
  }
}

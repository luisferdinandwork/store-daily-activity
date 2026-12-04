import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseSalesReturnQuery, salesReturnPhotos, validateSalesReturnPhotos, validateSalesReturnReceipts,
  SALES_RETURN_MAX_PHOTO_BYTES, SALES_RETURN_MAX_TOTAL_BYTES, SALES_RETURN_SORT_LABELS,
  SALES_RETURN_ACTIONS, SALES_RETURN_ACTION_TARGET, SALES_RETURN_COMMENT_MAX, SALES_RETURN_STATUSES,
  reviewProblem, statusIgnoresPeriod, storeCanFix, validateFixTransactionDate, validateSalesReturnFixPhotos,
  type SalesReturnReceipts,
} from '../lib/sales-returns';

test('new receipt is required even when an old receipt was supplied', () => {
  const result = validateSalesReturnReceipts('OLD-001', '  ');
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /baru wajib/);
});

test('old receipt is optional and numbers are normalized', () => {
  assert.deepEqual(validateSalesReturnReceipts('  ', ' new-001 '), {
    ok: true, oldReceiptNumber: null, newReceiptNumber: 'NEW-001',
  });
  assert.deepEqual(validateSalesReturnReceipts('old / 001', 'new / 002'), {
    ok: true, oldReceiptNumber: 'OLD/001', newReceiptNumber: 'NEW/002',
  });
});

test('supplied old receipt and required new receipt enforce POS format and length', () => {
  for (const value of ['AB', 'A'.repeat(41), 'ABC<>', '#ABC']) {
    assert.equal(validateSalesReturnReceipts(value, 'NEW-001').ok, false);
    assert.equal(validateSalesReturnReceipts('', value).ok, false);
  }
});

const photo = (name: string, size = 4) => new File([new Uint8Array(size)], name, { type: 'image/jpeg' });
function photoForm(oldSize = 4, newSize = 4) {
  const form = new FormData();
  // Reverse multipart order on purpose: the labels must determine the saved roles.
  form.append('newReceiptPhoto', photo('new.jpg', newSize));
  form.append('oldReceiptPhoto', photo('old.jpg', oldSize));
  return form;
}

test('both photos are required and returned in old/new role order', () => {
  const result = validateSalesReturnPhotos(photoForm());
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.files.map((f) => f.name), ['old.jpg', 'new.jpg']);
  for (const field of ['oldReceiptPhoto', 'newReceiptPhoto']) {
    const form = photoForm();
    form.delete(field);
    assert.equal(validateSalesReturnPhotos(form).ok, false);
  }
});

test('duplicate, empty and string photo fields are rejected', () => {
  for (const field of ['oldReceiptPhoto', 'newReceiptPhoto']) {
    const duplicate = photoForm();
    duplicate.append(field, photo('extra.jpg'));
    assert.equal(validateSalesReturnPhotos(duplicate).ok, false);
    const empty = photoForm();
    empty.set(field, photo('empty.jpg', 0));
    assert.equal(validateSalesReturnPhotos(empty).ok, false);
    const text = photoForm();
    text.set(field, 'https://example.test/not-a-file.jpg');
    assert.equal(validateSalesReturnPhotos(text).ok, false);
  }
  const legacy = new FormData();
  legacy.append('files', photo('unlabeled.jpg'));
  assert.equal(validateSalesReturnPhotos(legacy).ok, false);
});

test('per-photo and total payload limits are enforced', () => {
  assert.equal(validateSalesReturnPhotos(photoForm(SALES_RETURN_MAX_PHOTO_BYTES, 4)).ok, true);
  assert.deepEqual(validateSalesReturnPhotos(photoForm(SALES_RETURN_MAX_PHOTO_BYTES + 1, 4)), {
    ok: false, error: 'Ukuran satu foto maksimal 5 MB.', status: 413,
  });
  assert.equal(validateSalesReturnPhotos(photoForm(SALES_RETURN_MAX_TOTAL_BYTES / 2, SALES_RETURN_MAX_TOTAL_BYTES / 2)).ok, true);
  const tooLarge = validateSalesReturnPhotos(photoForm(SALES_RETURN_MAX_PHOTO_BYTES, SALES_RETURN_MAX_PHOTO_BYTES));
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) assert.equal(tooLarge.status, 413);
});

const legacy: SalesReturnReceipts = {
  receiptNumber: 'LEGACY-001', oldReceiptNumber: null, newReceiptNumber: null,
  oldReceiptImageUrl: null, newReceiptImageUrl: null, imageUrls: ['one.jpg', 'two.jpg', 'three.jpg'],
};
test('legacy photos are preserved without inventing old/new labels', () => {
  const photos = salesReturnPhotos(legacy);
  assert.equal(photos.length, 3);
  assert.ok(photos.every((p) => p.label.includes('jenis belum tercatat')));
});
test('new submissions identify the old and new images explicitly', () => {
  assert.deepEqual(salesReturnPhotos({ ...legacy, oldReceiptImageUrl: 'old.jpg', newReceiptImageUrl: 'new.jpg' }), [
    { url: 'old.jpg', label: 'Foto struk lama' }, { url: 'new.jpg', label: 'Foto struk baru' },
  ]);
});

test('default list order is newest first', () => {
  const query = parseSalesReturnQuery(new URLSearchParams());
  assert.equal(query.ok, true);
  if (query.ok) { assert.equal(query.sort, 'date'); assert.equal(query.dir, 'desc'); }
});
test('every supported sort works in both directions with filters and pagination', () => {
  for (const sort of Object.keys(SALES_RETURN_SORT_LABELS)) for (const dir of ['asc', 'desc']) {
    const query = parseSalesReturnQuery(new URLSearchParams({ from: '2026-11-01', to: '2026-11-13', sort, dir, storeId: '1', areaId: '2', q: 'old-001', page: '2' }));
    assert.equal(query.ok, true);
    if (query.ok) {
      assert.equal(query.sort, sort); assert.equal(query.dir, dir);
      assert.equal(query.page, 2); assert.equal(query.storeId, 1); assert.equal(query.areaId, 2);
      assert.equal(query.q, 'old-001');
    }
  }
});
test('invalid sort, direction, IDs and reversed dates are rejected', () => {
  for (const params of ['sort=DROP TABLE', 'sort=toString', 'sort=__proto__', 'dir=sideways', 'areaId=-1', 'storeId=abc', 'from=2026-11-14&to=2026-11-13']) {
    assert.equal(parseSalesReturnQuery(new URLSearchParams(params)).ok, false, params);
  }
});

// ─── Finance verification ────────────────────────────────────────────────────

test('Finance can take every action except the state the return already has', () => {
  for (const current of SALES_RETURN_STATUSES) for (const action of SALES_RETURN_ACTIONS) {
    const problem = reviewProblem(current, action, 'catatan cukup panjang');
    assert.equal(problem === null, SALES_RETURN_ACTION_TARGET[action] !== current, `${current} → ${action}`);
  }
});
test('a note is required for Perlu Perbaikan and Tolak, optional for Verifikasi', () => {
  assert.equal(reviewProblem('pending', 'verify', ''), null);
  assert.match(reviewProblem('pending', 'needs_fix', 'abc') ?? '', /diperbaiki/);
  assert.match(reviewProblem('pending', 'reject', '') ?? '', /alasan/i);
  assert.equal(reviewProblem('pending', 'reject', 'Bukan struk retur'), null);
  assert.match(reviewProblem('pending', 'verify', 'x'.repeat(SALES_RETURN_COMMENT_MAX + 1)) ?? '', /maksimal/);
});
test('only a return sent back can be fixed by the store', () => {
  assert.deepEqual(SALES_RETURN_STATUSES.filter(storeCanFix), ['needs_fix']);
});
test('open work ignores the period; status query is validated', () => {
  assert.equal(statusIgnoresPeriod('pending'), true);
  assert.equal(statusIgnoresPeriod('needs_fix'), true);
  assert.equal(statusIgnoresPeriod('verified'), false);
  assert.equal(statusIgnoresPeriod(null), false);
  const ok = parseSalesReturnQuery(new URLSearchParams('status=needs_fix'));
  assert.equal(ok.ok && ok.status, 'needs_fix');
  assert.equal(parseSalesReturnQuery(new URLSearchParams('status=done')).ok, false);
});
test('a fix keeps an unchanged old transaction date, but a changed one follows the 90-day rule', () => {
  assert.deepEqual(validateFixTransactionDate('2026-01-02', '2026-01-02', '2026-12-03'), { ok: true, value: '2026-01-02' });
  assert.equal(validateFixTransactionDate('2026-01-03', '2026-01-02', '2026-12-03').ok, false);
  assert.equal(validateFixTransactionDate('2026-12-01', '2026-01-02', '2026-12-03').ok, true);
  assert.equal(validateFixTransactionDate('2026-12-04', null, '2026-12-03').ok, false);
});
test('a fix may retake either photo, and must supply one where none exists', () => {
  const none = new FormData();
  assert.deepEqual(validateSalesReturnFixPhotos(none, { old: true, new: true }), { ok: true, files: { old: null, new: null } });
  const legacyFix = validateSalesReturnFixPhotos(none, { old: false, new: false });
  assert.equal(legacyFix.ok, false);
  const one = new FormData();
  one.append('newReceiptPhoto', photo('new.jpg'));
  const r = validateSalesReturnFixPhotos(one, { old: true, new: true });
  assert.equal(r.ok && r.files.new?.name, 'new.jpg');
  assert.equal(r.ok && r.files.old, null);
  one.append('newReceiptPhoto', photo('again.jpg'));
  assert.equal(validateSalesReturnFixPhotos(one, { old: true, new: true }).ok, false);
});

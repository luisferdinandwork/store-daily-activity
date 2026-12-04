// scripts/test-sales-return-review.ts
//
// Finance verification of a sales return, end to end against the DB (staging):
// a disposable return on the IT-only test store DUMMY-001 goes
//   pending → Perlu Perbaikan → fixed by the store → pending → Terverifikasi,
// with the stale-state (409) and same-state (400) refusals, the store's list
// (canFix, the old needs_fix still listed), the history and the dashboard count.
// Everything it made (the row, its history, its notifications) is deleted at the end.
//
//   npm run test:sales-return-review            (KEEP=1 leaves the return in Perlu Perbaikan for a UI check)

import './lib/not-production';

import assert from 'node:assert/strict';
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/lib/db';
import { employeeTypes, notifications, salesReturns, stores, userRoles, users } from '@/lib/db/schema';
import {
  countSalesReturnsAwaitingFinance,
  getSalesReturnHistory,
  listStoreSalesReturns,
  resubmitSalesReturn,
  reviewSalesReturn,
} from '@/lib/db/utils/sales-returns';

const PHOTO = 'https://example.invalid/sales-return-test.jpg';

async function main() {
  const [store] = await db.select({ id: stores.id }).from(stores).where(eq(stores.storeNo, 'DUMMY-001')).limit(1);
  assert.ok(store, 'DUMMY-001 missing');
  const [staff] = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(employeeTypes, eq(employeeTypes.id, users.employeeTypeId))
    .where(and(eq(users.homeStoreId, store.id), eq(users.isActive, true)))
    .limit(1);
  assert.ok(staff, 'no active staff on DUMMY-001');
  const [finance] = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.id, users.roleId))
    .where(and(eq(userRoles.code, 'finance'), eq(users.isActive, true)))
    .limit(1);
  assert.ok(finance, 'no finance user');

  const [row] = await db
    .insert(salesReturns)
    .values({
      storeId: store.id,
      userId: staff.id,
      receiptNumber: 'TEST-SR-NEW',
      oldReceiptNumber: 'TEST-SR-OLD',
      newReceiptNumber: 'TEST-SR-NEW',
      oldReceiptImageUrl: PHOTO,
      newReceiptImageUrl: PHOTO,
      imageUrls: JSON.stringify([PHOTO, PHOTO]),
      transactionDate: '2026-12-01',
      createdAt: new Date(),
    })
    .returning({ id: salesReturns.id, status: salesReturns.financeStatus });
  const id = row.id;
  let keep = false;
  const ok = (label: string) => console.log(`  ✔ ${label}`);

  try {
    assert.equal(row.status, 'pending'); ok('a new return starts pending');
    // No session in a script → nothing is hidden, DUMMY-001 counts.
    assert.ok((await countSalesReturnsAwaitingFinance()) >= 1); ok('dashboard count includes it');

    const fin = { userId: finance.id, role: 'finance' };
    let r = await reviewSalesReturn({ id, action: 'needs_fix', comment: 'abc', expected: 'pending', actor: fin });
    assert.equal(r.success, false); ok('needs_fix without a proper note is refused');

    r = await reviewSalesReturn({ id, action: 'needs_fix', comment: 'Foto struk baru buram', expected: 'pending', actor: fin });
    assert.ok(r.success && r.status === 'needs_fix' && r.review.financeComment === 'Foto struk baru buram' && r.review.financeReviewedBy);
    ok('Perlu Perbaikan (answers the fresh review state)');

    r = await reviewSalesReturn({ id, action: 'verify', comment: '', expected: 'pending', actor: fin });
    assert.equal(!r.success && r.status, 409); ok('a stale decision is refused (409)');

    const list = await listStoreSalesReturns(store.id, staff.id);
    const mine = list.find((x) => x.id === id);
    assert.ok(mine?.canFix && mine.financeComment === 'Foto struk baru buram'); ok('the store sees it with canFix + the note');

    const otherStore = await resubmitSalesReturn({
      id, storeId: store.id + 100000, actor: { userId: staff.id, role: 'employee' },
      oldReceiptNumber: null, newReceiptNumber: 'TEST-SR-NEW2', transactionDate: '2026-12-01', photos: {},
    });
    assert.equal(!otherStore.success && otherStore.status, 404); ok('another store cannot fix it');

    const fixed = await resubmitSalesReturn({
      id, storeId: store.id, actor: { userId: staff.id, role: 'employee' },
      oldReceiptNumber: 'TEST-SR-OLD', newReceiptNumber: 'TEST-SR-NEW2', transactionDate: '2026-12-02',
      photos: { new: 'https://example.invalid/sales-return-test-2.jpg' },
    });
    assert.deepEqual(fixed, { success: true, status: 'pending' }); ok('the store fixes it → pending');

    const again = await resubmitSalesReturn({
      id, storeId: store.id, actor: { userId: staff.id, role: 'employee' },
      oldReceiptNumber: null, newReceiptNumber: 'X-1', transactionDate: '2026-12-02', photos: {},
    });
    assert.equal(!again.success && again.status, 409); ok('a second fix while pending is refused (409)');

    const [after] = await db.select().from(salesReturns).where(eq(salesReturns.id, id));
    assert.equal(after.newReceiptNumber, 'TEST-SR-NEW2');
    assert.equal(after.receiptNumber, 'TEST-SR-NEW2');
    assert.equal(after.transactionDate, '2026-12-02');
    assert.equal(after.fixCount, 1);
    assert.deepEqual(JSON.parse(after.imageUrls), [PHOTO, 'https://example.invalid/sales-return-test-2.jpg']);
    ok('numbers, date, photo and fix count saved');

    r = await reviewSalesReturn({ id, action: 'verify', comment: '', expected: 'pending', actor: fin });
    assert.ok(r.success && r.status === 'verified' && r.review.fixCount === 1); ok('Terverifikasi');
    r = await reviewSalesReturn({ id, action: 'verify', comment: '', expected: 'verified', actor: fin });
    assert.equal(!r.success && r.status, 400); ok('verifying twice is refused');

    const history = await getSalesReturnHistory(id);
    assert.deepEqual(history.map((h) => h.action), ['needs_fix', 'resubmit', 'verify']);
    assert.equal(history[1].before?.newReceiptNumber, 'TEST-SR-NEW');
    assert.deepEqual(history[1].before?.replacedPhotos, [{ kind: 'new', url: PHOTO }]);
    ok('history: needs_fix → resubmit (with what it replaced) → verify');

    if (process.env.KEEP === '1') {
      await reviewSalesReturn({ id, action: 'needs_fix', comment: 'Nomor struk lama tidak terbaca (uji UI)', expected: 'verified', actor: fin });
      keep = true;
      console.log(`\nKEEP=1: return #${id} left in Perlu Perbaikan on DUMMY-001 — delete it when done.`);
    }
  } finally {
    if (!keep) {
      await db.delete(notifications).where(and(eq(notifications.relatedType, 'sales_return'), inArray(notifications.relatedId, [id])));
      await db.delete(salesReturns).where(eq(salesReturns.id, id)); // history cascades
      console.log(`\ncleaned up return #${id}`);
    }
  }
  console.log('\nall sales return review checks passed');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

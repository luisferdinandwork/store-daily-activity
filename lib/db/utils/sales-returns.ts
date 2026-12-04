// lib/db/utils/sales-returns.ts
//
// Data behind Sales Return: an employee files a receipt (createSalesReturn), the
// staff app lists the store's latest (listStoreSalesReturns), Ops / Finance
// browse them across stores (getSalesReturns), Finance decides on each
// (reviewSalesReturn: verify / needs_fix / reject) and the store fixes one sent
// back (resubmitSalesReturn). Every decision and fix is kept in
// sales_return_reviews (getSalesReturnHistory). Rules: lib/sales-returns.ts.
//
// The period is a range of Jakarta calendar days. A return carries a real
// timestamp (createdAt, set at upload), so the range is converted to the UTC
// instants those Jakarta days start and end at — independent of the server's zone.

import { and, asc, desc, eq, gte, ilike, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { db } from '@/lib/db';
import {
  areas, employeeTypes, salesReturnReviews, salesReturns as sr, stores, userRoles, users,
} from '@/lib/db/schema';
import { jakartaRangeBounds, todayJakarta } from '@/lib/finance/dates';
import {
  EMPLOYEE_SALES_RETURNS_LIMIT,
  SALES_RETURN_ACTION_TARGET,
  SALES_RETURN_STATUSES,
  isSalesReturnStatus,
  parseImageUrls,
  reviewProblem,
  statusIgnoresPeriod,
  storeCanFix,
  type EmployeeSalesReturn,
  type SalesReturnAction,
  type SalesReturnHistoryEntry,
  type SalesReturnQuery,
  type SalesReturnReviewState,
  type SalesReturnRow,
  type SalesReturnStatus,
  type SalesReturnsPage,
} from '@/lib/sales-returns';
import { getHiddenStores, notHiddenArea, notHiddenStore, onlyUsersWhoSeeStore } from '@/lib/db/utils/it-only-stores';
import { createNotificationsForUsers } from '@/lib/db/utils/notifications';

/** Who made Finance's current decision. */
const reviewer = alias(users, 'sales_return_reviewer');

/** The review columns every list selects (join `reviewer` on financeReviewedBy). */
const reviewColumns = {
  financeStatus: sr.financeStatus,
  financeComment: sr.financeComment,
  financeReviewedByName: reviewer.name,
  financeReviewedAt: sr.financeReviewedAt,
  fixCount: sr.fixCount,
  resubmittedAt: sr.resubmittedAt,
};

function reviewState(r: {
  financeStatus: string;
  financeComment: string | null;
  financeReviewedByName: string | null;
  financeReviewedAt: Date | null;
  fixCount: number;
  resubmittedAt: Date | null;
}): SalesReturnReviewState {
  return {
    financeStatus: isSalesReturnStatus(r.financeStatus) ? r.financeStatus : 'pending',
    financeComment: r.financeComment,
    financeReviewedBy: r.financeReviewedByName,
    financeReviewedAt: r.financeReviewedAt ? new Date(r.financeReviewedAt).toISOString() : null,
    fixCount: r.fixCount,
    resubmittedAt: r.resubmittedAt ? new Date(r.resubmittedAt).toISOString() : null,
  };
}

export const SALES_RETURN_PAGE_SIZE = 50;

// ─── Staff app ───────────────────────────────────────────────────────────────

export async function createSalesReturn(input: {
  storeId: number;
  userId: string;
  oldReceiptNumber: string | null;
  newReceiptNumber: string;
  oldReceiptImageUrl: string;
  newReceiptImageUrl: string;
  /** YYYY-MM-DD the return was done, already validated (validateTransactionDate). */
  transactionDate: string;
}): Promise<{ id: number; createdAt: string }> {
  const createdAt = new Date();
  const [row] = await db
    .insert(sr)
    .values({
      storeId: input.storeId,
      userId: input.userId,
      receiptNumber: input.newReceiptNumber,
      oldReceiptNumber: input.oldReceiptNumber,
      newReceiptNumber: input.newReceiptNumber,
      oldReceiptImageUrl: input.oldReceiptImageUrl,
      newReceiptImageUrl: input.newReceiptImageUrl,
      imageUrls: JSON.stringify([input.oldReceiptImageUrl, input.newReceiptImageUrl]),
      transactionDate: input.transactionDate,
      createdAt,
    })
    .returning({ id: sr.id });

  return { id: row.id, createdAt: createdAt.toISOString() };
}

/**
 * The store's latest returns, newest first — the staff app's list under the form —
 * plus every return Finance sent back to fix, however old (the store must see it).
 */
export async function listStoreSalesReturns(storeId: number, userId: string): Promise<EmployeeSalesReturn[]> {
  const select = () =>
    db
      .select({
        id: sr.id,
        receiptNumber: sr.receiptNumber,
        oldReceiptNumber: sr.oldReceiptNumber,
        newReceiptNumber: sr.newReceiptNumber,
        oldReceiptImageUrl: sr.oldReceiptImageUrl,
        newReceiptImageUrl: sr.newReceiptImageUrl,
        imageUrls: sr.imageUrls,
        userId: sr.userId,
        uploadedByName: sql<string>`COALESCE(${users.name}, 'Unknown')`,
        transactionDate: sr.transactionDate,
        createdAt: sr.createdAt,
        ...reviewColumns,
      })
      .from(sr)
      .leftJoin(users, eq(users.id, sr.userId))
      .leftJoin(reviewer, eq(reviewer.id, sr.financeReviewedBy));

  const [latest, toFix] = await Promise.all([
    select().where(eq(sr.storeId, storeId)).orderBy(desc(sr.createdAt), desc(sr.id)).limit(EMPLOYEE_SALES_RETURNS_LIMIT),
    select().where(and(eq(sr.storeId, storeId), eq(sr.financeStatus, 'needs_fix'))),
  ]);
  const seen = new Set(latest.map((r) => r.id));
  const rows = [...latest, ...toFix.filter((r) => !seen.has(r.id))]
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt) || b.id - a.id);

  return rows.map((r) => {
    const review = reviewState(r);
    return {
      id: r.id,
      receiptNumber: r.receiptNumber,
      oldReceiptNumber: r.oldReceiptNumber,
      newReceiptNumber: r.newReceiptNumber,
      oldReceiptImageUrl: r.oldReceiptImageUrl,
      newReceiptImageUrl: r.newReceiptImageUrl,
      imageUrls: parseImageUrls(r.imageUrls),
      uploadedByName: r.uploadedByName,
      mine: r.userId === userId,
      canFix: storeCanFix(review.financeStatus),
      transactionDate: r.transactionDate,
      createdAt: new Date(r.createdAt).toISOString(),
      ...review,
    };
  });
}

// ─── Ops / Finance list ──────────────────────────────────────────────────────

export interface SalesReturnFilters extends Omit<SalesReturnQuery, 'areaId'> {
  /** Ops Area users are pinned to their area; HO / IT may narrow to one or pass null. */
  areaId: number | null;
  /** Areas the caller may pick from; null = every area. Fills `areas` in the page. */
  pickableAreaId?: number | null;
}

/** `%` and `_` typed by a user are literals, not wildcards. */
const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The list's WHERE. `withPeriod: false` drops from/to, `withStatus: false` drops
 * the status filter (the status counts are taken without it). Open work
 * (pending / needs_fix) is never bounded by the period.
 */
function filterCondition(
  f: SalesReturnFilters,
  { withPeriod = true, withStatus = true }: { withPeriod?: boolean; withStatus?: boolean } = {},
): SQL | undefined {
  const { start, end } = jakartaRangeBounds(f.from, f.to);
  const pattern = f.q ? `%${escapeLike(f.q)}%` : null;
  const status = withStatus ? f.status : null;
  const period = withPeriod && !statusIgnoresPeriod(status);

  return and(
    period ? gte(sr.createdAt, start) : undefined,
    period ? lt(sr.createdAt, end) : undefined,
    status ? eq(sr.financeStatus, status) : undefined,
    f.storeId != null ? eq(sr.storeId, f.storeId) : undefined,
    f.areaId != null ? eq(stores.areaId, f.areaId) : undefined,
    pattern
      ? or(
          ilike(sr.receiptNumber, pattern),
          ilike(sr.oldReceiptNumber, pattern),
          ilike(sr.newReceiptNumber, pattern),
          ilike(users.name, pattern),
          ilike(stores.name, pattern),
          ilike(stores.storeNo, pattern),
        )
      : undefined,
  );
}

export async function getSalesReturns(f: SalesReturnFilters): Promise<SalesReturnsPage> {
  // IT-only test stores (DUMMY…) are hidden from Ops HO / Finance (IT sees them).
  const hidden = await getHiddenStores();
  const where = and(filterCondition(f), notHiddenStore(sr.storeId, hidden.storeIds));

  const today = todayJakarta();
  const todayBounds = jakartaRangeBounds(today, today);

  // Every query below joins the same two tables the filters reach into
  // (spelled out each time — Drizzle's select typing doesn't survive a helper).
  // Status counts: within search / store / area; open states across every period.
  const { start, end } = jakartaRangeBounds(f.from, f.to);
  const inPeriod = sql`${sr.createdAt} >= ${start} AND ${sr.createdAt} < ${end}`;
  const countsWhere = and(filterCondition(f, { withPeriod: false, withStatus: false }), notHiddenStore(sr.storeId, hidden.storeIds));

  const [[agg], [todayRow], [top], storeOptions, areaOptions, [counts]] = await Promise.all([
    db
      .select({
        count: sql<number>`COUNT(*)::int`,
        stores: sql<number>`COUNT(DISTINCT ${sr.storeId})::int`,
        employees: sql<number>`COUNT(DISTINCT ${sr.userId})::int`,
      })
      .from(sr)
      .innerJoin(stores, eq(stores.id, sr.storeId))
      .leftJoin(users, eq(users.id, sr.userId))
      .where(where),
    db
      .select({ n: sql<number>`COUNT(*)::int` })
      .from(sr)
      .innerJoin(stores, eq(stores.id, sr.storeId))
      .leftJoin(users, eq(users.id, sr.userId))
      .where(and(where, gte(sr.createdAt, todayBounds.start), lt(sr.createdAt, todayBounds.end))),
    db
      .select({ storeNo: stores.storeNo, count: sql<number>`COUNT(*)::int` })
      .from(sr)
      .innerJoin(stores, eq(stores.id, sr.storeId))
      .leftJoin(users, eq(users.id, sr.userId))
      .where(where)
      .groupBy(stores.storeNo)
      .orderBy(sql`COUNT(*) DESC`, stores.storeNo)
      .limit(1),
    db
      .select({ id: stores.id, areaId: stores.areaId, storeNo: stores.storeNo, name: stores.name })
      .from(stores)
      .where(and(
        f.pickableAreaId != null ? eq(stores.areaId, f.pickableAreaId) : undefined,
        notHiddenStore(stores.id, hidden.storeIds),
      ))
      .orderBy(stores.storeNo),
    db
      .select({ id: areas.id, name: areas.name })
      .from(areas)
      .where(and(
        f.pickableAreaId != null ? eq(areas.id, f.pickableAreaId) : undefined,
        notHiddenArea(areas.id, hidden.areaIds),
      ))
      .orderBy(areas.name),
    db
      .select({
        pending: sql<number>`COUNT(*) FILTER (WHERE ${sr.financeStatus} = 'pending')::int`,
        needs_fix: sql<number>`COUNT(*) FILTER (WHERE ${sr.financeStatus} = 'needs_fix')::int`,
        verified: sql<number>`COUNT(*) FILTER (WHERE ${sr.financeStatus} = 'verified' AND ${inPeriod})::int`,
        rejected: sql<number>`COUNT(*) FILTER (WHERE ${sr.financeStatus} = 'rejected' AND ${inPeriod})::int`,
      })
      .from(sr)
      .innerJoin(stores, eq(stores.id, sr.storeId))
      .leftJoin(users, eq(users.id, sr.userId))
      .where(countsWhere),
  ]);

  const matching = agg?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(matching / SALES_RETURN_PAGE_SIZE));
  const page = Math.min(Math.max(1, f.page), totalPages);
  const sortColumn = {
    date: sr.createdAt,
    transaction: sr.transactionDate,
    store: stores.name,
    newReceipt: sr.newReceiptNumber,
    oldReceipt: sr.oldReceiptNumber,
    uploader: users.name,
  }[f.sort];
  const sortOrder = f.dir === 'asc' ? asc(sortColumn) : desc(sortColumn);

  const rows: SalesReturnRow[] =
    matching === 0
      ? []
      : (
          await db
            .select({
              id: sr.id,
              storeId: sr.storeId,
              storeNo: stores.storeNo,
              storeName: stores.name,
              areaId: stores.areaId,
              receiptNumber: sr.receiptNumber,
              oldReceiptNumber: sr.oldReceiptNumber,
              newReceiptNumber: sr.newReceiptNumber,
              oldReceiptImageUrl: sr.oldReceiptImageUrl,
              newReceiptImageUrl: sr.newReceiptImageUrl,
              imageUrls: sr.imageUrls,
              uploadedBy: sql<string>`COALESCE(${users.name}, 'Unknown')`,
              transactionDate: sr.transactionDate,
              createdAt: sr.createdAt,
              ...reviewColumns,
            })
            .from(sr)
            .innerJoin(stores, eq(stores.id, sr.storeId))
            .leftJoin(users, eq(users.id, sr.userId))
            .leftJoin(reviewer, eq(reviewer.id, sr.financeReviewedBy))
            .where(where)
            .orderBy(sql`${sortOrder} NULLS LAST`, f.dir === 'asc' ? asc(sr.id) : desc(sr.id))
            .limit(SALES_RETURN_PAGE_SIZE)
            .offset((page - 1) * SALES_RETURN_PAGE_SIZE)
        ).map((r) => ({
          id: r.id,
          storeId: r.storeId,
          storeNo: r.storeNo,
          storeName: r.storeName,
          areaName: areaOptions.find((a) => a.id === r.areaId)?.name ?? '',
          receiptNumber: r.receiptNumber,
          oldReceiptNumber: r.oldReceiptNumber,
          newReceiptNumber: r.newReceiptNumber,
          oldReceiptImageUrl: r.oldReceiptImageUrl,
          newReceiptImageUrl: r.newReceiptImageUrl,
          imageUrls: parseImageUrls(r.imageUrls),
          uploadedBy: r.uploadedBy,
          transactionDate: r.transactionDate,
          createdAt: new Date(r.createdAt).toISOString(),
          ...reviewState(r),
        }));

  return {
    from: f.from,
    to: f.to,
    rows,
    summary: {
      count: matching,
      stores: agg?.stores ?? 0,
      employees: agg?.employees ?? 0,
      today: todayRow?.n ?? 0,
      topStore: top ? { storeNo: top.storeNo, count: top.count } : null,
      statusCounts: Object.fromEntries(
        SALES_RETURN_STATUSES.map((st) => [st, counts?.[st] ?? 0]),
      ) as Record<SalesReturnStatus, number>,
    },
    stores: storeOptions,
    areas: areaOptions,
    matching,
    page,
    pageSize: SALES_RETURN_PAGE_SIZE,
    totalPages,
  };
}

// ─── Finance verification ────────────────────────────────────────────────────

export type SalesReturnWriteResult =
  | { success: true; status: SalesReturnStatus }
  | { success: false; error: string; status: 400 | 403 | 404 | 409 };

/** Finance's decision went through: the return's review state as it now is. */
export type SalesReturnReviewResult =
  | { success: true; status: SalesReturnStatus; review: SalesReturnReviewState }
  | { success: false; error: string; status: 400 | 403 | 404 | 409 };

/**
 * Finance (or IT) decides on one return. `expected` = the state the reviewer saw;
 * if someone changed it meanwhile (another reviewer, or the store's fix) → 409.
 * The store is told on needs_fix / reject (the filer + the store's PIC 1).
 */
export async function reviewSalesReturn(input: {
  id: number;
  action: SalesReturnAction;
  comment: string;
  expected: SalesReturnStatus;
  actor: { userId: string; role: string };
}): Promise<SalesReturnReviewResult> {
  const comment = input.comment.trim();
  const [row] = await db
    .select({ id: sr.id, storeId: sr.storeId, userId: sr.userId, status: sr.financeStatus,
      receipt: sr.newReceiptNumber, legacyReceipt: sr.receiptNumber, storeName: stores.name })
    .from(sr)
    .innerJoin(stores, eq(stores.id, sr.storeId))
    .where(eq(sr.id, input.id))
    .limit(1);
  if (!row) return { success: false, error: 'Retur tidak ditemukan.', status: 404 };
  // IT-only test stores stay invisible to Finance here too.
  const hidden = await getHiddenStores();
  if (hidden.storeIds.includes(row.storeId)) return { success: false, error: 'Retur tidak ditemukan.', status: 404 };

  const current = isSalesReturnStatus(row.status) ? row.status : 'pending';
  if (current !== input.expected) {
    return { success: false, error: 'Status retur ini sudah berubah. Muat ulang lalu cek lagi.', status: 409 };
  }
  const problem = reviewProblem(current, input.action, comment);
  if (problem) return { success: false, error: problem, status: 400 };

  const target = SALES_RETURN_ACTION_TARGET[input.action];
  const now = new Date();
  const changed = await db.transaction(async (tx) => {
    const updated = await tx
      .update(sr)
      .set({
        financeStatus: target,
        financeComment: comment || null,
        financeReviewedBy: input.actor.userId,
        financeReviewedAt: now,
      })
      .where(and(eq(sr.id, row.id), eq(sr.financeStatus, current)))
      .returning({ id: sr.id });
    if (!updated.length) return false;
    await tx.insert(salesReturnReviews).values({
      salesReturnId: row.id,
      action: input.action,
      comment: comment || null,
      userId: input.actor.userId,
      role: input.actor.role,
      createdAt: now,
    });
    return true;
  });
  if (!changed) return { success: false, error: 'Status retur ini sudah berubah. Muat ulang lalu cek lagi.', status: 409 };

  if (input.action !== 'verify') {
    const receipt = row.receipt ?? row.legacyReceipt;
    await createNotificationsForUsers(await storeFixRecipients(row.storeId, row.userId), {
      type: input.action === 'needs_fix' ? 'sales_return_needs_fix' : 'sales_return_rejected',
      title: input.action === 'needs_fix'
        ? `Sales return ${receipt} perlu diperbaiki`
        : `Sales return ${receipt} ditolak Finance`,
      body: input.action === 'needs_fix'
        ? `Finance: ${comment}. Buka Sales Return, perbaiki, lalu kirim ulang.`
        : `Alasan Finance: ${comment}`,
      link: '/employee/sales-returns',
      relatedType: 'sales_return',
      relatedId: row.id,
    }).catch((err) => console.error('[reviewSalesReturn] notify', err));
  }

  const [fresh] = await db
    .select(reviewColumns)
    .from(sr)
    .leftJoin(reviewer, eq(reviewer.id, sr.financeReviewedBy))
    .where(eq(sr.id, row.id));
  return { success: true, status: target, review: reviewState(fresh) };
}

/** The filer (if still active and still at that store) + the store's active PIC 1s. */
async function storeFixRecipients(storeId: number, filerId: string): Promise<string[]> {
  const rows = await db
    .select({ id: users.id, type: employeeTypes.code })
    .from(users)
    .leftJoin(employeeTypes, eq(employeeTypes.id, users.employeeTypeId))
    .where(and(eq(users.homeStoreId, storeId), eq(users.isActive, true)));
  const ids = rows.filter((r) => r.type === 'pic_1' || r.id === filerId).map((r) => r.id);
  return [...new Set(ids)];
}

async function financeRecipients(storeId: number): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.id, users.roleId))
    .where(and(eq(userRoles.code, 'finance'), eq(users.isActive, true)));
  return onlyUsersWhoSeeStore(rows.map((r) => r.id), storeId);
}

/** What the store's fix reads first (route side: which photos are required). */
export async function getSalesReturnForFix(id: number) {
  const [row] = await db
    .select({
      id: sr.id,
      storeId: sr.storeId,
      storeNo: stores.storeNo,
      storeName: stores.name,
      status: sr.financeStatus,
      oldReceiptNumber: sr.oldReceiptNumber,
      newReceiptNumber: sr.newReceiptNumber,
      oldReceiptImageUrl: sr.oldReceiptImageUrl,
      newReceiptImageUrl: sr.newReceiptImageUrl,
      transactionDate: sr.transactionDate,
    })
    .from(sr)
    .innerJoin(stores, eq(stores.id, sr.storeId))
    .where(eq(sr.id, id))
    .limit(1);
  return row ?? null;
}

/**
 * The store sends a return back after Perlu Perbaikan: new numbers / date, and
 * any photo it retook (already uploaded by the route). Only while needs_fix;
 * goes back to pending, Finance is told. A replaced photo stays in storage and
 * in the history entry — it is what Finance asked to have changed.
 */
export async function resubmitSalesReturn(input: {
  id: number;
  storeId: number;
  actor: { userId: string; role: string };
  oldReceiptNumber: string | null;
  newReceiptNumber: string;
  transactionDate: string;
  photos: Partial<Record<'old' | 'new', string>>;
}): Promise<SalesReturnWriteResult> {
  const row = await getSalesReturnForFix(input.id);
  if (!row || row.storeId !== input.storeId) return { success: false, error: 'Retur tidak ditemukan.', status: 404 };
  if (row.status !== 'needs_fix') {
    return { success: false, error: 'Retur ini tidak sedang menunggu perbaikan. Muat ulang halaman.', status: 409 };
  }

  const oldUrl = input.photos.old ?? row.oldReceiptImageUrl;
  const newUrl = input.photos.new ?? row.newReceiptImageUrl;
  if (!oldUrl || !newUrl) return { success: false, error: 'Foto struk lama dan baru wajib ada.', status: 400 };

  const replacedPhotos = (['old', 'new'] as const)
    .filter((k) => input.photos[k])
    .map((kind) => ({ kind, url: kind === 'old' ? row.oldReceiptImageUrl : row.newReceiptImageUrl }))
    .filter((p): p is { kind: 'old' | 'new'; url: string } => Boolean(p.url));

  const now = new Date();
  const changed = await db.transaction(async (tx) => {
    const updated = await tx
      .update(sr)
      .set({
        receiptNumber: input.newReceiptNumber,
        oldReceiptNumber: input.oldReceiptNumber,
        newReceiptNumber: input.newReceiptNumber,
        oldReceiptImageUrl: oldUrl,
        newReceiptImageUrl: newUrl,
        imageUrls: JSON.stringify([oldUrl, newUrl]),
        transactionDate: input.transactionDate,
        financeStatus: 'pending',
        fixCount: sql`${sr.fixCount} + 1`,
        resubmittedAt: now,
      })
      .where(and(eq(sr.id, row.id), eq(sr.financeStatus, 'needs_fix')))
      .returning({ id: sr.id });
    if (!updated.length) return false;
    await tx.insert(salesReturnReviews).values({
      salesReturnId: row.id,
      action: 'resubmit',
      userId: input.actor.userId,
      role: input.actor.role,
      before: {
        oldReceiptNumber: row.oldReceiptNumber,
        newReceiptNumber: row.newReceiptNumber,
        transactionDate: row.transactionDate,
        replacedPhotos,
      },
      createdAt: now,
    });
    return true;
  });
  if (!changed) return { success: false, error: 'Retur ini tidak sedang menunggu perbaikan. Muat ulang halaman.', status: 409 };

  await createNotificationsForUsers(await financeRecipients(row.storeId), {
    type: 'sales_return_resubmitted',
    title: 'Sales return diperbaiki toko',
    body: `${row.storeNo} · ${row.storeName}: struk ${input.newReceiptNumber} sudah diperbaiki setelah Perlu Perbaikan — menunggu verifikasi.`,
    link: '/finance/sales-returns?status=pending',
    relatedType: 'sales_return',
    relatedId: row.id,
  }).catch((err) => console.error('[resubmitSalesReturn] notify', err));

  return { success: true, status: 'pending' };
}

/** Every decision and fix of one return, oldest first. */
export async function getSalesReturnHistory(id: number): Promise<SalesReturnHistoryEntry[]> {
  const rows = await db
    .select({
      id: salesReturnReviews.id,
      action: salesReturnReviews.action,
      comment: salesReturnReviews.comment,
      by: sql<string>`COALESCE(${users.name}, 'Unknown')`,
      role: salesReturnReviews.role,
      at: salesReturnReviews.createdAt,
      before: salesReturnReviews.before,
    })
    .from(salesReturnReviews)
    .leftJoin(users, eq(users.id, salesReturnReviews.userId))
    .where(eq(salesReturnReviews.salesReturnId, id))
    .orderBy(asc(salesReturnReviews.createdAt), asc(salesReturnReviews.id));

  return rows.map((r) => {
    const before = r.before as Record<string, unknown> | null;
    return {
      id: r.id,
      action: r.action as SalesReturnHistoryEntry['action'],
      comment: r.comment,
      by: r.by,
      role: r.role,
      at: new Date(r.at).toISOString(),
      before: before
        ? {
            oldReceiptNumber: (before.oldReceiptNumber as string | null) ?? null,
            newReceiptNumber: (before.newReceiptNumber as string | null) ?? null,
            transactionDate: (before.transactionDate as string | null) ?? null,
            replacedPhotos: Array.isArray(before.replacedPhotos)
              ? (before.replacedPhotos as unknown[]).filter(
                  (p): p is { kind: 'old' | 'new'; url: string } =>
                    typeof p === 'object' && p !== null && typeof (p as { url?: unknown }).url === 'string',
                )
              : [],
          }
        : null,
    };
  });
}

/** Returns waiting on Finance (every period) — the Finance dashboard card. */
export async function countSalesReturnsAwaitingFinance(): Promise<number> {
  const hidden = await getHiddenStores();
  const [row] = await db
    .select({ n: sql<number>`COUNT(*)::int` })
    .from(sr)
    .where(and(eq(sr.financeStatus, 'pending'), notHiddenStore(sr.storeId, hidden.storeIds)));
  return row?.n ?? 0;
}


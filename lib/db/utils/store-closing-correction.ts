// lib/db/utils/store-closing-correction.ts
//
// Data behind "Koreksi Store Closing" (Finance + IT): the submitted closings of a
// period with whether each was corrected, one closing with its whole correction
// history, the correction itself, and every correction of a period ("Riwayat").
// Rules, field list and shapes: lib/store-closing-correction.ts.
//
// A correction overwrites the closing in place — store_closing_edc_entries cells
// and store_closing_tasks.op_me_voucher_amount / sales_cash_amount — and writes
// one store_closing_corrections row with the figures before and after, in one
// transaction. Only the configured bank × method cells are touched; rows of a
// bank / method that is no longer configured are left alone.
//
// Day buckets are Jakarta calendar days (lib/day-bucket.ts).

import { and, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';

import { db } from '@/lib/db';
import {
  areas,
  storeClosingCorrections,
  storeClosingEdcEntries,
  storeClosingTasks,
  stores,
  users,
  type StoreClosingTask,
} from '@/lib/db/schema';
import { jakartaDateKey, jakartaDaysRange } from '@/lib/day-bucket';
import { getHiddenStores, isStoreHidden, notHiddenStore } from '@/lib/db/utils/it-only-stores';
import { EDC_BANKS, edcCellKey, toEdcEntries, type EdcMethod } from '@/lib/store-closing-edc';
import {
  diffSnapshots,
  normalizeSnapshot,
  type ClosingCorrectionDetail,
  type ClosingSnapshot,
  type CorrectableClosing,
  type CorrectionAttachment,
  type CorrectionByLine,
  type CorrectionHistoryRow,
  type CorrectionRecord,
  type CorrectionRole,
  type CorrectionStoreOption,
} from '@/lib/store-closing-correction';

/** Submitted closings: posted, or held (statement On Hold). */
const submittedWhere = or(
  eq(storeClosingTasks.status, 'completed'),
  and(eq(storeClosingTasks.isOnHold, true), eq(storeClosingTasks.status, 'pending')),
);

const money = (v: string | number | null | undefined): number | null =>
  v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

const byStoreThenDate = (a: CorrectableClosing, b: CorrectableClosing) =>
  b.date.localeCompare(a.date) || a.storeNo.localeCompare(b.storeNo, undefined, { numeric: true });

async function snapshotsOf(tasks: Pick<StoreClosingTask, 'id' | 'opMeVoucherAmount' | 'salesCashAmount'>[]) {
  const ids = tasks.map((t) => t.id);
  const cells = ids.length
    ? await db
        .select({
          taskId: storeClosingEdcEntries.taskId,
          bank: storeClosingEdcEntries.bank,
          method: storeClosingEdcEntries.method,
          amount: storeClosingEdcEntries.amount,
        })
        .from(storeClosingEdcEntries)
        .where(inArray(storeClosingEdcEntries.taskId, ids))
    : [];
  const byTask = new Map<number, typeof cells>();
  for (const c of cells) byTask.set(c.taskId, [...(byTask.get(c.taskId) ?? []), c]);

  return new Map(
    tasks.map((t) => [
      t.id,
      normalizeSnapshot({
        entries: toEdcEntries(byTask.get(t.id) ?? []),
        opMeVoucher: money(t.opMeVoucherAmount),
        salesCash: money(t.salesCashAmount),
      }),
    ]),
  );
}

/** Count + newest correction per task. */
async function correctionSummaries(taskIds: number[]) {
  const out = new Map<number, { count: number; last: CorrectionByLine }>();
  if (taskIds.length === 0) return out;
  const rows = await db
    .select({
      taskId: storeClosingCorrections.taskId,
      at: storeClosingCorrections.createdAt,
      role: storeClosingCorrections.correctedRole,
      byName: sql<string>`COALESCE(${users.name}, 'Unknown')`,
    })
    .from(storeClosingCorrections)
    .leftJoin(users, eq(users.id, storeClosingCorrections.correctedBy))
    .where(inArray(storeClosingCorrections.taskId, taskIds))
    .orderBy(desc(storeClosingCorrections.createdAt), desc(storeClosingCorrections.id));
  for (const r of rows) {
    const seen = out.get(r.taskId);
    if (seen) seen.count += 1;
    else out.set(r.taskId, { count: 1, last: { at: r.at.toISOString(), byName: r.byName, role: r.role } });
  }
  return out;
}

/** Count + last correction for the Store Closing review's rows. */
export async function getCorrectionMarks(taskIds: number[]) {
  return correctionSummaries([...new Set(taskIds)]);
}

type TaskWithStore = {
  task: StoreClosingTask;
  storeNo: string;
  storeName: string;
  areaName: string;
  submittedByName: string | null;
};

async function toClosings(rows: TaskWithStore[]): Promise<CorrectableClosing[]> {
  const [snaps, marks] = await Promise.all([
    snapshotsOf(rows.map((r) => r.task)),
    correctionSummaries(rows.map((r) => r.task.id)),
  ]);
  return rows.map(({ task, storeNo, storeName, areaName, submittedByName }) => ({
    taskId: task.id,
    date: jakartaDateKey(task.date),
    storeId: task.storeId,
    storeNo,
    storeName,
    areaName,
    statement: task.status === 'completed' ? 'posted' : 'on_hold',
    submittedBy: submittedByName,
    current: snaps.get(task.id)!,
    correctionCount: marks.get(task.id)?.count ?? 0,
    lastCorrection: marks.get(task.id)?.last ?? null,
  }));
}

function selectTasks() {
  return db
    .select({
      task: storeClosingTasks,
      storeNo: stores.storeNo,
      storeName: stores.name,
      areaName: sql<string>`COALESCE(${areas.name}, '')`,
      submittedByName: users.name,
    })
    .from(storeClosingTasks)
    .innerJoin(stores, eq(stores.id, storeClosingTasks.storeId))
    .leftJoin(areas, eq(areas.id, stores.areaId))
    .leftJoin(
      users,
      eq(users.id, sql`COALESCE(${storeClosingTasks.completedBy}, ${storeClosingTasks.heldBy}, ${storeClosingTasks.userId})`),
    );
}

// ─── List ────────────────────────────────────────────────────────────────────

export async function listCorrectableClosings(f: {
  from: string;
  to: string;
  storeId: number | null;
}): Promise<CorrectableClosing[]> {
  const hidden = await getHiddenStores();
  const { start, end } = jakartaDaysRange(f.from, f.to);
  const rows = await selectTasks().where(and(
    gte(storeClosingTasks.date, start),
    lt(storeClosingTasks.date, end),
    submittedWhere,
    f.storeId != null ? eq(storeClosingTasks.storeId, f.storeId) : undefined,
    notHiddenStore(storeClosingTasks.storeId, hidden.storeIds),
  ));
  return (await toClosings(rows)).sort(byStoreThenDate);
}

export async function listCorrectionStores(): Promise<CorrectionStoreOption[]> {
  const hidden = await getHiddenStores();
  return db
    .select({ id: stores.id, storeNo: stores.storeNo, name: stores.name })
    .from(stores)
    .where(notHiddenStore(stores.id, hidden.storeIds))
    .orderBy(stores.storeNo);
}

// ─── One closing ─────────────────────────────────────────────────────────────

function toRecord(r: {
  id: number;
  reason: string;
  before: ClosingSnapshot;
  after: ClosingSnapshot;
  attachments: CorrectionAttachment[];
  createdAt: Date;
  byName: string;
  role: CorrectionRole;
}): CorrectionRecord {
  const before = normalizeSnapshot(r.before);
  const after = normalizeSnapshot(r.after);
  return {
    id: r.id,
    reason: r.reason,
    before,
    after,
    changes: diffSnapshots(before, after),
    attachments: r.attachments ?? [],
    at: r.createdAt.toISOString(),
    byName: r.byName,
    role: r.role,
  };
}

const correctionColumns = {
  id: storeClosingCorrections.id,
  taskId: storeClosingCorrections.taskId,
  reason: storeClosingCorrections.reason,
  before: storeClosingCorrections.before,
  after: storeClosingCorrections.after,
  attachments: storeClosingCorrections.attachments,
  createdAt: storeClosingCorrections.createdAt,
  role: storeClosingCorrections.correctedRole,
  byName: sql<string>`COALESCE(${users.name}, 'Unknown')`,
};

/** null = no such submitted closing, or the viewer may not see its store. */
export async function getClosingCorrectionDetail(taskId: number): Promise<ClosingCorrectionDetail | null> {
  const [row] = await selectTasks().where(and(eq(storeClosingTasks.id, taskId), submittedWhere)).limit(1);
  if (!row || (await isStoreHidden(row.task.storeId))) return null;

  const [[closing], history] = await Promise.all([
    toClosings([row]),
    db
      .select(correctionColumns)
      .from(storeClosingCorrections)
      .leftJoin(users, eq(users.id, storeClosingCorrections.correctedBy))
      .where(eq(storeClosingCorrections.taskId, taskId))
      .orderBy(desc(storeClosingCorrections.createdAt), desc(storeClosingCorrections.id)),
  ]);
  const corrections = history.map(toRecord);

  return {
    ...closing,
    version: row.task.updatedAt.toISOString(),
    zReportPhoto: row.task.eodEdcSettlementPhoto,
    indodanaPhoto: row.task.indodanaDashboardPhoto,
    original: corrections.length ? corrections[corrections.length - 1].before : closing.current,
    corrections,
  };
}

// ─── Correct ─────────────────────────────────────────────────────────────────

export type ApplyCorrectionResult =
  | { success: true; data: ClosingCorrectionDetail }
  | { success: false; error: string; status: number };

export async function applyClosingCorrection(input: {
  taskId: number;
  after: ClosingSnapshot;
  reason: string;
  attachments: CorrectionAttachment[];
  /** `version` from the detail the form was opened on. */
  version: string;
  userId: string;
  role: CorrectionRole;
}): Promise<ApplyCorrectionResult> {
  const [probe] = await db
    .select({ storeId: storeClosingTasks.storeId })
    .from(storeClosingTasks)
    .where(eq(storeClosingTasks.id, input.taskId))
    .limit(1);
  if (!probe || (await isStoreHidden(probe.storeId))) {
    return { success: false, error: 'Store Closing tidak ditemukan.', status: 404 };
  }

  const after = normalizeSnapshot(input.after);

  type Outcome = { ok: true } | { ok: false; error: string; status: number };
  const outcome = await db.transaction(async (trx): Promise<Outcome> => {
    const [task] = await trx
      .select()
      .from(storeClosingTasks)
      .where(and(eq(storeClosingTasks.id, input.taskId), submittedWhere))
      .for('update')
      .limit(1);
    if (!task) return { ok: false, error: 'Hanya Store Closing yang sudah disubmit yang bisa dikoreksi.', status: 409 };
    if (task.updatedAt.toISOString() !== input.version) {
      return { ok: false, error: 'Store Closing ini baru saja diubah orang lain. Buka ulang lalu koreksi lagi.', status: 409 };
    }

    const cells = await trx
      .select({ bank: storeClosingEdcEntries.bank, method: storeClosingEdcEntries.method, amount: storeClosingEdcEntries.amount })
      .from(storeClosingEdcEntries)
      .where(eq(storeClosingEdcEntries.taskId, task.id));
    const before = normalizeSnapshot({
      entries: toEdcEntries(cells),
      opMeVoucher: money(task.opMeVoucherAmount),
      salesCash: money(task.salesCashAmount),
    });
    if (diffSnapshots(before, after).length === 0) {
      return { ok: false, error: 'Tidak ada angka yang berubah.', status: 400 };
    }

    const now = new Date();
    const wanted = new Map(after.entries.map((e) => [edcCellKey(e.bank, e.method), e.amount]));
    for (const bank of EDC_BANKS) {
      for (const method of bank.methods as readonly EdcMethod[]) {
        const amount = wanted.get(edcCellKey(bank.code, method));
        const cell = and(
          eq(storeClosingEdcEntries.taskId, task.id),
          eq(storeClosingEdcEntries.bank, bank.code),
          eq(storeClosingEdcEntries.method, method),
        );
        if (amount === undefined) {
          await trx.delete(storeClosingEdcEntries).where(cell);
        } else {
          await trx
            .insert(storeClosingEdcEntries)
            .values({ taskId: task.id, bank: bank.code, method, amount: String(amount), createdAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: [storeClosingEdcEntries.taskId, storeClosingEdcEntries.bank, storeClosingEdcEntries.method],
              set: { amount: String(amount), updatedAt: now },
            });
        }
      }
    }

    await trx
      .update(storeClosingTasks)
      .set({
        opMeVoucherAmount: after.opMeVoucher == null ? null : String(after.opMeVoucher),
        salesCashAmount: after.salesCash == null ? null : String(after.salesCash),
        updatedAt: now,
      })
      .where(eq(storeClosingTasks.id, task.id));

    await trx.insert(storeClosingCorrections).values({
      taskId: task.id,
      storeId: task.storeId,
      date: task.date,
      reason: input.reason.trim(),
      before,
      after,
      attachments: input.attachments,
      correctedBy: input.userId,
      correctedRole: input.role,
      createdAt: now,
    });
    return { ok: true };
  });

  if (!outcome.ok) return { success: false, error: outcome.error, status: outcome.status };

  const detail = await getClosingCorrectionDetail(input.taskId);
  if (!detail) return { success: false, error: 'Store Closing tidak ditemukan.', status: 404 };
  return { success: true, data: detail };
}

// ─── Riwayat ─────────────────────────────────────────────────────────────────

export const HISTORY_MAX_ROWS = 2000;

/** Every correction made in [from, to] (Jakarta days, by when it was made), newest first. */
export async function listCorrectionHistory(f: { from: string; to: string; storeId: number | null }): Promise<CorrectionHistoryRow[]> {
  const hidden = await getHiddenStores();
  const { start, end } = jakartaDaysRange(f.from, f.to);
  const rows = await db
    .select({
      ...correctionColumns,
      date: storeClosingCorrections.date,
      storeId: storeClosingCorrections.storeId,
      storeNo: stores.storeNo,
      storeName: stores.name,
      areaName: sql<string>`COALESCE(${areas.name}, '')`,
    })
    .from(storeClosingCorrections)
    .innerJoin(stores, eq(stores.id, storeClosingCorrections.storeId))
    .leftJoin(areas, eq(areas.id, stores.areaId))
    .leftJoin(users, eq(users.id, storeClosingCorrections.correctedBy))
    .where(and(
      gte(storeClosingCorrections.createdAt, start),
      lt(storeClosingCorrections.createdAt, end),
      f.storeId != null ? eq(storeClosingCorrections.storeId, f.storeId) : undefined,
      notHiddenStore(storeClosingCorrections.storeId, hidden.storeIds),
    ))
    .orderBy(desc(storeClosingCorrections.createdAt), desc(storeClosingCorrections.id))
    .limit(HISTORY_MAX_ROWS);

  return rows.map((r) => ({
    ...toRecord(r),
    taskId: r.taskId,
    date: jakartaDateKey(r.date),
    storeId: r.storeId,
    storeNo: r.storeNo,
    storeName: r.storeName,
    areaName: r.areaName,
  }));
}

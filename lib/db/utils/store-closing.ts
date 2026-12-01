// lib/db/utils/store-closing.ts
// ─────────────────────────────────────────────────────────────────────────────
// Store Closing task utilities.
//
// Store Closing replaces the separate evening tasks:
//   1. EOD Z-Report       → checklist only
//   2. EDC summary        → money per bank × payment method (QRIS / Debit /
//                           Credit) + OP/ME/VOUCHER, with a dashboard photo for
//                           Indodana — lib/store-closing-edc.ts holds the rules
//   3. EDC settlement     → checklist
//   4. Evidence photo     → EOD + EDC settlement side by side
//   5. Open statement     → post statement, or on hold
//
// Step 2 (the EDC summary money) and the Indodana photo exist only while the IT
// feature switch `store_closing_update` is on (off by default). With it off the
// EDC fields of a save / submit are ignored and nothing about money is stored.
//
// The EDC amounts live in store_closing_edc_entries (one row per filled cell,
// saved with autoSaveStoreClosing and again with the submit) and
// store_closing_tasks.op_me_voucher_amount. `edcSummaryDone` is no longer a
// tick the employee sets: submit turns it on once the summary is complete.
//
// On Hold behavior:
//   • Submit with openStatementDecision = 'on_hold' needs a written reason
//     (holdReasonProblem) and — when IT has set up On Hold categories — one
//     active category (holdCategoryProblem); it then creates an Issue in Bahasa
//     from the IT-editable template (lib/db/utils/store-closing-hold.ts, IT page
//     /it/store-closing-hold; a category may carry its own description).
//   • The generated Issue is created already 'reported' (Ops + IT + Finance),
//     the whole store sees it and can mark it solved (computeIssuePermissionFlags).
//   • The Store Closing row stays with status = 'pending' and isOnHold=true;
//     the picked category is kept on the row (id + a name snapshot).
//   • Future days still generate their own Store Closing rows.
//   • When the linked issue is resolved, syncResolvedStoreClosingHoldsForStores()
//     reopens only that held task so the current employee can finish it.
// ─────────────────────────────────────────────────────────────────────────────

import {
  HOLD_NO_CATEGORY_LABEL,
  buildHoldIssueText,
  holdCategoryProblem,
  holdReasonProblem,
} from '@/lib/store-closing-hold';
import {
  getHoldCategory,
  getHoldTemplate,
  listActiveHoldCategories,
} from '@/lib/db/utils/store-closing-hold';
import type { GeoPoint } from '@/lib/geo';
import { assertInGeofence } from '@/lib/db/utils/geofence';
import { db } from '@/lib/db';
import { judgeAttendanceRow } from '@/lib/db/utils/task-attendance-gate';
import { isClosingShift } from '@/lib/shift-tasks';
import { taskShiftIdFor } from '@/lib/db/utils/shift-lookup';
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import {
  attendance,
  issues,
  schedules,
  shifts,
  storeClosingEdcEntries,
  storeClosingTasks,
  stores,
  users,
  type Issue,
  type StoreClosingTask,
} from '@/lib/db/schema';
import {
  createIssueWithRoles,
  getStoreClosingHoldIssueRoleIds,
  notifyIssueEvent,
} from '@/lib/db/utils/issues';
import { isFeatureEnabled } from '@/lib/db/utils/feature-switches';
import {
  INDODANA_PHOTO_REQUIRED_MESSAGE,
  indodanaPhotoRequired,
  parseEdcAmount,
  parseEdcEntries,
  type EdcEntryInput,
  type EdcEntryLike,
} from '@/lib/store-closing-edc';
import {
  SPECIAL_ORDER_PHOTO_REQUIRED_MESSAGE,
  parseSpecialOrderPhotos,
  specialOrderPhotoRequired,
  specialOrderPhotosValue,
} from '@/lib/store-closing-special-order';

// ─── Public types ─────────────────────────────────────────────────────────────

export type TaskResult<T = void> =
  | { success: true; data: T }
  | { success: false; error: string };

export type { GeoPoint };

export const STORE_CLOSING_PHOTO_RULES = {
  eodEdcSettlement: { required: true },
  storefrontLocked: { required: true },
} as const;

export type StoreClosingOpenStatementDecision = 'post_statement' | 'on_hold';

export interface SubmitStoreClosingInput {
  taskId?: number;
  scheduleId: number;
  userId: string;
  storeId: number;
  geo: GeoPoint;
  skipGeo?: boolean;

  eodZReportDone: boolean;
  edcSettlementDone: boolean;
  edcSettlementNotes?: string;
  edcSummaryNotes?: string;

  /**
   * EDC summary: every cell the store typed in (blank cells may be omitted or
   * `amount: null`). Untrusted — checked with parseEdcEntries before use.
   */
  edcEntries: EdcEntryInput[];
  /** OP/ME/VOUCHER amount in Rupiah; null = not filled in. */
  opMeVoucherAmount: number | null;
  /** Cash sales of the day in Rupiah; null = not filled in. Next morning's Setoran picks it up. */
  salesCashAmount?: number | null;
  /** Photo of the Indodana dashboard — required once Indodana has an amount. */
  indodanaDashboardPhoto: string | null;

  /** Special Order money of the day in Rupiah; null = blank. Not behind the switch. */
  specialOrderAmount?: number | null;
  /** Special Order receipt photos — at least one once the amount is above Rp 0. Untrusted. */
  specialOrderPhotos?: string[] | null;

  /** Required evidence: photo of the Z-Report and EDC settlement together. */
  eodEdcSettlementPhoto: string | null;
  /** Required evidence: photo of the storefront locked (rolling door / pintu). */
  storefrontLockedPhoto: string | null;

  openStatementDecision: StoreClosingOpenStatementDecision;
  openStatementHoldReason?: string;
  /** The On Hold category picked from IT's list — required once IT has an active one. */
  openStatementHoldCategoryId?: number | null;
  notes?: string;
}

export interface AutoSaveStoreClosingPatch {
  eodZReportDone?: boolean;
  edcSettlementDone?: boolean;
  edcSettlementNotes?: string | null;
  /** Legacy checklist tick — only an old, still-open tab sends it. */
  edcSummaryDone?: boolean;
  edcSummaryNotes?: string | null;
  /** Cells to set (`amount: null` clears one); cells not mentioned stay as they are. */
  edcEntries?: EdcEntryInput[];
  opMeVoucherAmount?: number | null;
  salesCashAmount?: number | null;
  indodanaDashboardPhoto?: string | null;
  specialOrderAmount?: number | null;
  /** The whole list (replaces what is stored). */
  specialOrderPhotos?: string[] | null;
  eodEdcSettlementPhoto?: string | null;
  storefrontLockedPhoto?: string | null;
  openStatementDecision?: StoreClosingOpenStatementDecision | null;
  openStatementHoldReason?: string | null;
  openStatementHoldCategoryId?: number | null;
  notes?: string | null;
}

export interface AutoSaveStoreClosingInput {
  taskId: number;
  userId: string;
  patch: AutoSaveStoreClosingPatch;
}

export interface StoreClosingWithIssue {
  task: StoreClosingTask;
  issue: Issue | null;
}

// ─── Private helpers ──────────────────────────────────────────────────────────

function startOfDay(d: Date): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return r;
}

function endOfDay(d: Date): Date {
  const r = new Date(d);
  r.setHours(23, 59, 59, 999);
  return r;
}

function formatDateId(d: Date): string {
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

async function assertCheckedIn(
  scheduleId: number,
  opts?: { userId?: string; storeId?: number },
): Promise<string | null> {
  // Checked in AND not out on a break (lib/db/utils/task-attendance-gate.ts).
  const [att] = await db
    .select({ id: attendance.id, userId: attendance.userId, checkInTime: attendance.checkInTime, onBreak: attendance.onBreak })
    .from(attendance)
    .where(eq(attendance.scheduleId, scheduleId))
    .limit(1);

  const gate = await judgeAttendanceRow(att);
  if (gate.ok && (!opts?.userId || att?.userId === opts.userId)) return null;

  // Defensive fallback for shared Store Closing rows:
  // if the client accidentally sends the original shared row scheduleId (a
  // colleague's), judge the logged-in employee's own attendance for their
  // schedule at the same store today instead — their break, not the colleague's.
  if (opts?.userId && opts?.storeId && att?.userId !== opts.userId) {
    const now = new Date();

    const own = await db
      .select({ id: attendance.id, checkInTime: attendance.checkInTime, onBreak: attendance.onBreak })
      .from(attendance)
      .innerJoin(schedules, eq(schedules.id, attendance.scheduleId))
      .where(
        and(
          eq(attendance.userId, opts.userId),
          eq(attendance.storeId, opts.storeId),
          eq(schedules.isHoliday, false),
          gte(schedules.date, startOfDay(now)),
          lte(schedules.date, endOfDay(now)),
        ),
      );

    if (own.length) {
      const verdicts = await Promise.all(own.map((row) => judgeAttendanceRow(row)));
      if (verdicts.some((v) => v.ok)) return null;
      const onBreak = verdicts.find((v) => !v.ok && v.reason === 'on_break');
      const blocked = onBreak ?? verdicts[0];
      return blocked.ok ? null : blocked.message;
    }
    // No attendance of their own today: a checked-in colleague's row keeps
    // the old behaviour (allowed), anything else is refused below.
    if (gate.ok) return null;
  }

  return gate.ok ? null : gate.message;
}

async function assertCanProgressTask(
  scheduleId: number,
  storeId: number,
  geo: GeoPoint,
  skipGeo?: boolean,
  opts?: { userId?: string },
): Promise<string | null> {
  const checkInErr = await assertCheckedIn(scheduleId, {
    userId: opts?.userId,
    storeId,
  });
  if (checkInErr) return checkInErr;

  if (!skipGeo) {
    const geoErr = await assertInGeofence(storeId, geo);
    if (geoErr) return geoErr;
  }

  return null;
}

type EdcSummaryRead =
  | {
      ok: true;
      entries: EdcEntryInput[];
      opMeVoucher: number | null;
      salesCash: number | null;
    }
  | { ok: false; error: string };

/** Parses the untrusted EDC part of a submit. Every field is optional; only the format is checked. */
function readEdcSummary(
  input: Pick<SubmitStoreClosingInput, 'edcEntries' | 'opMeVoucherAmount' | 'salesCashAmount' | 'indodanaDashboardPhoto'>,
): EdcSummaryRead {
  const entries = parseEdcEntries(input.edcEntries ?? []);
  if (!entries.ok) return { ok: false, error: entries.error };

  const opMeVoucher = parseEdcAmount(input.opMeVoucherAmount);
  if (!opMeVoucher.ok) return { ok: false, error: opMeVoucher.error };

  const salesCash = parseEdcAmount(input.salesCashAmount);
  if (!salesCash.ok) return { ok: false, error: salesCash.error };

  return { ok: true, entries: entries.value, opMeVoucher: opMeVoucher.value, salesCash: salesCash.value };
}

/**
 * Sets the given cells of a task's EDC summary: a filled cell is upserted, a
 * blank one (`amount: null`) is removed. Cells that aren't mentioned are left
 * alone, and re-sending the same cells is harmless.
 */
async function applyEdcEntries(taskId: number, entries: EdcEntryInput[]): Promise<void> {
  const now = new Date();
  const filled = entries.filter((e): e is EdcEntryInput & { amount: number } => e.amount !== null);
  const cleared = entries.filter((e) => e.amount === null);

  if (filled.length) {
    await db
      .insert(storeClosingEdcEntries)
      .values(
        filled.map((e) => ({
          taskId,
          bank: e.bank,
          method: e.method,
          amount: String(e.amount),
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [storeClosingEdcEntries.taskId, storeClosingEdcEntries.bank, storeClosingEdcEntries.method],
        set: { amount: sql`excluded.amount`, updatedAt: now },
      });
  }

  if (cleared.length) {
    await db.delete(storeClosingEdcEntries).where(
      and(
        eq(storeClosingEdcEntries.taskId, taskId),
        or(
          ...cleared.map((e) =>
            and(eq(storeClosingEdcEntries.bank, e.bank), eq(storeClosingEdcEntries.method, e.method)),
          ),
        ),
      ),
    );
  }
}

function validateSubmitPayload(input: SubmitStoreClosingInput): string | null {
  // Same order as the page: Z-Report, EDC settlement, photos.
  if (!input.eodZReportDone) {
    return 'Checklist EOD Z-Report wajib diselesaikan.';
  }

  if (!input.edcSettlementDone) {
    return 'Checklist EDC settlement wajib diselesaikan.';
  }

  if (!isFilled(input.eodEdcSettlementPhoto)) {
    return 'Foto Z-Report dan EDC settlement wajib diupload.';
  }

  if (!isFilled(input.storefrontLockedPhoto)) {
    return 'Foto storefront terkunci wajib diupload.';
  }

  if (!input.openStatementDecision) {
    return 'Pilih status Open Statement: Post Statement atau On Hold.';
  }

  return null;
}

async function getShiftCode(shiftId: number): Promise<string | null> {
  const [row] = await db
    .select({ code: shifts.code })
    .from(shifts)
    .where(eq(shifts.id, shiftId))
    .limit(1);

  return row?.code ?? null;
}

async function createOpenStatementHoldIssue(input: {
  task: StoreClosingTask;
  userId: string;
  reason: string;
  /** The category picked from IT's list (null when IT has none). Its own description wins over the default. */
  category: { name: string; description: string | null } | null;
  eodEdcSettlementPhoto: string | null;
  storefrontLockedPhoto?: string | null;
}): Promise<Issue> {
  const [[store], [employee], template] = await Promise.all([
    db
      .select({ name: stores.name, storeNo: stores.storeNo })
      .from(stores)
      .where(eq(stores.id, input.task.storeId))
      .limit(1),
    db.select({ name: users.name }).from(users).where(eq(users.id, input.userId)).limit(1),
    getHoldTemplate(),
  ]);

  // Sent straight away to Ops, IT and Finance — no draft for the store to forward.
  const holdRoleIds = await getStoreClosingHoldIssueRoleIds();
  if (!holdRoleIds.length) {
    throw new Error('Tidak ada role Operation/Ops yang aktif untuk menerima issue.');
  }

  const storeName = store?.name ?? `Store #${input.task.storeId}`;
  const dateLabel = formatDateId(input.task.date);

  // Title + description come from the IT-editable template (/it/store-closing-hold).
  const { title, description } = buildHoldIssueText({
    titleTemplate: template.title,
    descriptionTemplate: template.description,
    categoryDescription: input.category?.description,
    vars: {
      store: storeName,
      storeCode: store?.storeNo ?? '',
      date: dateLabel,
      category: input.category?.name ?? HOLD_NO_CATEGORY_LABEL,
      reason: input.reason.trim() || 'Tidak ada alasan tambahan dari employee.',
      employee: employee?.name ?? '',
    },
  });

  const serialized = await createIssueWithRoles({
    title,
    description,
    userId: input.userId,
    storeId: input.task.storeId,
    assignedToRoleIds: holdRoleIds,
    status: 'reported',
    attachmentUrls: [input.eodEdcSettlementPhoto, input.storefrontLockedPhoto].filter(
      (u): u is string => typeof u === 'string' && u.length > 0,
    ),
  });

  // A failed notification must not undo the submit: the issue is already visible in each inbox.
  try {
    await notifyIssueEvent({
      issueId: Number(serialized.id),
      storeId: input.task.storeId,
      assignedRoles: serialized.assignedToRoles,
      type: 'issue_reported',
      title: input.category
        ? `Open Statement On Hold (${input.category.name}): ${storeName}`
        : `Open Statement On Hold: ${storeName}`,
      body: `Store Closing ${dateLabel} ditandai On Hold oleh employee. Issue otomatis dikirim ke Ops, Finance, dan IT.`,
      excludeUserId: input.userId,
    });
  } catch (err) {
    console.error('[createOpenStatementHoldIssue] notify failed:', err);
  }

  const [issue] = await db
    .select()
    .from(issues)
    .where(eq(issues.id, Number(serialized.id)))
    .limit(1);

  return issue;
}

// ─── Materialise / read ───────────────────────────────────────────────────────

export async function getOrCreateStoreClosingForSchedule(
  scheduleId: number,
  userId: string,
  storeId: number,
  rawShiftId: number,
  date: Date = new Date(),
): Promise<TaskResult<StoreClosingTask>> {
  // JKP shifts work their base shift's store-level row (JP → morning, JS → evening).
  const shiftId = await taskShiftIdFor(rawShiftId);
  try {
    await syncResolvedStoreClosingHoldsForStores([storeId]);

    const dayStart = startOfDay(date);
    const dayEnd = endOfDay(date);

    const [existing] = await db
      .select()
      .from(storeClosingTasks)
      .where(
        and(
          eq(storeClosingTasks.storeId, storeId),
          gte(storeClosingTasks.date, dayStart),
          lte(storeClosingTasks.date, dayEnd),
        ),
      )
      .limit(1);

    if (existing) return { success: true, data: existing };

    const [row] = await db
      .insert(storeClosingTasks)
      .values({
        scheduleId,
        userId,
        storeId,
        shiftId,
        date: dayStart,
        status: 'not_started',
        updatedAt: new Date(),
      })
      .returning();

    return { success: true, data: row };
  } catch (err) {
    return { success: false, error: `getOrCreateStoreClosingForSchedule: ${err}` };
  }
}

export async function getStoreClosingById(
  taskId: number,
): Promise<StoreClosingTask | null> {
  const [row] = await db
    .select()
    .from(storeClosingTasks)
    .where(eq(storeClosingTasks.id, taskId))
    .limit(1);

  return row ?? null;
}

export async function getStoreClosingBySchedule(
  scheduleId: number,
): Promise<StoreClosingTask | null> {
  const [row] = await db
    .select()
    .from(storeClosingTasks)
    .where(eq(storeClosingTasks.scheduleId, scheduleId))
    .orderBy(desc(storeClosingTasks.date))
    .limit(1);

  return row ?? null;
}

export async function getVisibleStoreClosingTasksForStores(
  storeIds: number[],
  date: Date = new Date(),
): Promise<StoreClosingTask[]> {
  if (!storeIds.length) return [];

  await syncResolvedStoreClosingHoldsForStores(storeIds);

  const dayStart = startOfDay(date);
  const dayEnd = endOfDay(date);

  return db
    .select()
    .from(storeClosingTasks)
    .where(
      and(
        inArray(storeClosingTasks.storeId, storeIds),
        or(
          and(
            gte(storeClosingTasks.date, dayStart),
            lte(storeClosingTasks.date, dayEnd),
          ),
          and(
            isNotNull(storeClosingTasks.holdIssueId),
            ne(storeClosingTasks.status, 'completed'),
          ),
        ),
      ),
    )
    .orderBy(desc(storeClosingTasks.date));
}

// ─── Auto-save ────────────────────────────────────────────────────────────────

export async function autoSaveStoreClosing(
  input: AutoSaveStoreClosingInput,
): Promise<TaskResult<{ saved: string[] }>> {
  try {
    const [existing] = await db
      .select({
        id: storeClosingTasks.id,
        status: storeClosingTasks.status,
        isOnHold: storeClosingTasks.isOnHold,
      })
      .from(storeClosingTasks)
      .where(eq(storeClosingTasks.id, input.taskId))
      .limit(1);

    if (!existing) return { success: false, error: 'Store Closing task not found.' };

    if (existing.status === 'completed') {
      return { success: true, data: { saved: [] } };
    }

    if (existing.isOnHold) {
      return {
        success: false,
        error: 'Task sedang On Hold. Selesaikan issue terkait terlebih dahulu.',
      };
    }

    const now = new Date();
    const update: Record<string, unknown> = { updatedAt: now };

    if ('eodZReportDone' in input.patch) {
      update.eodZReportDone = !!input.patch.eodZReportDone;
      update.eodZReportBy = input.userId;
      update.eodZReportAt = now;
    }

    if ('edcSettlementDone' in input.patch) {
      update.edcSettlementDone = !!input.patch.edcSettlementDone;
      update.edcSettlementBy = input.userId;
      update.edcSettlementAt = now;
    }

    if ('edcSettlementNotes' in input.patch) {
      update.edcSettlementNotes = input.patch.edcSettlementNotes ?? null;
    }

    // EDC summary figures. Validated before anything is written, so a bad
    // patch saves nothing; the cells go in first, then the task row below.
    // Only while the `store_closing_update` switch is on — otherwise ignored.
    let edcCells: EdcEntryInput[] | null = null;

    if (await isFeatureEnabled('store_closing_update')) {
      if ('edcSummaryDone' in input.patch) {
        update.edcSummaryDone = !!input.patch.edcSummaryDone;
        update.edcSummaryBy = input.userId;
        update.edcSummaryAt = now;
      }

      if ('edcSummaryNotes' in input.patch) {
        update.edcSummaryNotes = input.patch.edcSummaryNotes ?? null;
      }

      if ('edcEntries' in input.patch) {
        const parsed = parseEdcEntries(input.patch.edcEntries ?? []);
        if (!parsed.ok) return { success: false, error: parsed.error };
        edcCells = parsed.value;
      }

      if ('opMeVoucherAmount' in input.patch) {
        const parsed = parseEdcAmount(input.patch.opMeVoucherAmount);
        if (!parsed.ok) return { success: false, error: parsed.error };
        update.opMeVoucherAmount = parsed.value === null ? null : String(parsed.value);
      }

      if ('salesCashAmount' in input.patch) {
        const parsed = parseEdcAmount(input.patch.salesCashAmount);
        if (!parsed.ok) return { success: false, error: parsed.error };
        update.salesCashAmount = parsed.value === null ? null : String(parsed.value);
      }

      if ('indodanaDashboardPhoto' in input.patch) {
        const photo = input.patch.indodanaDashboardPhoto;
        update.indodanaDashboardPhoto = isFilled(photo) ? photo.trim() : null;
        update.indodanaDashboardPhotoAt = isFilled(photo) ? now : null;
      }

      if (
        edcCells ||
        'opMeVoucherAmount' in input.patch ||
        'salesCashAmount' in input.patch ||
        'indodanaDashboardPhoto' in input.patch
      ) {
        update.edcSummaryBy = input.userId;
        update.edcSummaryAt = now;
      }
    }

    // Special Order — always part of the closing (not behind the switch).
    if ('specialOrderAmount' in input.patch) {
      const parsed = parseEdcAmount(input.patch.specialOrderAmount);
      if (!parsed.ok) return { success: false, error: parsed.error };
      update.specialOrderAmount = parsed.value === null ? null : String(parsed.value);
    }

    if ('specialOrderPhotos' in input.patch) {
      const photos = specialOrderPhotosValue(input.patch.specialOrderPhotos);
      if (!photos.ok) return { success: false, error: photos.error };
      update.specialOrderPhotos = photos.value;
    }

    if ('specialOrderAmount' in input.patch || 'specialOrderPhotos' in input.patch) {
      update.specialOrderBy = input.userId;
      update.specialOrderAt = now;
    }

    if ('eodEdcSettlementPhoto' in input.patch) {
      update.eodEdcSettlementPhoto = input.patch.eodEdcSettlementPhoto ?? null;
      update.eodEdcSettlementPhotoBy = input.userId;
      update.eodEdcSettlementPhotoAt = now;
    }

    if ('storefrontLockedPhoto' in input.patch) {
      update.storefrontLockedPhoto = input.patch.storefrontLockedPhoto ?? null;
      update.storefrontLockedPhotoBy = input.userId;
      update.storefrontLockedPhotoAt = now;
    }

    if ('openStatementDecision' in input.patch) {
      update.openStatementDecision = input.patch.openStatementDecision ?? null;
      update.openStatementBy = input.userId;
      update.openStatementAt = now;
    }

    if ('openStatementHoldReason' in input.patch) {
      update.openStatementHoldReason = input.patch.openStatementHoldReason ?? null;
    }

    if ('openStatementHoldCategoryId' in input.patch) {
      // A category IT deleted since the page loaded is just not kept (the FK would refuse it);
      // the submit asks for a category again.
      const wanted = Number(input.patch.openStatementHoldCategoryId);
      const category = Number.isInteger(wanted) && wanted > 0 ? await getHoldCategory(wanted) : null;
      update.openStatementHoldCategoryId = category?.id ?? null;
    }

    if ('notes' in input.patch) {
      update.notes = input.patch.notes ?? null;
    }

    if (existing.status === 'not_started') {
      update.status = 'in_progress';
    }

    if (edcCells) await applyEdcEntries(existing.id, edcCells);

    await db
      .update(storeClosingTasks)
      .set(update)
      .where(eq(storeClosingTasks.id, existing.id));

    const saved = Object.keys(update).filter((k) => k !== 'updatedAt');
    if (edcCells) saved.push('edcEntries');

    return { success: true, data: { saved } };
  } catch (err) {
    return { success: false, error: `autoSaveStoreClosing: ${err}` };
  }
}

// ─── Submit ───────────────────────────────────────────────────────────────────

export async function submitStoreClosing(
  input: SubmitStoreClosingInput,
): Promise<TaskResult<StoreClosingWithIssue>> {
  try {
    const gateErr = await assertCanProgressTask(
      input.scheduleId,
      input.storeId,
      input.geo,
      input.skipGeo,
      { userId: input.userId },
    );
    if (gateErr) return { success: false, error: gateErr };

    // Switch off: the money fields are not part of a closing, whatever the client sent.
    const moneyOn = await isFeatureEnabled('store_closing_update');
    const edc = moneyOn
      ? readEdcSummary(input)
      : { ok: true as const, entries: [], opMeVoucher: null, salesCash: null };
    if (!edc.ok) return { success: false, error: edc.error };

    const validationErr = validateSubmitPayload(input);
    if (validationErr) return { success: false, error: validationErr };

    // Indodana had a transaction → its dashboard photo is a must (an On Hold report is let through,
    // it is resubmitted once the issue is solved).
    if (
      moneyOn &&
      input.openStatementDecision !== 'on_hold' &&
      !isFilled(input.indodanaDashboardPhoto) &&
      indodanaPhotoRequired(edc.entries.filter((e) => e.amount !== null) as EdcEntryLike[])
    ) {
      return { success: false, error: INDODANA_PHOTO_REQUIRED_MESSAGE };
    }

    let existing: StoreClosingTask | undefined;

    if (input.taskId) {
      existing =
        (await db
          .select()
          .from(storeClosingTasks)
          .where(eq(storeClosingTasks.id, input.taskId))
          .limit(1))[0] ?? undefined;
    }

    if (!existing) {
      existing =
        (await db
          .select()
          .from(storeClosingTasks)
          .where(eq(storeClosingTasks.scheduleId, input.scheduleId))
          .orderBy(desc(storeClosingTasks.date))
          .limit(1))[0] ?? undefined;
    }

    if (!existing) {
      const [schedule] = await db
        .select({ shiftId: schedules.shiftId, date: schedules.date })
        .from(schedules)
        .where(eq(schedules.id, input.scheduleId))
        .limit(1);

      if (!schedule) return { success: false, error: 'Schedule tidak ditemukan.' };

      const created = await getOrCreateStoreClosingForSchedule(
        input.scheduleId,
        input.userId,
        input.storeId,
        schedule.shiftId,
        schedule.date,
      );
      if (!created.success) return { success: false, error: created.error };
      existing = created.data;
    }

    if (existing.storeId !== input.storeId) {
      return { success: false, error: 'Task tidak sesuai dengan toko employee.' };
    }

    if (existing.status === 'completed') {
      return { success: false, error: 'Store Closing sudah disubmit.' };
    }

    if (existing.isOnHold) {
      return {
        success: false,
        error: 'Task masih On Hold. Tunggu issue terkait ditandai resolved terlebih dahulu.',
      };
    }

    const shiftCode = await getShiftCode(existing.shiftId);
    if (!isClosingShift(shiftCode)) {
      return {
        success: false,
        error: 'Store Closing hanya bisa disubmit pada shift evening atau full_day.',
      };
    }

    // Special Order: optional; once there is one (amount above Rp 0) its receipt photo is a must
    // — an On Hold report is let through, like Indodana. A client that sends neither field (a tab
    // opened before Special Order existed) keeps what the row already has.
    const specialOrderSent = input.specialOrderAmount !== undefined || input.specialOrderPhotos !== undefined;
    const specialOrderAmount = parseEdcAmount(
      specialOrderSent ? input.specialOrderAmount : existing.specialOrderAmount,
    );
    if (!specialOrderAmount.ok) return { success: false, error: `Special Order: ${specialOrderAmount.error}` };
    const specialOrderPhotos = specialOrderPhotosValue(
      specialOrderSent ? input.specialOrderPhotos ?? null : parseSpecialOrderPhotos(existing.specialOrderPhotos),
    );
    if (!specialOrderPhotos.ok) return { success: false, error: specialOrderPhotos.error };
    if (
      input.openStatementDecision !== 'on_hold' &&
      specialOrderPhotos.count === 0 &&
      specialOrderPhotoRequired(specialOrderAmount.value)
    ) {
      return { success: false, error: SPECIAL_ORDER_PHOTO_REQUIRED_MESSAGE };
    }

    const now = new Date();
    const sideBySidePhoto = input.eodEdcSettlementPhoto?.trim() ?? null;
    const storefrontLockedPhoto = input.storefrontLockedPhoto?.trim() ?? null;
    const indodanaPhoto = isFilled(input.indodanaDashboardPhoto) ? input.indodanaDashboardPhoto.trim() : null;
    // On Hold becomes an issue for Ops / IT / Finance, so the employee must say why — and,
    // when IT has set categories up, which kind of problem it is.
    let holdCategory: { id: number; name: string; description: string | null } | null = null;
    if (input.openStatementDecision === 'on_hold') {
      const problem = holdReasonProblem(input.openStatementHoldReason);
      if (problem) return { success: false, error: problem };

      const active = await listActiveHoldCategories();
      const categoryId = input.openStatementHoldCategoryId ?? null;
      const categoryProblem = holdCategoryProblem(categoryId, active);
      if (categoryProblem) return { success: false, error: categoryProblem };
      if (categoryId != null) {
        const row = await getHoldCategory(categoryId);
        if (row) holdCategory = { id: row.id, name: row.name, description: row.description };
      }
    }
    const holdReason = input.openStatementHoldReason?.trim() || null;

    const baseValues = {
      scheduleId: input.scheduleId,
      userId: input.userId,
      storeId: input.storeId,

      eodZReportDone: input.eodZReportDone,
      eodZReportBy: input.userId,
      eodZReportAt: now,

      edcSettlementDone: input.edcSettlementDone,
      edcSettlementNotes: input.edcSettlementNotes,
      edcSettlementBy: input.userId,
      edcSettlementAt: now,

      // Submitted (every EDC field is optional, so this just marks the summary as handed in).
      // Left out entirely while the switch is off, so a reopened closing keeps its old figures.
      ...(moneyOn
        ? {
            edcSummaryDone: true,
            edcSummaryNotes: input.edcSummaryNotes,
            edcSummaryBy: input.userId,
            edcSummaryAt: now,
            opMeVoucherAmount: edc.opMeVoucher === null ? null : String(edc.opMeVoucher),
            salesCashAmount: edc.salesCash === null ? null : String(edc.salesCash),
            indodanaDashboardPhoto: indodanaPhoto,
            indodanaDashboardPhotoAt: indodanaPhoto ? now : null,
          }
        : {}),

      ...(specialOrderSent
        ? {
            specialOrderAmount: specialOrderAmount.value === null ? null : String(specialOrderAmount.value),
            specialOrderPhotos: specialOrderPhotos.value,
            specialOrderBy: input.userId,
            specialOrderAt: now,
          }
        : {}),

      eodEdcSettlementPhoto: sideBySidePhoto,
      eodEdcSettlementPhotoBy: input.userId,
      eodEdcSettlementPhotoAt: now,

      storefrontLockedPhoto: storefrontLockedPhoto,
      storefrontLockedPhotoBy: input.userId,
      storefrontLockedPhotoAt: now,

      openStatementDecision: input.openStatementDecision,
      openStatementHoldReason: holdReason,
      // Post Statement carries no category; On Hold keeps the id and a copy of its name.
      openStatementHoldCategoryId: holdCategory?.id ?? null,
      openStatementHoldCategory: holdCategory?.name ?? null,
      openStatementBy: input.userId,
      openStatementAt: now,

      submittedLat: String(input.geo.lat),
      submittedLng: String(input.geo.lng),
      notes: input.notes,
      updatedAt: now,
    };

    // The cells go in before the row flips to completed / on hold, so a closing
    // is never completed without its figures; re-sending them is harmless.
    if (moneyOn) await applyEdcEntries(existing.id, edc.entries);

    if (input.openStatementDecision === 'on_hold') {
      // A task reopened after its hold issue was completed still points at that
      // (closed) issue. Putting it On Hold again opens a NEW issue from this
      // submission — never the completed one — and the task links to the new one.
      let reuseIssueId: number | null = null;
      if (existing.holdIssueId) {
        const [prev] = await db
          .select({ status: issues.status })
          .from(issues)
          .where(eq(issues.id, existing.holdIssueId))
          .limit(1);
        if (prev && prev.status !== 'completed') reuseIssueId = existing.holdIssueId;
      }

      const issue = reuseIssueId
        ? null
        : await createOpenStatementHoldIssue({
            task: existing,
            userId: input.userId,
            reason: input.openStatementHoldReason ?? '',
            category: holdCategory,
            eodEdcSettlementPhoto: sideBySidePhoto,
            storefrontLockedPhoto,
          });

      const [row] = await db
        .update(storeClosingTasks)
        .set({
          ...baseValues,
          status: 'pending',
          isOnHold: true,
          holdIssueId: issue?.id ?? reuseIssueId,
          heldBy: input.userId,
          heldAt: now,
          completedBy: null,
          completedByScheduleId: null,
          completedAt: null,
        })
        .where(eq(storeClosingTasks.id, existing.id))
        .returning();

      return { success: true, data: { task: row, issue } };
    }

    const [row] = await db
      .update(storeClosingTasks)
      .set({
        ...baseValues,
        status: 'completed',
        isOnHold: false,
        completedBy: input.userId,
        completedByScheduleId: input.scheduleId,
        completedAt: now,
      })
      .where(eq(storeClosingTasks.id, existing.id))
      .returning();

    return { success: true, data: { task: row, issue: null } };
  } catch (err) {
    return { success: false, error: `submitStoreClosing: ${err}` };
  }
}

// ─── Reopen held tasks after issue resolved ───────────────────────────────────

export async function syncResolvedStoreClosingHoldsForStores(
  storeIds: number[],
): Promise<TaskResult<{ reopened: number[] }>> {
  try {
    if (!storeIds.length) return { success: true, data: { reopened: [] } };

    const rows = await db
      .select({
        taskId: storeClosingTasks.id,
        issueStatus: issues.status,
      })
      .from(storeClosingTasks)
      .innerJoin(issues, eq(issues.id, storeClosingTasks.holdIssueId))
      .where(
        and(
          inArray(storeClosingTasks.storeId, storeIds),
          eq(storeClosingTasks.isOnHold, true),
          eq(storeClosingTasks.status, 'pending'),
          isNotNull(storeClosingTasks.holdIssueId),
          eq(issues.status, 'completed'),
        ),
      );

    if (!rows.length) return { success: true, data: { reopened: [] } };

    const taskIds = rows.map((r) => r.taskId);
    const now = new Date();

    await db
      .update(storeClosingTasks)
      .set({
        status: 'in_progress',
        isOnHold: false,
        openStatementDecision: null,
        holdResolvedAt: now,
        reopenedAt: now,
        updatedAt: now,
      })
      .where(inArray(storeClosingTasks.id, taskIds));

    return { success: true, data: { reopened: taskIds } };
  } catch (err) {
    return { success: false, error: `syncResolvedStoreClosingHoldsForStores: ${err}` };
  }
}

export async function reopenStoreClosingHoldForIssue(
  issueId: number,
): Promise<TaskResult<{ reopened: number[] }>> {
  try {
    const [issue] = await db
      .select({ status: issues.status })
      .from(issues)
      .where(eq(issues.id, issueId))
      .limit(1);

    if (!issue || issue.status !== 'completed') {
      return { success: true, data: { reopened: [] } };
    }

    const heldRows = await db
      .select({ id: storeClosingTasks.id })
      .from(storeClosingTasks)
      .where(
        and(
          eq(storeClosingTasks.holdIssueId, issueId),
          eq(storeClosingTasks.isOnHold, true),
          eq(storeClosingTasks.status, 'pending'),
        ),
      );

    if (!heldRows.length) return { success: true, data: { reopened: [] } };

    const now = new Date();
    const taskIds = heldRows.map((r) => r.id);

    await db
      .update(storeClosingTasks)
      .set({
        status: 'in_progress',
        isOnHold: false,
        openStatementDecision: null,
        holdResolvedAt: now,
        reopenedAt: now,
        updatedAt: now,
      })
      .where(inArray(storeClosingTasks.id, taskIds));

    return { success: true, data: { reopened: taskIds } };
  } catch (err) {
    return { success: false, error: `reopenStoreClosingHoldForIssue: ${err}` };
  }
}

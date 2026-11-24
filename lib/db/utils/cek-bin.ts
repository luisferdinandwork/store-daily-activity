// lib/db/utils/cek-bin.ts
//
// Cek Bin task row (one shared row per store/day). What was checked and what is
// wrong is NOT stored here: the staff app and the Ops task detail read it live from
// Business Central (lib/bc/bin-content-check.ts → "Hasil scan BC"). This file only
// keeps the task's lifecycle: created lazily when an employee opens it, and marked
// done (completeCekBin — no submit button, nothing to fill in) once every bin of the
// day's list has at least one check result from BC, behind the check-in / geofence gate.
import type { GeoPoint } from '@/lib/geo';
import { assertInGeofence } from '@/lib/db/utils/geofence';
import { db } from '@/lib/db';
import { taskAttendanceProblem } from '@/lib/db/utils/task-attendance-gate';
import { taskShiftIdFor } from '@/lib/db/utils/shift-lookup';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { areas, cekBinTasks, stores, type CekBinTask } from '@/lib/db/schema';
import { jakartaDateKey } from '@/lib/day-bucket';
import { getBinCheckResult } from '@/lib/bc/bin-content-check';
import { getEmployeeBinRound } from '@/lib/db/utils/bin-round';
import { binsWithoutResult, scannedBinCodes } from '@/lib/bin-round';

export type TaskResult<T = void> =
  | { success: true; data: T }
  | { success: false; error: string };

export type { GeoPoint };

export interface CompleteCekBinInput {
  scheduleId: number;
  userId: string;
  storeId: number;
  shiftId?: number;
  geo: GeoPoint;
  skipGeo?: boolean;
}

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

// Checked in AND not out on a break (lib/db/utils/task-attendance-gate.ts).
async function assertCheckedIn(scheduleId: number): Promise<string | null> {
  return taskAttendanceProblem(scheduleId);
}

async function assertCanProgressTask(
  scheduleId: number,
  storeId: number,
  geo: GeoPoint,
  skipGeo?: boolean,
): Promise<string | null> {
  const checkInErr = await assertCheckedIn(scheduleId);
  if (checkInErr) return checkInErr;

  if (!skipGeo) {
    const geoErr = await assertInGeofence(storeId, geo);
    if (geoErr) return geoErr;
  }

  return null;
}

async function findCekBinByStoreDate(storeId: number, date: Date): Promise<CekBinTask | null> {
  const [row] = await db
    .select()
    .from(cekBinTasks)
    .where(and(
      eq(cekBinTasks.storeId, storeId),
      gte(cekBinTasks.date, startOfDay(date)),
      lte(cekBinTasks.date, endOfDay(date)),
    ))
    .limit(1);

  return row ?? null;
}

export async function getOrCreateCekBinForSchedule(
  scheduleId: number,
  userId: string,
  storeId: number,
  rawShiftId: number,
  date: Date,
): Promise<TaskResult<CekBinTask>> {
  // JKP shifts work their base shift's store-level row (JP → morning, JS → evening).
  const shiftId = await taskShiftIdFor(rawShiftId);
  try {
    const day = startOfDay(date);

    let task = await findCekBinByStoreDate(storeId, day);

    if (!task) {
      const [created] = await db
        .insert(cekBinTasks)
        .values({
          scheduleId,
          userId,
          storeId,
          shiftId,
          date: day,
          status: 'not_started',
          updatedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();

      task = created ?? (await findCekBinByStoreDate(storeId, day));
    }

    if (!task) return { success: false, error: 'Gagal membuat task Cek BIN.' };

    return { success: true, data: task };
  } catch (err) {
    return { success: false, error: `getOrCreateCekBinForSchedule: ${err}` };
  }
}

/**
 * Has every bin been checked? Null = yes (or there is nothing to scan); otherwise the reason, in Indonesian.
 * The task is done when EVERY bin of the day's list (monthly bin round) has at least one check result from BC
 * (`binHasResult` in lib/bin-round.ts: the month data judged it, or BC's result of the day lists it). Judged here,
 * never from what the page says. A store with nothing to hand out (no bins in BC, the bin list unreadable, every
 * bin of the month already checked) is not held back — only a bin list that is still being read first waits.
 */
async function scanProblem(storeId: number, day: string): Promise<string | null> {
  const [store] = await db
    .select({ id: stores.id, storeNo: stores.storeNo, name: stores.name, areaId: stores.areaId, areaName: areas.name })
    .from(stores)
    .leftJoin(areas, eq(areas.id, stores.areaId))
    .where(eq(stores.id, storeId))
    .limit(1);
  if (!store) return 'Toko tidak ditemukan.';

  const round = await getEmployeeBinRound({ ...store, areaName: store.areaName ?? null }, day);
  if (round.state === 'preparing') return 'Daftar bin toko masih disiapkan dari BC. Coba lagi sebentar lagi.';
  if (!round.list || round.list.bins.length === 0) return null;

  // BC's result of the day is fresher than the month data; if it is down the month data alone decides.
  const result = await getBinCheckResult({ location: store.storeNo, day });
  const scannedToday = result.state === 'ok' ? scannedBinCodes(result.bins) : new Set<string>();

  const left = binsWithoutResult(round.list.bins, scannedToday);
  if (left.length === 0) return null;
  return `Belum selesai: ${left.length} dari ${round.list.bins.length} bin belum punya hasil cek (${left.slice(0, 3).map((b) => b.binCode).join(', ')}${left.length > 3 ? ', …' : ''}).`;
}

/** Statuses that are already past "open": a repeat call just hands the task back. */
const FINISHED_STATUSES = new Set<string>(['completed', 'verified', 'rejected']);

/** Statuses an employee opening the task may take over. */
const OPEN_STATUSES = ['not_started', 'in_progress', 'pending'] as const;

/**
 * Marks the day's Cek Bin done — called by the page once every bin of the day's list has a check result (there is
 * no submit step: the scan itself happens in Business Central; `scanProblem` re-checks it there). Behind the same
 * check-in + geofence gate as every task. Idempotent:
 * a task that is already completed / verified / rejected is returned untouched and
 * without the gate, so re-opening it (or two colleagues opening it at once) is safe
 * and never rewinds a status or overwrites who finished it.
 */
export async function completeCekBin(input: CompleteCekBinInput): Promise<TaskResult<CekBinTask>> {
  try {
    const now = new Date();
    let task = await findCekBinByStoreDate(input.storeId, now);

    if (task && FINISHED_STATUSES.has(task.status)) return { success: true, data: task };

    const gateErr = await assertCanProgressTask(input.scheduleId, input.storeId, input.geo, input.skipGeo);
    if (gateErr) return { success: false, error: gateErr };

    const scanErr = await scanProblem(input.storeId, jakartaDateKey(now));
    if (scanErr) return { success: false, error: scanErr };

    const values = {
      scheduleId: input.scheduleId,
      userId: input.userId,
      storeId: input.storeId,
      ...(input.shiftId ? { shiftId: input.shiftId } : {}),
      date: startOfDay(now),
      submittedLat: String(input.geo.lat),
      submittedLng: String(input.geo.lng),
      status: 'completed' as const,
      completedAt: now,
      updatedAt: now,
    };

    if (task) {
      // Only an open row is taken over; if a colleague finished it a moment ago the
      // guarded update touches nothing and we hand back their result.
      const [updated] = await db
        .update(cekBinTasks)
        .set(values)
        .where(and(eq(cekBinTasks.id, task.id), inArray(cekBinTasks.status, [...OPEN_STATUSES])))
        .returning();
      task = updated ?? (await findCekBinByStoreDate(input.storeId, now)) ?? task;
    } else {
      if (!input.shiftId) {
        return { success: false, error: 'shiftId wajib dikirim saat task Cek BIN belum dibuat.' };
      }
      const [created] = await db
        .insert(cekBinTasks)
        .values({ ...values, shiftId: input.shiftId })
        .onConflictDoNothing()
        .returning();
      task = created ?? (await findCekBinByStoreDate(input.storeId, now));
      if (!task) return { success: false, error: 'Gagal membuat task Cek BIN.' };
    }

    return { success: true, data: task };
  } catch (err) {
    return { success: false, error: `completeCekBin: ${err}` };
  }
}

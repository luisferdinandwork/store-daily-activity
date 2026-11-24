// lib/db/utils/user-deactivation.ts
//
// What happens when IT turns an account inactive (IT Users edit, or the Excel
// import's Status column). Only IT can do it — Ops has no deactivate action.
//
//   • users.is_active = false: they can't log in, and every Ops / Finance /
//     Audit people list, roster, picker and count leaves them out (those
//     queries filter `users.isActive`).
//   • Schedules: every employee-day from today on without attendance is
//     removed, in every store, with its task rows (removeUserScheduleFrom in
//     lib/schedule-utils.ts). Earlier days and days with attendance stay as
//     history; Finance's money records are only unlinked, never deleted.
//   • Sales targets: off every target roster from the current month on, the
//     rest of each roster falls back to the default % for the new headcount
//     (removeUserFromTargetRosters). Past months untouched; actual sales are
//     read live from BC by store, so a store's total still holds what they sold.
//
// Turning the account active again only restores the login and the lists —
// Ops schedules them and puts them back on the target roster as usual.

import { jakartaDateKey, jakartaYearMonth } from '@/lib/day-bucket';
import { removeUserScheduleFrom, type UserScheduleRemoval } from '@/lib/schedule-utils';
import { removeUserFromTargetRosters } from '@/lib/performance/target-utils';

export interface DeactivationCleanup {
  schedule: UserScheduleRemoval;
  targets: { removed: number; rosters: Array<{ storeId: number; yearMonth: string; headcount: number }> };
}

/**
 * The clean-up after an account went from active to inactive. The caller has
 * already written `is_active = false` (or does so in the same request).
 * Safe to run again: a second run finds nothing left to remove.
 */
export async function cleanUpDeactivatedUser(params: {
  userId: string;
  actorId?: string | null;
  now?: Date;
}): Promise<DeactivationCleanup> {
  const now = params.now ?? new Date();
  const schedule = await removeUserScheduleFrom(params.userId, jakartaDateKey(now));
  const targets = await removeUserFromTargetRosters({
    userId: params.userId,
    fromYearMonth: jakartaYearMonth(now),
    updatedBy: params.actorId ?? null,
  });

  console.warn(
    `[user-deactivation] ${params.userId} by ${params.actorId ?? 'system'}: ` +
      `${schedule.removedDays} schedule day(s) removed, ${schedule.keptDays} kept (attendance), ` +
      `${targets.removed} target roster row(s) removed`,
  );
  return { schedule, targets };
}

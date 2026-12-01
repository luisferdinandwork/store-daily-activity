// lib/db/utils/ops-performance.ts
//
// Data for the Ops Dashboard's Performance Target card (GET /api/ops/dashboard/performance).
// Same sources as /ops/performance-targets, rolled up over every store in scope:
//   - targets: store_monthly_targets (the store's month) + employee_monthly_targets (each roster
//     member's fixed % of it — computeMonthlyRosterAllocations' formula, read in one query here)
//   - sales: Business Central, one month-wide read per store (getBusinessCentralSalesEntries —
//     cached and shared with the Performance Targets page), aggregated per day / store / NIK.
// A store BC can't answer for counts as Rp 0 and is reported in `bc.failed`. Read-only.

import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/lib/db';
import { areas, employeeMonthlyTargets, storeMonthlyTargets, stores, users } from '@/lib/db/schema';
import { addDaysKey, daysInMonthKey } from '@/lib/day-bucket';
import { getBusinessCentralSalesEntries } from '@/lib/performance/business-central-sales';
import { getTransactionKey, normalizeEntryDate, normalizeSalesAmount } from '@/lib/performance/employee-actuals';
import { getHiddenStores, notHiddenStore } from '@/lib/db/utils/it-only-stores';
import { safeNumber } from '@/lib/performance/target-utils';
import { TOP_STORES, pctOf, type PerformanceDay, type PerformanceResponse, type PerformanceStore } from '@/lib/ops-performance';

type Scope = { scope: 'area'; areaId: number } | { scope: 'all_areas' };

/** Run `fn` over `items`, at most `limit` at a time (BC is slow; don't open 50 reads at once). */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function getOpsPerformance(params: {
  scope: Scope;
  month: string;
  today: string;
}): Promise<Omit<PerformanceResponse, 'success' | 'error'>> {
  const { scope, month, today } = params;
  const days = daysInMonthKey(month);
  const todayMonth = today.slice(0, 7);
  const elapsed = month < todayMonth ? days : month > todayMonth ? 0 : Number(today.slice(8, 10));

  const hidden = scope.scope === 'all_areas' ? await getHiddenStores() : null;
  const storeRows = await db
    .select({ id: stores.id, storeNo: stores.storeNo, name: stores.name, areaName: areas.name })
    .from(stores)
    .leftJoin(areas, eq(areas.id, stores.areaId))
    .where(scope.scope === 'area'
      ? and(eq(stores.areaId, scope.areaId), eq(stores.status, 'active'))
      : and(eq(stores.status, 'active'), notHiddenStore(stores.id, hidden!.storeIds)));
  const storeIds = storeRows.map((s) => s.id);

  const [plans, roster] = storeIds.length
    ? await Promise.all([
        db
          .select({ storeId: storeMonthlyTargets.storeId, target: storeMonthlyTargets.monthlySalesTarget })
          .from(storeMonthlyTargets)
          .where(and(eq(storeMonthlyTargets.yearMonth, month), inArray(storeMonthlyTargets.storeId, storeIds))),
        db
          .select({
            storeId: employeeMonthlyTargets.storeId,
            nik: users.nik,
            percentage: employeeMonthlyTargets.percentage,
          })
          .from(employeeMonthlyTargets)
          .innerJoin(users, eq(users.id, employeeMonthlyTargets.userId))
          .where(and(
            eq(employeeMonthlyTargets.yearMonth, month),
            eq(employeeMonthlyTargets.isActive, true),
            inArray(employeeMonthlyTargets.storeId, storeIds),
          )),
      ])
    : [[], []];
  const targetByStore = new Map(plans.map((p) => [p.storeId, safeNumber(p.target)]));

  // Business Central: one month-wide read per store (a future month has nothing to read).
  const monthStart = `${month}-01`;
  const monthEnd = addDaysKey(monthStart, days); // exclusive
  const salesByDay = new Map<string, { sales: number; receipts: Set<string> }>();
  let failed = 0;

  const perStore = await mapLimit(storeRows, 8, async (store) => {
    const byNik = new Map<string, number>();
    let sales = 0;
    const receipts = new Set<string>();
    if (elapsed > 0) {
      try {
        const entries = await getBusinessCentralSalesEntries({ storeNo: store.storeNo, startDate: monthStart, endDate: monthEnd });
        for (const entry of entries) {
          const day = normalizeEntryDate(entry.date);
          if (day < monthStart || day >= monthEnd) continue;
          const amount = normalizeSalesAmount(entry);
          const key = `${store.storeNo}|${getTransactionKey(entry)}`;
          sales += amount;
          if (entry.receiptNo) receipts.add(key);
          byNik.set(entry.salesStaff, (byNik.get(entry.salesStaff) ?? 0) + amount);
          let bucket = salesByDay.get(day);
          if (!bucket) salesByDay.set(day, (bucket = { sales: 0, receipts: new Set() }));
          bucket.sales += amount;
          if (entry.receiptNo) bucket.receipts.add(key);
        }
      } catch {
        failed++;
      }
    }
    return { store, sales, transactions: receipts.size, byNik };
  });

  // Stores
  const storeStats: PerformanceStore[] = perStore.map(({ store, sales, transactions }) => {
    const target = targetByStore.get(store.id) ?? 0;
    return {
      storeId: store.id,
      storeNo: store.storeNo,
      name: store.name,
      areaName: store.areaName,
      sales,
      transactions,
      target,
      pct: pctOf(sales, target),
    };
  });
  const withTarget = storeStats.filter((s) => s.target > 0);

  // Employees: target = the store's target × their fixed %; actual = their NIK's sales at that store.
  const nikSales = new Map(perStore.map((p) => [p.store.id, p.byNik]));
  let empWithTarget = 0;
  let empReached = 0;
  for (const r of roster) {
    const target = ((targetByStore.get(r.storeId) ?? 0) * safeNumber(r.percentage)) / 100;
    if (target <= 0) continue;
    empWithTarget++;
    if ((nikSales.get(r.storeId)?.get(r.nik) ?? 0) >= target) empReached++;
  }

  const daily: PerformanceDay[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDaysKey(monthStart, i);
    const bucket = salesByDay.get(date);
    const started = i < elapsed;
    daily.push({
      date,
      sales: started ? bucket?.sales ?? 0 : null,
      transactions: started ? bucket?.receipts.size ?? 0 : null,
    });
  }

  const totalSales = storeStats.reduce((a, s) => a + s.sales, 0);
  const totalTarget = withTarget.reduce((a, s) => a + s.target, 0);

  return {
    month,
    scope: scope.scope,
    days,
    elapsed,
    totals: {
      sales: totalSales,
      transactions: storeStats.reduce((a, s) => a + s.transactions, 0),
      target: totalTarget,
      pct: pctOf(totalSales, totalTarget),
    },
    stores: {
      total: storeStats.length,
      withTarget: withTarget.length,
      reached: withTarget.filter((s) => s.sales >= s.target).length,
    },
    employees: { total: roster.length, withTarget: empWithTarget, reached: empReached },
    daily,
    topStores: [...storeStats]
      .filter((s) => s.sales > 0)
      .sort((a, b) => b.sales - a.sales || a.storeNo.localeCompare(b.storeNo))
      .slice(0, TOP_STORES),
    bc: { stores: storeRows.length, failed },
  };
}

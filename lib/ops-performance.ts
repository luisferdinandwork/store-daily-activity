// lib/ops-performance.ts
//
// The Ops Dashboard's Performance Target card (GET /api/ops/dashboard/performance,
// components/ops/dashboard/PerformanceCard.tsx): one month of Business Central sales against the
// targets Ops set on /ops/performance-targets. Pure + client-safe.
//
// "Reached target" is literal: month-to-date sales ≥ the month's whole target (no pace — Ops found
// the pace number confusing on Performance Targets, see lib/performance/target-view.ts). Only
// stores / employees that HAVE a target (> Rp 0) are counted.

import { daysInMonthKey } from '@/lib/day-bucket';

export interface PerformanceDay {
  /** Jakarta day "YYYY-MM-DD". */
  date: string;
  /** null = a day still to come (the line stops at today). */
  sales: number | null;
  transactions: number | null;
}

export interface PerformanceStore {
  storeId: number;
  storeNo: string;
  name: string;
  areaName: string | null;
  sales: number;
  transactions: number;
  target: number;
  /** Sales ÷ target, %, null without a target. Not capped. */
  pct: number | null;
}

export interface PerformanceResponse {
  success: boolean;
  error?: string;
  month: string;
  scope: 'area' | 'all_areas';
  /** Days in the month, and the days that have started (incl. today) — 0 for a future month. */
  days: number;
  elapsed: number;
  totals: { sales: number; transactions: number; target: number; pct: number | null };
  stores: { total: number; withTarget: number; reached: number };
  employees: { total: number; withTarget: number; reached: number };
  daily: PerformanceDay[];
  /** Best 5 stores by sales. */
  topStores: PerformanceStore[];
  /** Stores Business Central could not answer for (their sales count as 0). */
  bc: { stores: number; failed: number };
}

export const TOP_STORES = 5;

export function pctOf(actual: number, target: number): number | null {
  return target > 0 ? Math.round((actual / target) * 100) : null;
}

/** The month's target spread evenly over its days — the chart's reference line. */
export function dailyTargetOf(target: number, month: string): number {
  return target > 0 ? target / daysInMonthKey(month) : 0;
}

/** "YYYY-MM" ± n months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Round axis ticks from 0 to just above `max` (1 / 2 / 2.5 / 5 × 10ⁿ steps, ~4 intervals). */
export function niceTicks(max: number, intervals = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / intervals;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const ticks: number[] = [];
  for (let t = 0; t < max + step * 0.001; t += step) ticks.push(t);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

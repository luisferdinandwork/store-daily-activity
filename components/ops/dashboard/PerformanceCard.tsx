'use client';
// components/ops/dashboard/PerformanceCard.tsx
//
// The Ops Dashboard's Performance Target card (desktop + phone): one month of Business Central
// sales against the targets set on /ops/performance-targets.
//   • three tiles — Total Sales (the violet one), stores that reached their month target,
//     employees that reached theirs
//   • a line of total sales per day, with the month target spread evenly over the days as a
//     dashed reference; hover / ←→ reads a day, the table toggle lists every day
//   • the top 5 stores by sales
// Data: GET /api/ops/dashboard/performance?month=YYYY-MM (lib/db/utils/ops-performance.ts).

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Store, Table2, Target, Trophy, Users } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useApi } from '@/lib/client/use-api';
import { jakartaTodayKey } from '@/lib/day-bucket';
import { fmtRp, fmtRpCompact } from '@/lib/performance/target-view';
import { RateBar } from '@/components/status/TaskStatus';
import { TONES, rateTone } from '@/lib/status-theme';
import { IconTile, StoreName, ViewLink } from './widgets';
import {
  dailyTargetOf,
  monthLabel,
  niceTicks,
  shiftMonth,
  type PerformanceDay,
  type PerformanceResponse,
} from '@/lib/ops-performance';

// One series on its own chart: dataviz reference palette, violet (categorical slot 7, light).
const SALES = '#6250d6';
const TARGET_LINE = '#94a3b8';

const HEIGHT = 240;
const PAD = { top: 12, right: 12, bottom: 28, left: 48 };

const axisRp = (v: number) => (v === 0 ? '0' : fmtRpCompact(v).replace('Rp ', ''));

function dayLabel(key: string, withWeekday = false): string {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('id-ID', {
    ...(withWeekday ? { weekday: 'short' } : {}),
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/** Split into runs of consecutive days that have a value. */
function segments(xs: number[], ys: (number | null)[]): { d: string; from: number; to: number }[] {
  const out: { d: string; from: number; to: number }[] = [];
  let run: string[] = [];
  let start = 0;
  ys.forEach((y, i) => {
    if (y === null) {
      if (run.length) out.push({ d: run.join(' '), from: start, to: i - 1 });
      run = [];
      return;
    }
    if (!run.length) start = i;
    run.push(`${run.length ? 'L' : 'M'}${xs[i].toFixed(1)},${y.toFixed(1)}`);
  });
  if (run.length) out.push({ d: run.join(' '), from: start, to: ys.length - 1 });
  return out;
}

// ─── Tiles ───────────────────────────────────────────────────────────────────

function SalesTile({ data }: { data: PerformanceResponse | null }) {
  const pct = data?.totals.pct ?? null;
  return (
    <div
      className="relative overflow-hidden rounded-2xl p-4 text-white shadow-sm"
      style={{ background: `linear-gradient(135deg, ${SALES} 0%, #7b6cf0 100%)` }}
    >
      <div className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-white/10" />
      <p className="relative text-xs font-medium text-white/80">Total Sales</p>
      <p className="relative mt-1 text-2xl font-bold tabular-nums tracking-tight" title={data ? fmtRp(data.totals.sales) : undefined}>
        {data ? fmtRpCompact(data.totals.sales) : '—'}
      </p>
      <div className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-white/25">
        <div className="h-full rounded-full bg-white" style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
      </div>
      <p className="relative mt-2 text-[11px] text-white/80">
        {data && data.totals.target > 0 ? (
          <>
            <span className="font-semibold text-white">{pct}%</span> of target {fmtRpCompact(data.totals.target)}
          </>
        ) : (
          'No target set for this month'
        )}
        {data && data.totals.transactions > 0 && <> · {data.totals.transactions.toLocaleString('id-ID')} transaksi</>}
      </p>
    </div>
  );
}

function ReachTile({
  icon: Icon,
  label,
  reached,
  withTarget,
  noun,
}: {
  icon: typeof Store;
  label: string;
  reached: number | null;
  withTarget: number | null;
  noun: string;
}) {
  const rate = reached !== null && withTarget ? Math.round((reached / withTarget) * 100) : null;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <Icon className="h-4 w-4 text-slate-400" />
      </div>
      <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-slate-900">
        {reached ?? '—'}
        <span className="text-base font-semibold text-slate-400"> / {withTarget ?? '—'}</span>
      </p>
      <RateBar rate={rate ?? 0} className="mt-3" />
      <p className="mt-2 text-[11px] text-slate-500">
        {withTarget === 0 ? `No ${noun} with a target yet` : rate === null ? ' ' : `${rate}% of ${noun} with a target`}
      </p>
    </div>
  );
}

// ─── Daily sales chart ───────────────────────────────────────────────────────

function DailySalesChart({ data, loading, dim }: { data: PerformanceResponse | null; loading: boolean; dim: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const gradientId = useId();

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days: PerformanceDay[] = useMemo(() => data?.daily ?? [], [data]);
  const dailyTarget = data ? dailyTargetOf(data.totals.target, data.month) : 0;
  const maxSales = days.reduce((m, d) => Math.max(m, d.sales ?? 0), 0);
  const ticks = niceTicks(Math.max(maxSales, dailyTarget));
  const top = ticks[ticks.length - 1];
  const hasSales = maxSales > 0;

  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const xs = days.map((_, i) => PAD.left + (days.length > 1 ? (i / (days.length - 1)) * plotW : plotW / 2));
  const yOf = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const ys = days.map((d) => (d.sales === null ? null : yOf(d.sales)));
  const lastIdx = ys.map((y, i) => (y === null ? -1 : i)).filter((i) => i >= 0).pop();
  const runs = segments(xs, ys);

  const xTicks = useMemo(() => {
    if (!days.length) return [];
    const idx = days.map((_, i) => i).filter((i) => i % 5 === 0);
    if (days.length - 1 - idx[idx.length - 1] >= 3) idx.push(days.length - 1);
    return idx;
  }, [days]);

  const started = days.map((d, i) => (d.sales === null ? -1 : i)).filter((i) => i >= 0);
  const nearest = (clientX: number) => {
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect || !started.length) return null;
    const x = clientX - rect.left;
    return started.reduce((best, i) => (Math.abs(xs[i] - x) < Math.abs(xs[best] - x) ? i : best), started[0]);
  };
  const step = (dir: -1 | 1) =>
    setActive((a) => {
      if (!started.length) return null;
      const pos = a === null ? (dir < 0 ? started.length : -1) : started.indexOf(a);
      return started[Math.max(0, Math.min(started.length - 1, pos + dir))];
    });

  const activeDay = active !== null ? days[active] : null;

  return (
    <div
      ref={boxRef}
      className={cn('relative outline-none transition-opacity', dim && 'opacity-50')}
      style={{ height: HEIGHT }}
      tabIndex={started.length ? 0 : -1}
      role="img"
      aria-label={`Grafik garis penjualan harian, ${started.length} hari. Gunakan panah kiri/kanan untuk membaca nilai.`}
      onPointerMove={(e) => setActive(nearest(e.clientX))}
      onPointerLeave={() => setActive(null)}
      onFocus={() => setActive((a) => a ?? lastIdx ?? null)}
      onBlur={() => setActive(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
        if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      }}
    >
      {!data && loading ? (
        <div className="h-full animate-pulse rounded-xl bg-slate-50" />
      ) : width > 0 && days.length > 0 && (
        <svg width={width} height={HEIGHT} className="block overflow-visible">
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={SALES} stopOpacity={0.18} />
              <stop offset="100%" stopColor={SALES} stopOpacity={0} />
            </linearGradient>
          </defs>

          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={yOf(t)} y2={yOf(t)} stroke="#eef0f3" strokeWidth={1} />
              <text x={PAD.left - 8} y={yOf(t)} dy="0.32em" textAnchor="end" className="fill-slate-400 text-[11px] tabular-nums">
                {axisRp(t)}
              </text>
            </g>
          ))}
          {xTicks.map((i) => (
            <text
              key={days[i].date}
              x={xs[i]}
              y={HEIGHT - 6}
              textAnchor={i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}
              className="fill-slate-400 text-[11px]"
            >
              {dayLabel(days[i].date)}
            </text>
          ))}

          {/* The month's target spread evenly over its days */}
          {dailyTarget > 0 && (
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={yOf(dailyTarget)}
              y2={yOf(dailyTarget)}
              stroke={TARGET_LINE}
              strokeWidth={1.5}
              strokeDasharray="5 4"
            />
          )}

          {active !== null && (
            <line x1={xs[active]} x2={xs[active]} y1={PAD.top} y2={PAD.top + plotH} stroke="#cbd5e1" strokeWidth={1} />
          )}

          {hasSales && runs.map((r) => (
            <g key={r.from}>
              <path
                d={`${r.d} L${xs[r.to].toFixed(1)},${(PAD.top + plotH).toFixed(1)} L${xs[r.from].toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`}
                fill={`url(#${CSS.escape(gradientId)})`}
              />
              <path d={r.d} fill="none" stroke={SALES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          ))}
          {hasSales && ys.map((y, i) => {
            const lone = y !== null && runs.some((r) => r.from === i && r.to === i);
            return y !== null && (lone || i === lastIdx || i === active) ? (
              <circle key={i} cx={xs[i]} cy={y} r={i === active ? 5 : 4} fill={SALES} stroke="#ffffff" strokeWidth={2} />
            ) : null;
          })}
        </svg>
      )}

      {data && !hasSales && (
        <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-slate-400">
          {data.elapsed === 0
            ? 'Bulan ini belum dimulai.'
            : data.bc.failed > 0 && data.bc.failed === data.bc.stores
              ? 'Data penjualan Business Central belum tersedia.'
              : 'Belum ada penjualan pada bulan ini.'}
        </p>
      )}

      {activeDay && activeDay.sales !== null && width > 0 && (
        <div
          className="pointer-events-none absolute top-1 z-10 w-56 rounded-xl border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur"
          style={{ left: Math.max(0, xs[active!] + 240 > width ? xs[active!] - 236 : xs[active!] + 12) }}
        >
          <p className="font-semibold text-slate-700">{dayLabel(activeDay.date, true)}</p>
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: SALES }} />
              <span className="text-sm font-semibold tabular-nums text-slate-900">{fmtRp(activeDay.sales)}</span>
            </div>
            <p className="tabular-nums text-slate-500">{(activeDay.transactions ?? 0).toLocaleString('id-ID')} transaksi</p>
            {dailyTarget > 0 && (
              <p className="tabular-nums text-slate-500">
                <span className="font-semibold text-slate-900">{Math.round((activeDay.sales / dailyTarget) * 100)}%</span> of daily target {fmtRpCompact(dailyTarget)}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DailyTable({ data }: { data: PerformanceResponse | null }) {
  const dailyTarget = data ? dailyTargetOf(data.totals.target, data.month) : 0;
  const rows = (data?.daily ?? []).filter((d) => d.sales !== null).reverse();
  return (
    <div className="max-h-[240px] overflow-auto rounded-xl border border-slate-100">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-400">
          <tr>
            <th className="px-4 py-2 font-medium">Tanggal</th>
            <th className="px-4 py-2 text-right font-medium">Sales</th>
            <th className="px-4 py-2 text-right font-medium">Transaksi</th>
            {dailyTarget > 0 && <th className="px-4 py-2 text-right font-medium">vs target harian</th>}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.length === 0 && (
            <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-400">Belum ada data.</td></tr>
          )}
          {rows.map((d) => (
            <tr key={d.date} className="border-t border-slate-100">
              <td className="px-4 py-2 text-slate-700">{dayLabel(d.date, true)}</td>
              <td className="px-4 py-2 text-right text-slate-900">{fmtRp(d.sales ?? 0)}</td>
              <td className="px-4 py-2 text-right text-slate-700">{(d.transactions ?? 0).toLocaleString('id-ID')}</td>
              {dailyTarget > 0 && (
                <td className="px-4 py-2 text-right text-slate-700">{Math.round(((d.sales ?? 0) / dailyTarget) * 100)}%</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Top stores ──────────────────────────────────────────────────────────────

function TopStores({ data, loading }: { data: PerformanceResponse | null; loading: boolean }) {
  const list = data?.topStores ?? [];
  return (
    <div className="flex flex-col rounded-2xl border border-slate-200">
      <div className="flex items-center gap-2 px-4 pb-2 pt-4">
        <Trophy className="h-4 w-4 text-slate-400" />
        <h3 className="text-sm font-semibold text-slate-900">Top 5 Stores by Sales</h3>
      </div>
      {!data && loading ? (
        <div className="space-y-2 px-4 pb-4">
          {Array.from({ length: 5 }, (_, i) => <div key={i} className="h-11 animate-pulse rounded-xl bg-slate-50" />)}
        </div>
      ) : list.length === 0 ? (
        <p className="flex flex-1 items-center justify-center px-4 py-10 text-sm text-slate-400">Belum ada penjualan.</p>
      ) : (
        <ol className="divide-y divide-slate-100">
          {list.map((s, i) => (
            <li key={s.storeId} className="flex items-center gap-3 px-4 py-2.5">
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums',
                  i === 0 ? 'text-white' : 'bg-slate-100 text-slate-500',
                )}
                style={i === 0 ? { background: SALES } : undefined}
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <StoreName storeNo={s.storeNo} name={s.name} />
                <div className="mt-1 flex items-center gap-2">
                  {s.pct !== null ? (
                    <>
                      <RateBar rate={s.pct} className="w-16" />
                      <span className={cn('text-[11px] font-semibold tabular-nums', TONES[rateTone(s.pct)].text)}>{s.pct}%</span>
                      <span className="truncate text-[11px] text-slate-400">of {fmtRpCompact(s.target)}</span>
                    </>
                  ) : (
                    <span className="text-[11px] text-slate-400">No target</span>
                  )}
                </div>
              </div>
              <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900" title={fmtRp(s.sales)}>
                {fmtRpCompact(s.sales)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ─── Card ────────────────────────────────────────────────────────────────────

export default function PerformanceCard({ className }: { className?: string }) {
  const thisMonth = jakartaTodayKey().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [showTable, setShowTable] = useState(false);

  const api = useApi<PerformanceResponse>(`/api/ops/dashboard/performance?month=${month}`);
  // Keep the last good render while another month loads.
  const [last, setLast] = useState<PerformanceResponse | null>(null);
  if (api.data?.success && api.data !== last) setLast(api.data);
  const shown = api.data?.success ? api.data : last;
  const reloading = !api.data?.success && api.validating && !!last;
  const failed = api.data && !api.data.success ? api.data.error ?? 'Gagal memuat data.' : null;

  const dailyTarget = shown ? dailyTargetOf(shown.totals.target, shown.month) : 0;

  return (
    <section
      aria-label="Performance target"
      className={cn('@container rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:p-6', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <IconTile icon={Target} />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">Performance Target</h2>
            <p className="truncate text-xs text-slate-500">
              Business Central sales vs target
              {shown && shown.month === thisMonth && shown.elapsed > 0 && ` · day ${shown.elapsed} of ${shown.days}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
              aria-label="Previous month"
              className="flex h-full w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-800"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[8.5rem] text-center text-xs font-semibold capitalize text-slate-800">{monthLabel(month)}</span>
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              disabled={month >= thisMonth}
              aria-label="Next month"
              className="flex h-full w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <ViewLink href="/ops/performance-targets">Targets</ViewLink>
        </div>
      </div>

      {failed && !shown && <p className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{failed}</p>}
      {shown && shown.bc.failed > 0 && (
        <p className={cn('mt-4 rounded-xl border px-4 py-2 text-xs', TONES.warning.chip)}>
          {shown.bc.failed === shown.bc.stores
            ? 'Business Central sales could not be read — the sales figures below are not real yet. Check the BC sales login (IT → BC Credentials).'
            : `Business Central did not answer for ${shown.bc.failed} of ${shown.bc.stores} stores — their sales count as Rp 0 for now.`}
        </p>
      )}

      {/* Tiles */}
      <div className={cn('mt-4 grid gap-3 @xl:grid-cols-3', reloading && 'opacity-60')}>
        <SalesTile data={shown} />
        <ReachTile
          icon={Store}
          label="Stores reached target"
          reached={shown?.stores.reached ?? null}
          withTarget={shown?.stores.withTarget ?? null}
          noun="stores"
        />
        <ReachTile
          icon={Users}
          label="Employees reached target"
          reached={shown?.employees.reached ?? null}
          withTarget={shown?.employees.withTarget ?? null}
          noun="employees"
        />
      </div>

      {/* Daily sales + top stores */}
      <div className="mt-5 grid gap-5 @5xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <h3 className="text-sm font-semibold text-slate-900">Daily Sales</h3>
              <span className="flex items-center gap-2 text-xs text-slate-500">
                <span className="h-0.5 w-4 rounded-full" style={{ background: SALES }} />
                Sales
              </span>
              {dailyTarget > 0 && (
                <span className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="w-4 border-t-[1.5px] border-dashed" style={{ borderColor: TARGET_LINE }} />
                  Daily target <span className="font-semibold tabular-nums text-slate-900">{fmtRpCompact(dailyTarget)}</span>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowTable((v) => !v)}
              aria-pressed={showTable}
              title={showTable ? 'Show chart' : 'Show table'}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg border transition',
                showTable ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-500 hover:bg-slate-50',
              )}
            >
              <Table2 className="h-4 w-4" />
              <span className="sr-only">{showTable ? 'Show chart' : 'Show table'}</span>
            </button>
          </div>
          {showTable ? <DailyTable data={shown} /> : <DailySalesChart data={shown} loading={api.loading} dim={reloading} />}
        </div>
        <TopStores data={shown} loading={api.loading} />
      </div>
    </section>
  );
}

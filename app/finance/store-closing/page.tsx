'use client';

import PanelPageHeader from '@/components/shared/PanelPageHeader';
// app/finance/store-closing/page.tsx
//
// Finance · Store Closing
//
// A read-mostly view of how stores closed, built for three questions:
//   1. Where is the photo of the Z-Report and EDC Settlement?
//   2. What did each bank's EDC count? Per bank, by QRIS / Debit / Credit, plus
//      OP/ME/VOUCHER and — for Indodana — the photo of its dashboard.
//   3. Was the Open Statement POSTED or put ON HOLD?
//
// Statements that are ON HOLD stay in a panel at the top whatever the date —
// they don't go away when the day changes — with the reason and the state of
// the Ops issue behind them. Once the problem is fixed, "Tandai Posted" flips
// the statement to posted, completes the closing and closes that issue.
//
// Same sheet layout as the other Finance pages: one row per store scheduled to
// close on the chosen day, one column per bank (all methods added up) with a
// totals row underneath. No KPI tiles (removed by request) — the sheet is the
// page. A row opens StoreClosingDetailModal: the zoomable Z-Report / Indodana
// photo next to the store's figures, ‹ › to the previous / next store.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Eraser,
  FileSpreadsheet,
  ImageOff,
  Loader2,
  PauseCircle,
  RefreshCw,
  Search,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  STATEMENT_META,
  STATEMENT_ORDER,
  deriveStatement,
  fmtDateLong,
  fmtDateShort,
  fmtDateTime,
  groupRowsByCode,
  todayJakarta,
  type StatementState,
  type StoreClosingRow,
} from '@/lib/store-closing-review';
import {
  EDC_BANKS,
  INDODANA_PHOTO_LABEL,
  OP_ME_VOUCHER_LABEL,
  summariseEdc,
} from '@/lib/store-closing-edc';
import {
  SHEET_ROW_HEAD as ROW_HEAD,
  SHEET_TD as TD,
  SHEET_TH as TH,
  num,
} from '@/components/finance/petty-cash/shared';
import { CodeChips, DayNavigator } from '@/components/finance/shared/sheet-kit';
import {
  CorrectedChip,
  IssueChip,
  StatementBadge,
  StoreClosingDetailModal,
  ZREPORT_LABEL,
  type ClosingLine as Line,
} from '@/components/finance/store-closing/StoreClosingDetailModal';

// No · Kode · Nama · Foto · Open Statement · one per bank · OP/ME/VOUCHER · Total · Alasan · Aksi · Detail
const COLS = 10 + EDC_BANKS.length;

// ─── Cells ───────────────────────────────────────────────────────────────────

/** The row's Z-Report thumbnail; degrades to an icon when the URL no longer loads. */
function ClosingThumb({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false);
  const box = 'flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border';

  if (!url) {
    return (
      <span title={`Foto ${ZREPORT_LABEL} belum ada`} className={cn(box, 'border-dashed border-slate-300 bg-slate-50 text-slate-400')}>
        <Camera className="h-4 w-4" />
      </span>
    );
  }
  return (
    <span title={`Foto ${ZREPORT_LABEL}`} className={cn(box, 'border-slate-300 bg-slate-100')}>
      {failed ? (
        <ImageOff className="h-4 w-4 text-slate-400" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={ZREPORT_LABEL} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      )}
    </span>
  );
}

/** "Tandai Posted" with an inline confirm — the flip can't be undone from here. */
function FixButton({
  row,
  busy,
  confirming,
  onAsk,
  onCancel,
  onConfirm,
}: {
  row: StoreClosingRow;
  busy: boolean;
  confirming: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!row.canFix) return null;

  if (confirming) {
    return (
      <span className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <span className="text-[11px] font-medium text-slate-700">Sudah diperbaiki & Posted?</span>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
          Ya
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="h-7 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
        >
          Batal
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onAsk(); }}
      className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
    >
      <CircleCheck className="h-3 w-3" />
      Tandai Posted
    </button>
  );
}

// ─── On-hold panel ───────────────────────────────────────────────────────────

/**
 * Every statement still on hold, whatever its date — folded to one line by
 * default so the day's sheet stays the focus; a row opens the same detail modal.
 */
function HoldsPanel({
  holds,
  today,
  fixFor,
  onOpen,
}: {
  holds: StoreClosingRow[];
  today: string;
  fixFor: (row: StoreClosingRow) => React.ReactNode;
  onOpen: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);
  if (holds.length === 0) return null;

  return (
    <section className="overflow-hidden rounded-md border border-amber-300 bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 bg-amber-50 px-3 py-2 text-left hover:bg-amber-100/60"
      >
        {open ? <ChevronDown className="h-4 w-4 text-amber-700" /> : <ChevronRight className="h-4 w-4 text-amber-700" />}
        <PauseCircle className="h-4 w-4 text-amber-600" />
        <span className="text-sm font-semibold text-amber-900">Statement On Hold</span>
        <span className="rounded bg-amber-200/70 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-amber-900">{holds.length}</span>
        <span className="ml-auto text-[11px] text-amber-800">Semua tanggal — tetap di sini sampai diperbaiki</span>
      </button>

      {open && (
        <div className="overflow-x-auto border-t border-amber-200">
          <table className="w-full min-w-[900px] border-collapse text-[13px]">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <th className="border-b border-slate-200 px-3 py-2 text-left">Tanggal</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Toko</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Foto</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Alasan hold</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Ditahan</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Issue Ops</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {holds.map((row, i) => (
                <tr key={row.taskId} onClick={() => onOpen(i)} className="cursor-pointer align-top hover:bg-amber-50/40">
                  <td className="whitespace-nowrap border-b border-slate-100 px-3 py-2">
                    <p className="font-medium text-slate-800">{fmtDateShort(row.date)}</p>
                    {row.date < today && <p className="text-[11px] text-amber-700">{daysAgo(row.date, today)} hari lalu</p>}
                  </td>
                  <td className="border-b border-slate-100 px-3 py-2">
                    <p className="font-medium text-slate-900">{row.storeName}</p>
                    <p className="font-mono text-[11px] text-slate-500">{row.storeNo}</p>
                  </td>
                  <td className="border-b border-slate-100 px-3 py-2"><ClosingThumb url={row.zReportPhoto} /></td>
                  <td className="max-w-sm border-b border-slate-100 px-3 py-2 text-slate-700">
                    {row.holdCategory && <p className="mb-0.5 text-[11px] font-semibold text-slate-900">{row.holdCategory}</p>}
                    {row.holdReason ?? <span className="italic text-slate-400">Tanpa alasan</span>}
                  </td>
                  <td className="whitespace-nowrap border-b border-slate-100 px-3 py-2 text-xs text-slate-600">
                    <p className="font-medium text-slate-800">{row.submittedBy ?? '–'}</p>
                    <p>{fmtDateTime(row.heldAt)}</p>
                  </td>
                  <td className="border-b border-slate-100 px-3 py-2">
                    {row.holdIssue ? <IssueChip issue={row.holdIssue} /> : <span className="text-slate-300">–</span>}
                  </td>
                  <td className="border-b border-slate-100 px-3 py-2" onClick={(e) => e.stopPropagation()}>{fixFor(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function daysAgo(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);
}

// ─── Sheet row ───────────────────────────────────────────────────────────────

function StoreLine({
  line,
  index,
  fix,
  onOpen,
}: {
  line: Line;
  index: number;
  fix: React.ReactNode;
  onOpen: () => void;
}) {
  const { row, state, edc } = line;
  const tint =
    state === 'on_hold' ? 'bg-amber-50/60 hover:bg-amber-50'
    : state === 'not_submitted' ? 'bg-rose-50/60 hover:bg-rose-50'
    : state === 'reopened' ? 'bg-sky-50/50 hover:bg-sky-50'
    : 'bg-white hover:bg-emerald-50/40';

  const amountCell = 'whitespace-nowrap text-right tabular-nums';

  return (
    <tr onClick={onOpen} className={cn('cursor-pointer text-[13px]', tint)}>
      <td className={cn(ROW_HEAD, 'w-11')}>{index}</td>
      <td className={cn(TD, 'w-20 whitespace-nowrap font-mono text-xs font-semibold text-slate-600')}>{row.storeNo}</td>
      <td className={cn(TD, 'min-w-56')}>
        <p className="font-medium text-slate-900">{row.storeName}</p>
        <p className="text-[11px] text-slate-500">
          {row.areaName}
          {row.scheduledStaff.length > 0 && ` · ${row.scheduledStaff.map((s) => s.name).join(', ')}`}
        </p>
      </td>
      <td className={cn(TD, 'w-24')}><ClosingThumb url={row.zReportPhoto} /></td>
      <td className={cn(TD, 'w-44')}><StatementBadge state={state} /></td>

      {edc.banks.map((b) => (
        <td key={b.code} className={cn(TD, amountCell, 'w-28')}>
          <span className="inline-flex items-center justify-end gap-1">
            {b.dashboardPhoto && row.indodanaPhoto && (
              <Camera className="h-3.5 w-3.5 text-emerald-600" aria-label={INDODANA_PHOTO_LABEL} />
            )}
            <BankAmount filled={b.filled} total={b.total} />
          </span>
        </td>
      ))}
      <td className={cn(TD, amountCell, 'w-32')}>
        {edc.opMeVoucher === null ? <span className="text-slate-300">–</span> : (
          <span className={edc.opMeVoucher === 0 ? 'text-slate-400' : 'text-slate-800'}>{num(edc.opMeVoucher)}</span>
        )}
      </td>
      <td className={cn(TD, amountCell, 'w-32 font-bold')}>
        {edc.hasData ? <span className="text-slate-900">{num(edc.total)}</span> : <span className="font-normal text-slate-300">–</span>}
        {row.lastCorrection && <span className="mt-0.5 flex justify-end"><CorrectedChip row={row} /></span>}
      </td>

      <td className={cn(TD, 'min-w-56 max-w-xs')}>
        {row.isOnHold || (row.holdReason && row.holdResolvedAt) ? (
          <span className="line-clamp-2 text-xs text-slate-700" title={row.holdReason ?? undefined}>
            {row.holdReason ?? 'Tanpa alasan'}
          </span>
        ) : (
          <span className="text-slate-300">–</span>
        )}
      </td>
      <td className={cn(TD, 'w-52')} onClick={(e) => { if (row.canFix) e.stopPropagation(); }}>
        {row.canFix ? fix : <span className="text-xs text-slate-500">{row.submittedBy ? `${row.submittedBy}${row.completedAt ? ` · ${fmtDateTime(row.completedAt)}` : ''}` : '–'}</span>}
      </td>
      <td className={cn(TD, 'w-20 text-center')}>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpen(); }}
          aria-label={`Buka detail ${row.storeName}`}
          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
        >
          Detail
        </button>
      </td>
    </tr>
  );
}

/** A bank's day total (all methods); a typed 0 reads grey, a bank nobody counted a dash. */
function BankAmount({ filled, total }: { filled: boolean; total: number }) {
  if (!filled) return <span className="text-slate-300">–</span>;
  return <span className={total === 0 ? 'text-slate-400' : 'text-slate-800'}>{num(total)}</span>;
}

// ─── Page ────────────────────────────────────────────────────────────────────

/** Where "Koreksi EDC" goes — only a submitted closing (posted or held) can be corrected. */
function correctionHrefFor(row: StoreClosingRow): string | null {
  const submitted = row.status === 'completed' || row.isOnHold;
  return row.taskId != null && submitted ? `/finance/store-closing-correction?taskId=${row.taskId}` : null;
}

const keyOf = (row: StoreClosingRow) => `${row.storeId}:${row.taskId ?? 'none'}`;

const toLine = (row: StoreClosingRow, pastDay: boolean): Line => ({
  row,
  state: deriveStatement(row, pastDay),
  edc: summariseEdc(row.edcEntries, row.opMeVoucher),
});

export default function FinanceStoreClosingPage() {
  const [date, setDate] = useState(todayJakarta);
  const [rows, setRows] = useState<StoreClosingRow[]>([]);
  const [holds, setHolds] = useState<StoreClosingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [code, setCode] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<StatementState | ''>('');

  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  /** The open detail: the list it was opened from + the row's key (survives a reload). */
  const [opened, setOpened] = useState<{ list: 'day' | 'holds'; key: string } | null>(null);

  const today = todayJakarta();
  const isPast = date < today;

  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError(null);

    fetch(`/api/finance/store-closing?date=${date}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((body) => {
        if (stale) return;
        if (body.success) {
          setRows(body.rows);
          setHolds(body.holds);
        } else {
          setError(body.error ?? 'Gagal memuat data.');
        }
      })
      .catch(() => { if (!stale) setError('Network error.'); })
      .finally(() => { if (!stale) setLoading(false); });

    return () => { stale = true; };
  }, [date, reloadKey]);

  function changeDate(next: string) {
    setDate(next);
    setConfirmId(null);
    setOpened(null);
  }

  const lines: Line[] = useMemo(() => rows.map((row) => toLine(row, isPast)), [rows, isPast]);
  const holdLines: Line[] = useMemo(() => holds.map((row) => toLine(row, row.date < today)), [holds, today]);

  // Chips + counts come from every store, so they don't shrink as you search.
  const allGroups = useMemo(() => groupRowsByCode(rows), [rows]);
  const stateCounts = useMemo(() => {
    const counts = new Map<StatementState, number>();
    for (const l of lines) counts.set(l.state, (counts.get(l.state) ?? 0) + 1);
    return counts;
  }, [lines]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter(({ row, state }) => {
      if (code && row.code !== code) return false;
      if (stateFilter && state !== stateFilter) return false;
      if (!q) return true;
      return [row.storeNo, row.storeName, row.areaName, row.submittedBy, row.holdReason, row.holdCategory, ...row.scheduledStaff.map((s) => s.name)]
        .some((v) => v?.toLowerCase().includes(q));
    });
  }, [lines, code, stateFilter, search]);

  // The totals row under the sheet adds up exactly what is listed.
  const totals = useMemo(
    () => ({
      banks: EDC_BANKS.map((_, i) => visible.reduce((sum, l) => sum + l.edc.banks[i].total, 0)),
      opMeVoucher: visible.reduce((sum, l) => sum + (l.edc.opMeVoucher ?? 0), 0),
      total: visible.reduce((sum, l) => sum + l.edc.total, 0),
      counted: visible.filter((l) => l.edc.hasData).length,
    }),
    [visible],
  );

  const filtered = Boolean(code || search || stateFilter);

  async function fix(row: StoreClosingRow) {
    if (row.taskId == null) return;
    setBusyId(row.taskId);
    try {
      const res = await fetch(`/api/finance/store-closing/${row.taskId}/fix`, { method: 'POST' });
      const body = await res.json();
      if (body.success) toast.success(`Statement ${row.storeName} ditandai Posted.`);
      else toast.error(body.error ?? 'Gagal memproses.');
      setReloadKey((k) => k + 1);
    } catch {
      toast.error('Network error.');
    } finally {
      setBusyId(null);
      setConfirmId(null);
    }
  }

  const fixFor = (row: StoreClosingRow) => (
    <FixButton
      row={row}
      busy={busyId != null && busyId === row.taskId}
      confirming={confirmId != null && confirmId === row.taskId}
      onAsk={() => row.taskId != null && setConfirmId(row.taskId)}
      onCancel={() => setConfirmId(null)}
      onConfirm={() => void fix(row)}
    />
  );

  const openList = opened?.list === 'holds' ? holdLines : visible;
  const openIndex = opened ? openList.findIndex((l) => keyOf(l.row) === opened.key) : -1;
  const openLine = openIndex >= 0 ? openList[openIndex] : null;

  return (
    <div className="min-h-full bg-slate-50">
      {openLine && opened && (
        <StoreClosingDetailModal
          line={openLine}
          position={openIndex + 1}
          total={openList.length}
          onNavigate={(d) => {
            const next = openList[openIndex + d];
            if (next) {
              setConfirmId(null);
              setOpened({ list: opened.list, key: keyOf(next.row) });
            }
          }}
          onClose={() => { setOpened(null); setConfirmId(null); }}
          fix={fixFor(openLine.row)}
          correctionHref={correctionHrefFor(openLine.row)}
        />
      )}

      {/* Header */}
      <PanelPageHeader
        scope="Finance · Operations"
        title="Store Closing"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DayNavigator date={date} onChange={changeDate} />
            <Link
              href="/finance/store-closing-correction"
              className="flex h-9 items-center gap-2 rounded-md border border-violet-300 bg-white px-3 text-xs font-semibold text-violet-700 hover:bg-violet-50"
            >
              <Eraser className="h-3.5 w-3.5" />
              Koreksi EDC
            </Link>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              disabled={loading}
              className="flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              Refresh
            </button>
          </div>
        }
      />

      <div className="space-y-4 px-6 py-5 lg:px-8">
        {error && (
          <div className="flex items-center gap-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
            <p className="text-sm font-medium text-rose-700">{error}</p>
          </div>
        )}

        {/* Holds — every date, folded */}
        {!loading && !error && (
          <HoldsPanel
            holds={holds}
            today={today}
            fixFor={fixFor}
            onOpen={(i) => setOpened({ list: 'holds', key: keyOf(holds[i]) })}
          />
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <CodeChips groups={allGroups} total={rows.length} active={code} onPick={setCode} />

          <div className="relative min-w-[200px] max-w-xs flex-1">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search store, staff, reason…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm placeholder-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value as StatementState | '')}
            aria-label="Filter statement"
            className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          >
            <option value="">Semua status statement</option>
            {STATEMENT_ORDER.filter((s) => stateCounts.has(s)).map((s) => (
              <option key={s} value={s}>{STATEMENT_META[s].label} ({stateCounts.get(s)})</option>
            ))}
          </select>

          {filtered && (
            <button
              type="button"
              onClick={() => { setCode(null); setSearch(''); setStateFilter(''); }}
              className="text-xs font-semibold text-slate-500 underline hover:text-slate-700"
            >
              Clear
            </button>
          )}
        </div>

        {/* Sheet */}
        {loading ? (
          <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
            <div className="h-9 animate-pulse bg-slate-100" />
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-14 animate-pulse border-t border-slate-100 bg-white even:bg-slate-50/60" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-300 bg-white py-16 text-center">
            <FileSpreadsheet className="mx-auto mb-3 h-9 w-9 text-slate-300" />
            <p className="text-sm font-semibold text-slate-600">
              {filtered ? 'No stores match your filter.' : `Tidak ada toko dengan jadwal shift penutup pada ${fmtDateLong(date)}.`}
            </p>
          </div>
        ) : (
          <>
            <div className="max-h-[72vh] overflow-auto rounded-md border border-slate-300 bg-white [scrollbar-gutter:stable]">
              <table className="w-full min-w-[1700px] border-separate border-spacing-0 text-left">
                <thead>
                  <tr>
                    <th className={cn(TH, 'w-11 text-center')}>No</th>
                    <th className={cn(TH, 'text-left')}>Kode</th>
                    <th className={cn(TH, 'text-left')}>Nama Toko</th>
                    <th className={cn(TH, 'text-left')}>Foto Z-Report & EDC</th>
                    <th className={cn(TH, 'text-left')}>Open Statement</th>
                    {EDC_BANKS.map((b) => (
                      <th key={b.code} className={cn(TH, 'text-right')}>{b.label}</th>
                    ))}
                    <th className={cn(TH, 'text-right')}>{OP_ME_VOUCHER_LABEL}</th>
                    <th className={cn(TH, 'text-right')}>Total</th>
                    <th className={cn(TH, 'text-left')}>Alasan Hold</th>
                    <th className={cn(TH, 'text-left')}>Aksi / Disubmit</th>
                    <th className={cn(TH, 'text-center')}>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((l, i) => (
                    <StoreLine
                      key={keyOf(l.row)}
                      line={l}
                      index={i + 1}
                      fix={fixFor(l.row)}
                      onOpen={() => setOpened({ list: 'day', key: keyOf(l.row) })}
                    />
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td
                      colSpan={5}
                      className="sticky bottom-0 z-10 border-r border-t border-slate-300 bg-slate-100 px-2.5 py-2 text-xs font-semibold text-slate-600"
                    >
                      Total · {visible.length} toko{filtered ? ' (sesuai filter)' : ''} · {totals.counted} sudah isi rekap EDC
                    </td>
                    {totals.banks.map((total, i) => (
                      <td
                        key={EDC_BANKS[i].code}
                        className="sticky bottom-0 z-10 whitespace-nowrap border-r border-t border-slate-300 bg-slate-100 px-2.5 py-2 text-right text-xs font-bold tabular-nums text-slate-700"
                      >
                        {num(total)}
                      </td>
                    ))}
                    <td className="sticky bottom-0 z-10 whitespace-nowrap border-r border-t border-slate-300 bg-slate-100 px-2.5 py-2 text-right text-xs font-bold tabular-nums text-slate-700">
                      {num(totals.opMeVoucher)}
                    </td>
                    <td className="sticky bottom-0 z-10 whitespace-nowrap border-r border-t border-slate-300 bg-emerald-100 px-2.5 py-2 text-right text-xs font-bold tabular-nums text-emerald-900">
                      {num(totals.total)}
                    </td>
                    <td colSpan={COLS - 7 - EDC_BANKS.length} className="sticky bottom-0 z-10 border-t border-slate-300 bg-slate-100" />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="space-y-1 text-[11px] text-slate-500">
              <p>
                Menampilkan toko yang punya jadwal shift penutup pada {fmtDateLong(date)}. Klik baris untuk detail
                (foto bisa di-zoom, ← / → pindah toko).{' '}
                <span className="font-semibold text-emerald-700">Posted</span> = Open Statement sudah diposting;{' '}
                <span className="font-semibold text-amber-700">On Hold</span> = ditahan toko dan menunggu perbaikan
                (Ops menerima issue-nya); <span className="font-semibold text-sky-700">Menunggu posting</span> = Ops sudah
                menyelesaikan issue, toko tinggal memposting.
              </p>
              <p>
                Kolom bank = total QRIS + Debit + Credit dari rekap EDC toko (Rp). Tanda{' '}
                <Camera className="inline h-3 w-3 text-emerald-600" /> di Indodana = foto dashboard dilampirkan.{' '}
                <span className="font-semibold text-violet-700">Dikoreksi</span> = angkanya sudah diubah Finance / IT lewat Koreksi EDC.
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

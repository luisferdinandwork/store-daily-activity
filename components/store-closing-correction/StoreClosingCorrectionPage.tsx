'use client';
// components/store-closing-correction/StoreClosingCorrectionPage.tsx
//
// Koreksi Store Closing — shared by Finance (/finance/store-closing-correction)
// and IT (/it/store-closing-correction), each with a "Riwayat Koreksi" tab
// (…/history). Rules + shapes: lib/store-closing-correction.ts.
//
//   Koreksi  — every submitted closing of the period (store + range filters),
//              each marked "Asli" (as the store typed it) or "Dikoreksi n×".
//              A row opens ClosingCorrectionModal: change any EDC cell,
//              OP/ME/VOUCHER or Sales Cash with a reason + optional proof files,
//              next to the Z-Report photo and every earlier correction as a
//              before → after diff.
//   Riwayat  — every correction made in the period, newest first; a row opens
//              the same modal on its closing.
//
// `?taskId=` opens a closing directly (the Store Closing review links here).

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Eraser, FileSpreadsheet, RefreshCw, Search } from 'lucide-react';

import PanelPageHeader from '@/components/shared/PanelPageHeader';
import { StoreCombobox } from '@/components/shared/store-combobox';
import { RangePicker, SectionTabs, thisMonthRange, type DateRangeValue } from '@/components/finance/shared/sheet-kit';
import { SHEET_ROW_HEAD, SHEET_TD, SHEET_TH, num } from '@/components/finance/petty-cash/shared';
import { cn } from '@/lib/utils';
import { fmtDateShort, fmtDateTime } from '@/lib/finance/dates';
import {
  snapshotTotals,
  type CorrectableClosing,
  type CorrectionHistoryRow,
  type CorrectionStoreOption,
} from '@/lib/store-closing-correction';
import { ClosingCorrectionModal, RoleChip, StatementChip } from './ClosingCorrectionModal';

export type CorrectionPanel = 'finance' | 'it';

const BASE: Record<CorrectionPanel, { api: string; page: string; scope: string }> = {
  finance: { api: '/api/finance/store-closing-correction', page: '/finance/store-closing-correction', scope: 'Finance · Store Closing' },
  it: { api: '/api/ops/store-closing-correction', page: '/it/store-closing-correction', scope: 'IT · Data Correction' },
};

type EditedFilter = '' | 'edited' | 'original';

export default function StoreClosingCorrectionPage({ panel, view }: { panel: CorrectionPanel; view: 'list' | 'history' }) {
  const base = BASE[panel];
  const router = useRouter();
  const params = useSearchParams();
  const openTaskId = Number(params.get('taskId')) || null;

  const [range, setRange] = useState<DateRangeValue>(thisMonthRange);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [edited, setEdited] = useState<EditedFilter>('');
  const [closings, setClosings] = useState<CorrectableClosing[]>([]);
  const [history, setHistory] = useState<CorrectionHistoryRow[]>([]);
  const [stores, setStores] = useState<CorrectionStoreOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError(null);
    const q = new URLSearchParams({ from: range.from, to: range.to });
    if (storeId != null) q.set('storeId', String(storeId));
    if (view === 'history') q.set('view', 'history');

    const listReq = fetch(`${base.api}?${q}`, { cache: 'no-store' }).then((r) => r.json());
    // The history list has no store options of its own — borrow the list call's once.
    const storesReq = view === 'history' && stores.length === 0
      ? fetch(`${base.api}?${new URLSearchParams({ from: range.to, to: range.to })}`, { cache: 'no-store' }).then((r) => r.json())
      : Promise.resolve(null);

    Promise.all([listReq, storesReq])
      .then(([body, storeBody]) => {
        if (stale) return;
        if (!body.success) { setError(body.error ?? 'Gagal memuat data.'); return; }
        if (view === 'history') setHistory(body.history);
        else { setClosings(body.closings); setStores(body.stores); }
        if (storeBody?.success) setStores(storeBody.stores);
      })
      .catch(() => { if (!stale) setError('Network error.'); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
    // `stores` is only read to skip a repeat fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base.api, range, storeId, view, reloadKey]);

  const q = search.trim().toLowerCase();
  const visibleClosings = useMemo(
    () =>
      closings.filter((c) => {
        if (edited === 'edited' && c.correctionCount === 0) return false;
        if (edited === 'original' && c.correctionCount > 0) return false;
        return !q || [c.storeNo, c.storeName, c.areaName, c.submittedBy, c.lastCorrection?.byName].some((v) => v?.toLowerCase().includes(q));
      }),
    [closings, edited, q],
  );
  const visibleHistory = useMemo(
    () =>
      history.filter((h) =>
        !q || [h.storeNo, h.storeName, h.areaName, h.byName, h.reason, ...h.changes.map((c) => c.label)].some((v) => v.toLowerCase().includes(q)),
      ),
    [history, q],
  );

  const editedCount = closings.filter((c) => c.correctionCount > 0).length;

  function openTask(taskId: number | null) {
    const next = new URLSearchParams(params.toString());
    if (taskId == null) next.delete('taskId');
    else next.set('taskId', String(taskId));
    const qs = next.toString();
    router.replace(`${view === 'history' ? `${base.page}/history` : base.page}${qs ? `?${qs}` : ''}`, { scroll: false });
  }

  const tabs = (
    <SectionTabs
      label="Koreksi Store Closing"
      tabs={[
        { href: base.page, label: 'Koreksi', exact: true },
        { href: `${base.page}/history`, label: 'Riwayat Koreksi' },
      ]}
    />
  );

  return (
    <div className="min-h-full bg-slate-50">
      {openTaskId && (
        <ClosingCorrectionModal
          key={openTaskId}
          api={base.api}
          taskId={openTaskId}
          onClose={() => openTask(null)}
          onSaved={() => setReloadKey((k) => k + 1)}
        />
      )}

      <PanelPageHeader
        scope={base.scope}
        title={<><Eraser />Koreksi Store Closing</>}
        subtitle="Ubah angka EDC, OP/ME/VOUCHER atau Sales Cash yang sudah disubmit toko — dengan alasan dan lampiran bukti (opsional). Angka asli toko tetap tersimpan."
        tabs={tabs}
        actions={
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            disabled={loading}
            className="flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            Refresh
          </button>
        }
      />

      <div className="space-y-4 p-3 sm:p-6 lg:p-8">
        <div className="flex flex-wrap items-center gap-2">
          <RangePicker value={range} onChange={setRange} />
          <StoreCombobox
            stores={stores}
            value={storeId}
            onChange={setStoreId}
            allLabel="Semua toko"
            accent="emerald"
            className="w-64"
          />
          <div className="relative min-w-[200px] max-w-xs flex-1">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={view === 'history' ? 'Cari toko, petugas, alasan, kolom…' : 'Cari toko, area, petugas…'}
              className="h-9 w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm placeholder-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          {view === 'list' && (
            <select
              value={edited}
              onChange={(e) => setEdited(e.target.value as EditedFilter)}
              aria-label="Filter koreksi"
              className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="">Semua closing ({closings.length})</option>
              <option value="edited">Dikoreksi ({editedCount})</option>
              <option value="original">Belum dikoreksi ({closings.length - editedCount})</option>
            </select>
          )}
        </div>

        {error && (
          <div className="flex items-center gap-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
            <p className="text-sm font-medium text-rose-700">{error}</p>
          </div>
        )}

        {loading ? (
          <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-12 animate-pulse border-b border-slate-100 bg-white even:bg-slate-50/60" />)}
          </div>
        ) : view === 'list' ? (
          visibleClosings.length === 0 ? (
            <Empty text={closings.length ? 'Tidak ada closing yang cocok dengan filter.' : 'Belum ada Store Closing yang disubmit pada periode ini.'} />
          ) : (
            <ClosingsTable rows={visibleClosings} onOpen={openTask} />
          )
        ) : visibleHistory.length === 0 ? (
          <Empty text={history.length ? 'Tidak ada koreksi yang cocok dengan pencarian.' : 'Belum ada koreksi pada periode ini.'} />
        ) : (
          <HistoryTable rows={visibleHistory} onOpen={openTask} />
        )}

        <p className="text-[11px] text-slate-500">
          {view === 'list'
            ? 'Hanya Store Closing yang sudah disubmit (Posted atau On Hold) yang bisa dikoreksi. Angka yang tampil = angka sekarang (sudah termasuk koreksi); Report, Daily Report All Store dan Ops ikut memakai angka ini.'
            : 'Periode = tanggal koreksi dibuat (WIB). Klik baris untuk melihat sebelum → sesudah dan lampirannya.'}
        </p>
      </div>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-dashed border-slate-300 bg-white py-16 text-center">
      <FileSpreadsheet className="mx-auto mb-3 h-9 w-9 text-slate-300" />
      <p className="text-sm font-semibold text-slate-600">{text}</p>
    </div>
  );
}

function ClosingsTable({ rows, onOpen }: { rows: CorrectableClosing[]; onOpen: (taskId: number) => void }) {
  return (
    <div className="max-h-[72vh] overflow-auto rounded-md border border-slate-300 bg-white">
      <table className="w-full min-w-[1100px] border-separate border-spacing-0 text-left">
        <thead>
          <tr>
            <th className={cn(SHEET_TH, 'w-11 text-center')}>No</th>
            <th className={cn(SHEET_TH, 'text-left')}>Tanggal</th>
            <th className={cn(SHEET_TH, 'text-left')}>Kode</th>
            <th className={cn(SHEET_TH, 'text-left')}>Toko</th>
            <th className={cn(SHEET_TH, 'text-left')}>Statement</th>
            <th className={cn(SHEET_TH, 'text-right')}>Total EDC</th>
            <th className={cn(SHEET_TH, 'text-right')}>Sales Cash</th>
            <th className={cn(SHEET_TH, 'text-right')}>Total Sales</th>
            <th className={cn(SHEET_TH, 'text-left')}>Koreksi</th>
            <th className={cn(SHEET_TH, 'text-center')}>Aksi</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => {
            const t = snapshotTotals(c.current);
            return (
              <tr key={c.taskId} onClick={() => onOpen(c.taskId)} className={cn('cursor-pointer text-[13px] hover:bg-emerald-50/40', c.correctionCount > 0 ? 'bg-violet-50/40' : 'bg-white')}>
                <td className={cn(SHEET_ROW_HEAD, 'w-11')}>{i + 1}</td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap')}>{fmtDateShort(c.date)}</td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap font-mono text-xs font-semibold text-slate-600')}>{c.storeNo}</td>
                <td className={cn(SHEET_TD, 'min-w-56')}>
                  <p className="font-medium text-slate-900">{c.storeName}</p>
                  <p className="text-[11px] text-slate-500">{c.areaName}{c.submittedBy && ` · ${c.submittedBy}`}</p>
                </td>
                <td className={SHEET_TD}><StatementChip statement={c.statement} /></td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap text-right tabular-nums')}>{t.hasData ? num(t.edc) : <span className="text-slate-300">–</span>}</td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap text-right tabular-nums')}>{c.current.salesCash != null ? num(c.current.salesCash) : <span className="text-slate-300">–</span>}</td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap text-right font-bold tabular-nums')}>{t.hasData ? num(t.sales) : <span className="font-normal text-slate-300">–</span>}</td>
                <td className={cn(SHEET_TD, 'min-w-52')}>
                  {c.lastCorrection ? (
                    <span className="flex flex-col gap-0.5">
                      <span className="inline-flex w-fit items-center gap-1 rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-200">
                        <Eraser className="h-3 w-3" />Dikoreksi {c.correctionCount}×
                      </span>
                      <span className="flex items-center gap-1 text-[11px] text-slate-500">
                        {c.lastCorrection.byName} <RoleChip role={c.lastCorrection.role} /> · {fmtDateTime(c.lastCorrection.at)}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 ring-1 ring-inset ring-slate-200">Asli · belum dikoreksi</span>
                  )}
                </td>
                <td className={cn(SHEET_TD, 'text-center')}>
                  <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(c.taskId); }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50">
                    {c.correctionCount ? 'Lihat / Koreksi' : 'Koreksi'}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function HistoryTable({ rows, onOpen }: { rows: CorrectionHistoryRow[]; onOpen: (taskId: number) => void }) {
  return (
    <div className="max-h-[72vh] overflow-auto rounded-md border border-slate-300 bg-white">
      <table className="w-full min-w-[1100px] border-separate border-spacing-0 text-left">
        <thead>
          <tr>
            <th className={cn(SHEET_TH, 'w-11 text-center')}>No</th>
            <th className={cn(SHEET_TH, 'text-left')}>Waktu koreksi</th>
            <th className={cn(SHEET_TH, 'text-left')}>Oleh</th>
            <th className={cn(SHEET_TH, 'text-left')}>Toko · Tgl closing</th>
            <th className={cn(SHEET_TH, 'text-left')}>Kolom diubah</th>
            <th className={cn(SHEET_TH, 'text-right')}>Total Sales</th>
            <th className={cn(SHEET_TH, 'text-left')}>Alasan</th>
            <th className={cn(SHEET_TH, 'text-center')}>Lampiran</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h, i) => {
            const before = snapshotTotals(h.before).sales;
            const after = snapshotTotals(h.after).sales;
            return (
              <tr key={h.id} onClick={() => onOpen(h.taskId)} className="cursor-pointer bg-white align-top text-[13px] hover:bg-violet-50/40">
                <td className={cn(SHEET_ROW_HEAD, 'w-11')}>{i + 1}</td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap text-slate-700')}>{fmtDateTime(h.at)}</td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap')}>
                  <span className="flex items-center gap-1.5 font-medium text-slate-900">{h.byName} <RoleChip role={h.role} /></span>
                </td>
                <td className={cn(SHEET_TD, 'min-w-52')}>
                  <p className="font-medium text-slate-900"><span className="font-mono text-xs text-slate-500">{h.storeNo}</span> {h.storeName}</p>
                  <p className="text-[11px] text-slate-500">Closing {fmtDateShort(h.date)}</p>
                </td>
                <td className={cn(SHEET_TD, 'min-w-56 text-xs text-slate-700')}>
                  {h.changes.length ? h.changes.map((c) => c.label).join(', ') : <span className="text-slate-400">–</span>}
                </td>
                <td className={cn(SHEET_TD, 'whitespace-nowrap text-right text-xs tabular-nums')}>
                  <span className="text-slate-400 line-through">{num(before)}</span>
                  <span className="block font-bold text-slate-900">{num(after)}</span>
                </td>
                <td className={cn(SHEET_TD, 'max-w-sm text-xs text-slate-700')}><span className="line-clamp-2" title={h.reason}>{h.reason}</span></td>
                <td className={cn(SHEET_TD, 'text-center text-xs text-slate-600')}>{h.attachments.length || '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

'use client';
// components/bin-check/BinProgressDetail.tsx
//
// "Progres Cek Bin" of ONE store for one month (lib/bin-round.ts): the month's figures, then two tabs —
//   Semua bin   every bin of the month as a list — Salah / Benar / Belum dicek (chips + search);
//   Harian      the month day by day: each day's list of 20 bins, right (green) vs with a mistake (yellow)
//               (BinDailyView, `?view=harian`).
// A checked bin — a row of the list or a tile of a day — opens its check result in a modal (BinResultModal: every
// item line BC judged, wrong ones first; ‹ › through the list it came from).
//   Ops    /ops/bin-check/[storeId]       → /api/ops/bin-check/[storeId]       (+ /result for the modal)
//   Audit  /audit/bin-progress/[storeId]  → /api/audit/bin-progress/[storeId]  (+ /result for the modal)
// "Ambil ulang daftar bin" asks BC for the store's bin list again (in the background).

import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, CalendarDays, ChevronRight, DownloadCloud, List, RefreshCw, ScanLine } from 'lucide-react';

import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import PanelPageHeader from '@/components/shared/PanelPageHeader';
import { OpsChipTabs, OpsSearchInput } from '@/components/ops/layout/OpsToolbar';
import {
  DAILY_BIN_COUNT,
  accuracyPct,
  compareBinCodes,
  daysToFinish,
  formatPct,
  isFixed,
  monthLabel,
  pendingBins,
  progressPct,
  shortDay,
  type BinProgressBin,
  type BinProgressDetail as Detail,
  type BinRoundStatus,
} from '@/lib/bin-round';
import {
  BinListLine,
  ErrorCard,
  KpiTile,
  MonthSwitcher,
  PANEL_ROUTES,
  Panel,
  ProgressBar,
  STATUS_LOOK,
  StatusChip,
  accuracyTone,
  currentYearMonth,
  storePageHref,
  useRoundFeed,
  withMonth,
  type RoundPanel,
  type StoreView,
} from './shared';
import BinDailyView from './BinDailyView';
import BinResultModal, { type BinModalItem } from './BinResultModal';

type Filter = 'wrong' | 'correct' | 'pending' | 'all';
const PAGE = 100;

export interface BinProgressDetailProps {
  panel: RoundPanel;
  storeId: number;
  initialMonth?: string;
  initialView?: StoreView;
  tabs?: ReactNode;
}

const VIEWS: { key: StoreView; label: string; icon: typeof List }[] = [
  { key: 'bins', label: 'Semua bin', icon: List },
  { key: 'daily', label: 'Harian', icon: CalendarDays },
];

export default function BinProgressDetail({ panel, storeId, initialMonth, initialView, tabs }: BinProgressDetailProps) {
  const router = useRouter();
  const routes = PANEL_ROUTES[panel];
  const apiBase = routes.api;
  const scope = routes.scope;
  const backHref = (ym: string) => withMonth(routes.page, ym);
  const selfHref = (ym: string, v: StoreView) => storePageHref(`${routes.page}/${storeId}`, ym, v);
  const [month, setMonth] = useState(initialMonth ?? currentYearMonth());
  const [view, setView] = useState<StoreView>(initialView ?? 'bins');
  const [modal, setModal] = useState<{ items: BinModalItem[]; index: number; context?: string } | null>(null);
  const { data, error, loading, reload } = useRoundFeed<Detail>(`${apiBase}/${storeId}?month=${month}`);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [syncing, setSyncing] = useState(false);

  const changeMonth = (ym: string) => {
    setMonth(ym);
    setLimit(PAGE);
    setModal(null);
    router.replace(selfHref(ym, view), { scroll: false });
  };

  const changeView = (v: StoreView) => {
    setView(v);
    router.replace(selfHref(month, v), { scroll: false });
  };

  const bins = useMemo(() => data?.bins ?? [], [data]);
  const counts = useMemo(
    () => ({
      wrong: bins.filter((b) => b.status === 'wrong').length,
      correct: bins.filter((b) => b.status === 'correct').length,
      pending: bins.filter((b) => b.status === 'pending').length,
      all: bins.length,
    }),
    [bins],
  );
  // Start on the wrong bins when there are any, else on the ones still to check.
  const active: Filter = filter ?? (counts.wrong ? 'wrong' : counts.pending ? 'pending' : 'all');

  const shown = useMemo(() => {
    const needle = q.trim().toUpperCase();
    const list = bins.filter((b) => (active === 'all' || b.status === active) && (!needle || b.binCode.includes(needle)));
    const order: Record<BinRoundStatus, number> = { wrong: 0, pending: 1, correct: 2 };
    return list.sort((a, b) =>
      active === 'all'
        ? order[a.status] - order[b.status] || compareBinCodes(a.binCode, b.binCode)
        : active === 'pending'
          ? compareBinCodes(a.binCode, b.binCode)
          : (b.firstCheckedOn ?? '').localeCompare(a.firstCheckedOn ?? '') || compareBinCodes(a.binCode, b.binCode),
    );
  }, [bins, active, q]);

  const s = data?.stats ?? null;
  const isCurrent = month === currentYearMonth();

  const syncBins = async () => {
    setSyncing(true);
    try {
      const res = await fetch(`${apiBase}/${storeId}`, { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; queued?: boolean; error?: string };
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
      toast.success(json.queued ? 'Daftar bin sedang diambil dari BC — muat ulang dalam 1–2 menit.' : 'Daftar bin sedang diambil dari BC.');
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal meminta daftar bin.');
    } finally {
      setSyncing(false);
    }
  };

  // A row of the list opens its result; ‹ › step through the checked bins of the list as filtered + sorted.
  const openFromList = (code: string) => {
    const checked = shown.filter((b) => b.status !== 'pending');
    const index = checked.findIndex((b) => b.binCode === code);
    if (index < 0) return;
    const filterLabel = { wrong: 'Salah', correct: 'Benar', pending: 'Belum dicek', all: 'Semua' }[active];
    setModal({ items: checked.map((b) => ({ binCode: b.binCode, bin: b })), index, context: `Semua bin · ${filterLabel}` });
  };

  const title = data ? `${data.store.storeNo} · ${data.store.name}` : 'Progres Cek Bin';

  return (
    <div className="min-h-full bg-slate-50">
      <PanelPageHeader
        scope={scope}
        title={<><ScanLine />{title}</>}
        subtitle={`${data?.store.areaName ? `${data.store.areaName} · ` : ''}Progres cek bin ${monthLabel(month)}`}
        tabs={tabs}
        hideTabsOnPhone
        wideActions
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={backHref(month)}
              className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" /> Semua toko
            </Link>
            <MonthSwitcher value={month} onChange={changeMonth} />
            <button
              type="button"
              onClick={() => reload(true)}
              disabled={loading}
              aria-label="Muat ulang dari BC"
              title="Baca ulang hasil scan dari BC"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
            </button>
          </div>
        }
      />

      <div className="space-y-3 p-3 pb-8 sm:space-y-4 sm:p-6 lg:p-8">
        {error && !data && <ErrorCard message={error} onRetry={() => reload()} />}

        {data && (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <BinListLine sync={data.binList} excluded={isCurrent ? data.excludedBins : undefined} />
              {data.finalizedAt && <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-bold', TONES.neutral.chip)}>Bulan ditutup · angka tersimpan</span>}
              {data.resultsState && data.resultsState !== 'ok' && (
                <span className={cn('inline-flex items-center gap-1 text-xs font-semibold', TONES.warning.text)}>
                  <AlertTriangle className="h-3.5 w-3.5" /> Hasil scan BC belum bisa dibaca — angka dari bacaan terakhir
                </span>
              )}
              {isCurrent && (
                <button
                  type="button"
                  onClick={syncBins}
                  disabled={syncing || data.binList.state === 'syncing'}
                  className="ml-auto flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  <DownloadCloud className="h-4 w-4" /> Ambil ulang daftar bin
                </button>
              )}
            </div>

            {!s || s.totalBins === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-10 text-center text-sm text-slate-500">
                {isCurrent
                  ? 'Belum ada daftar bin untuk toko ini. Daftar diambil dari BC otomatis — muat ulang sebentar lagi.'
                  : `Tidak ada data cek bin untuk ${monthLabel(month)}.`}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                  <KpiTile label="Total bin" value={s.totalBins.toLocaleString('id-ID')} hint="bin di BC bulan ini" />
                  <KpiTile label="Sudah dicek" value={formatPct(progressPct(s))} tone="active" hint={`${s.checkedBins.toLocaleString('id-ID')} bin`}>
                    <ProgressBar pct={progressPct(s)} className="mt-2" />
                  </KpiTile>
                  <KpiTile label="Benar" value={s.correctBins.toLocaleString('id-ID')} tone="success" hint="cek pertama" />
                  <KpiTile
                    label="Salah"
                    value={s.wrongBins.toLocaleString('id-ID')}
                    tone="danger"
                    hint={s.fixedBins ? `${s.fixedBins} sudah diperbaiki` : 'cek pertama'}
                  />
                  <KpiTile
                    label="Belum dicek"
                    value={pendingBins(s).toLocaleString('id-ID')}
                    hint={isCurrent && pendingBins(s) ? `±${daysToFinish(pendingBins(s))} hari lagi (${DAILY_BIN_COUNT}/hari)` : isCurrent ? 'semua sudah dicek' : 'tidak dicek bulan itu'}
                  />
                  <KpiTile label="Akurasi" value={formatPct(accuracyPct(s))} tone={accuracyTone(accuracyPct(s))} hint="bin benar ÷ bin dicek" />
                </div>

                <div role="tablist" aria-label="Tampilan" className="flex w-full rounded-xl bg-slate-200/60 p-1 sm:inline-flex sm:w-auto">
                  {VIEWS.map(({ key, label, icon: Icon }) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={view === key}
                      onClick={() => changeView(key)}
                      className={cn(
                        'flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-bold transition sm:flex-none',
                        view === key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700',
                      )}
                    >
                      <Icon className="h-4 w-4" />
                      {label}
                      {key === 'daily' && data.todayList && isCurrent && (
                        <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-black tabular-nums text-slate-500" title="Bin hari ini yang sudah di-scan">
                          {data.todayList.checked}/{data.todayList.bins.length}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {view === 'daily' ? (
                  <BinDailyView detail={data} onOpenBin={(items, index, context) => setModal({ items, index, context })} />
                ) : (
                <Panel title="Semua bin bulan ini" meta={`${counts.all.toLocaleString('id-ID')} bin`}>
                  <div className="space-y-2 border-b border-slate-100 px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <OpsChipTabs<Filter>
                        items={[
                          { key: 'wrong', label: 'Salah', count: counts.wrong, tone: 'rose' },
                          { key: 'correct', label: 'Benar', count: counts.correct, tone: 'emerald' },
                          { key: 'pending', label: 'Belum dicek', count: counts.pending, tone: 'slate' },
                          { key: 'all', label: 'Semua', count: counts.all },
                        ]}
                        value={active}
                        onChange={(f) => {
                          setFilter(f);
                          setLimit(PAGE);
                        }}
                      />
                      <OpsSearchInput value={q} onChange={(v) => { setQ(v); setLimit(PAGE); }} placeholder="Cari kode bin…" className="max-w-xs" />
                    </div>
                  </div>
                  {shown.length === 0 ? (
                    <p className="px-5 py-8 text-center text-sm text-slate-500">Tidak ada bin di sini.</p>
                  ) : (
                    <BinTable bins={shown.slice(0, limit)} onOpen={openFromList} />
                  )}
                  {shown.length > limit && (
                    <div className="border-t border-slate-100 px-5 py-3 text-center">
                      <button type="button" onClick={() => setLimit((n) => n + PAGE * 3)} className="text-sm font-bold text-indigo-600 hover:text-indigo-800">
                        Tampilkan lebih banyak ({(shown.length - limit).toLocaleString('id-ID')} lagi)
                      </button>
                    </div>
                  )}
                </Panel>
                )}
              </>
            )}

            <BinResultModal
              apiBase={`${apiBase}/${storeId}`}
              storeLabel={`${data.store.storeNo} · ${data.store.name}`}
              items={modal?.items ?? []}
              index={modal ? modal.index : null}
              onIndexChange={(index) => setModal((m) => (m && index != null ? { ...m, index } : null))}
              context={modal?.context}
            />
          </>
        )}

        {loading && !data && <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />}
      </div>
    </div>
  );
}

const TH = 'px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-slate-400';
const TD = 'px-3 py-2.5 align-top';

function BinTable({ bins, onOpen }: { bins: BinProgressBin[]; onOpen: (code: string) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="bg-slate-50">
          <tr>
            <th className={cn(TH, 'pl-5')}>Bin</th>
            <th className={TH}>Status</th>
            <th className={TH}>Dicek</th>
            <th className={TH}>Hasil terakhir</th>
            <th className={cn(TH, 'text-right')}>Item salah</th>
            <th className={TH}>Di daftar harian</th>
            <th className={cn(TH, 'pr-5 text-right')}>Isi bin (BC)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {bins.map((b) => {
            // A checked bin (right or wrong) opens its check result.
            const clickable = b.status !== 'pending';
            const fixed = isFixed(b);
            const open = () => onOpen(b.binCode);
            return (
              <tr
                key={b.binCode}
                className={cn(clickable && 'cursor-pointer hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none')}
                onClick={clickable ? open : undefined}
                onKeyDown={
                  clickable
                    ? (e) => {
                        if (e.key !== 'Enter' && e.key !== ' ') return;
                        e.preventDefault();
                        open();
                      }
                    : undefined
                }
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable ? `Hasil cek bin ${b.binCode}` : undefined}
              >
                <td className={cn(TD, 'pl-5')}>
                  <div className="flex items-center gap-1.5">
                    {clickable ? <ChevronRight className="h-3.5 w-3.5 text-slate-400" /> : <span className="w-3.5" />}
                    <span className="font-mono text-xs font-bold text-slate-900">{b.binCode}</span>
                    {!b.inBc && <span className="text-[10px] font-semibold text-slate-400">(tidak ada lagi di BC)</span>}
                  </div>
                </td>
                <td className={TD}>
                  <StatusChip status={b.status} />
                </td>
                <td className={cn(TD, 'whitespace-nowrap text-xs text-slate-600')}>
                  {b.firstCheckedOn ? (
                    <>
                      {shortDay(b.firstCheckedOn)}
                      {b.checkDays > 1 && <span className="text-slate-400"> · {b.checkDays}× scan</span>}
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td className={cn(TD, 'whitespace-nowrap text-xs')}>
                  {b.lastResult && b.lastCheckedOn && b.lastCheckedOn !== b.firstCheckedOn ? (
                    <span className={cn('font-semibold', TONES[STATUS_LOOK[b.lastResult].tone].text)}>
                      {fixed ? 'Sudah diperbaiki' : STATUS_LOOK[b.lastResult].label} · {shortDay(b.lastCheckedOn)}
                    </span>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </td>
                <td className={cn(TD, 'text-right font-bold tabular-nums', b.firstWrongCount ? TONES.danger.strong : 'text-slate-300')}>
                  {b.status === 'wrong' ? b.firstWrongCount.toLocaleString('id-ID') : '—'}
                </td>
                <td className={cn(TD, 'whitespace-nowrap text-xs text-slate-600')}>
                  {b.timesAssigned ? `${b.timesAssigned}× · terakhir ${shortDay(b.lastAssignedOn)}` : <span className="text-slate-300">belum</span>}
                </td>
                <td className={cn(TD, 'pr-5 text-right text-xs tabular-nums text-slate-500')}>
                  {b.itemLines != null ? `${b.itemLines.toLocaleString('id-ID')} item · ${(b.quantity ?? 0).toLocaleString('id-ID')} qty` : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

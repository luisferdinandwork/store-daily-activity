'use client';
// components/bin-check/BinResultModal.tsx
//
// "Progres Cek Bin" store page → ONE bin's check result, opened from either tab (a row of "Semua bin", a tile of
// "Harian"). What BC answered for the bin on the day it was checked: every item line with BC's own status names,
// the WRONG items first (yellow, the mistaken cell marked, a stripe in the mistake's colour), the right ones behind
// "Tampilkan N item benar". A bin scanned again later can be switched to that scan (Cek pertama · Scan terakhir).
// ‹ › (or the arrow keys) step through the bins of the list it was opened from.
//
// Data: GET <api>/<storeId>/result?bin&date (lib/bin-round-routes.ts → handleBinResult; one BC read per store-day,
// cached). When BC can't answer, the item lines saved with the month (the first check's wrong ones) stand in.

import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, CircleDashed, Loader2, RefreshCw, ScanLine } from 'lucide-react';

import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { BIN_CHECK_REASON_META, skuToken, type BinCheckReason } from '@/lib/bin-check';
import { actualBins, detailSku, lineHighlights, type BinDayResult, type BinDetailLine } from '@/lib/bin-check-detail';
import { isFixed, type BinProgressBin } from '@/lib/bin-round';
import { DAY_TILE_LOOK, REASON_TONE, STATUS_LOOK, dayLabel } from './shared';

export interface BinModalItem {
  binCode: string;
  /** The round's record of the bin this month (status, first / last check, saved wrong lines); null = none. */
  bin: BinProgressBin | null;
}

export interface BinResultModalProps {
  /** `<panel api>/<storeId>` — the result route is `${apiBase}/result`. */
  apiBase: string;
  storeLabel: string;
  items: BinModalItem[];
  /** Open item, null = closed. */
  index: number | null;
  onIndexChange: (index: number | null) => void;
  /** Where it was opened from, e.g. "Daftar Sen, 24 Nov". */
  context?: string;
}

/** One item line as the modal draws it — from BC's live answer or from the month's saved snapshot. */
interface ShownLine {
  key: string;
  sku: string;
  uom: string;
  wrong: boolean;
  reason: BinCheckReason | null;
  /** BC's status text ("" = a right line). */
  status: string;
  scanQuantity: number | null;
  binQuantity: number | null;
  actual: string[];
  markScan: boolean;
  markBins: boolean;
  extra: [string, string][];
}

const nf = (n: number | null) => (n == null ? '—' : n.toLocaleString('id-ID'));

/** Extra BC fields worth a column (a price BC adds later); its bookkeeping fields (dateKey, ids, line no.) are not. */
const showExtra = (key: string) => !/date|^id$|systemid|etag|^lineno$|^entryno$/i.test(key);

function fromBc(l: BinDetailLine): ShownLine {
  const mark = lineHighlights(l);
  return {
    key: `bc-${l.no}`,
    sku: detailSku(l),
    uom: l.unitOfMeasureCode,
    wrong: l.wrong,
    reason: l.reason,
    status: l.status,
    scanQuantity: l.scanQuantity,
    binQuantity: l.binQuantity,
    actual: actualBins(l),
    markScan: mark.scanQuantity,
    markBins: mark.actualBinCodes,
    extra: Object.entries(l.extra)
      .filter(([k, v]) => showExtra(k) && v != null && v !== '')
      .map(([k, v]) => [k, String(v)]),
  };
}

function fromSnapshot(bin: BinProgressBin): ShownLine[] {
  return bin.wrongLines.map((w, i) => {
    const mark = lineHighlights({
      wrong: true,
      reason: w.reason,
      binCode: bin.binCode,
      actualBinCodes: w.actualBinCodes.join('|'),
      scanQuantity: w.scanQuantity,
      binQuantity: w.binQuantity,
    });
    return {
      key: `snap-${i}`,
      sku: skuToken(w.itemNo, w.variantCode) || '—',
      uom: w.unitOfMeasureCode,
      wrong: true,
      reason: w.reason,
      status: w.statusText ?? BIN_CHECK_REASON_META[w.reason].label,
      scanQuantity: w.scanQuantity,
      binQuantity: w.binQuantity,
      actual: w.actualBinCodes,
      markScan: mark.scanQuantity,
      markBins: mark.actualBinCodes,
      extra: [],
    };
  });
}

type Loaded = { url: string; data: BinDayResult | null; error: string | null };

// Answers read in the last minute (stepping back and forth through a day's bins costs nothing).
const answers = new Map<string, { at: number; data: BinDayResult }>();
const ANSWER_TTL_MS = 60_000;

export default function BinResultModal({ apiBase, storeLabel, items, index, onIndexChange, context }: BinResultModalProps) {
  const open = index != null && index >= 0 && index < items.length;
  const pos = open ? index : 0;
  const item = open ? items[index] : null;
  const bin = item?.bin ?? null;
  const firstDay = bin?.firstCheckedOn ?? null;
  const lastDay = bin?.lastCheckedOn && bin.lastCheckedOn !== firstDay ? bin.lastCheckedOn : null;

  // Which scan is shown; back to the first check whenever another bin opens.
  const [which, setWhich] = useState<{ code: string | null; scan: 'first' | 'last' }>({ code: null, scan: 'first' });
  const scan = which.code === item?.binCode ? which.scan : 'first';
  const day = scan === 'last' && lastDay ? lastDay : firstDay;

  const url = item && day ? `${apiBase}/result?bin=${encodeURIComponent(item.binCode)}&date=${day}` : null;
  const [tick, setTick] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [showRight, setShowRight] = useState<string | null>(null);

  useEffect(() => {
    if (!url) return;
    const cachedAnswer = answers.get(url);
    const hit = tick === 0 && cachedAnswer && Date.now() - cachedAnswer.at < ANSWER_TTL_MS ? cachedAnswer.data : undefined;
    let alive = true;
    const run = hit
      ? Promise.resolve(hit)
      : fetch(`${url}${tick ? '&refresh=1' : ''}`, { cache: 'no-store' }).then(async (res) => {
          const json = (await res.json().catch(() => ({}))) as { success?: boolean; data?: BinDayResult; error?: string };
          if (!res.ok || !json.success || !json.data) throw new Error(json.error || `Gagal memuat hasil cek bin (HTTP ${res.status}).`);
          if (json.data.state === 'ok') answers.set(url, { at: Date.now(), data: json.data });
          return json.data;
        });
    run
      .then((data) => alive && setLoaded({ url, data, error: null }))
      .catch((e: unknown) => alive && setLoaded({ url, data: null, error: e instanceof Error ? e.message : 'Gagal memuat.' }));
    return () => {
      alive = false;
    };
  }, [url, tick]);

  const result = loaded?.url === url ? loaded.data : null;
  const error = loaded?.url === url ? loaded.error : null;
  const loading = !!url && loaded?.url !== url;

  // ‹ › and the arrow keys.
  const prev = open && index > 0 ? () => onIndexChange(index - 1) : undefined;
  const next = open && index < items.length - 1 ? () => onIndexChange(index + 1) : undefined;
  const count = items.length;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft' && pos > 0) onIndexChange(pos - 1);
      if (e.key === 'ArrowRight' && pos < count - 1) onIndexChange(pos + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, pos, count, onIndexChange]);

  const bcOk = result?.state === 'ok';
  const { wrong, right, fromSaved } = useMemo(() => {
    if (bcOk && result) return { wrong: result.wrongLines.map(fromBc), right: result.rightLines.map(fromBc), fromSaved: false };
    // BC can't answer: the first check's wrong lines saved with the month.
    if (result && bin && scan === 'first' && bin.status === 'wrong') return { wrong: fromSnapshot(bin), right: [], fromSaved: true };
    return { wrong: [] as ShownLine[], right: [] as ShownLine[], fromSaved: false };
  }, [bcOk, result, bin, scan]);

  // The verdict of the scan shown: BC's answer, else the round's record.
  const verdict: 'correct' | 'wrong' | 'not_scanned' | null = bcOk
    ? !result.scanned
      ? 'not_scanned'
      : result.wrongLines.length
        ? 'wrong'
        : 'correct'
    : bin && bin.status !== 'pending'
      ? scan === 'last'
        ? (bin.lastResult ?? bin.status)
        : bin.status
      : bin
        ? 'not_scanned'
        : null;
  const wrongCount = bcOk ? result.wrongLines.length : scan === 'first' ? (bin?.firstWrongCount ?? 0) : 0;
  const rightOpen = showRight === url || wrong.length === 0;
  const scanQty = bcOk ? [...result.wrongLines, ...result.rightLines].reduce((s, l) => s + (l.scanQuantity ?? 0), 0) : null;
  const binQty = bcOk ? [...result.wrongLines, ...result.rightLines].reduce((s, l) => s + (l.binQuantity ?? 0), 0) : null;
  const extraColumns = bcOk ? result.extraColumns.filter(showExtra) : [];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onIndexChange(null)}>
      <DialogContent className="flex max-h-[min(90vh,820px)] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        {item && (
          <>
            <header className="border-b border-slate-100 px-5 pb-3 pt-4 pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <ScanLine className="h-4 w-4 text-slate-400" />
                <DialogTitle className="break-all font-mono text-lg font-black text-slate-900">{item.binCode}</DialogTitle>
                {verdict && <VerdictChip verdict={verdict} wrongCount={wrongCount} />}
                {bin && isFixed(bin) && (
                  <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-bold', TONES.success.chip)}>Sudah diperbaiki</span>
                )}
              </div>
              <DialogDescription className="mt-1 text-xs text-slate-500">
                {storeLabel}
                {context ? ` · ${context}` : ''}
                {firstDay ? ` · cek pertama ${dayLabel(firstDay)}` : ' · belum di-scan bulan ini'}
                {bin && bin.checkDays > 1 ? ` · ${bin.checkDays}× di-scan` : ''}
              </DialogDescription>

              {lastDay && (
                <div role="tablist" aria-label="Scan" className="mt-3 inline-flex rounded-xl bg-slate-100 p-1">
                  {(
                    [
                      ['first', 'Cek pertama', firstDay, bin?.status],
                      ['last', 'Scan terakhir', lastDay, bin?.lastResult],
                    ] as const
                  ).map(([key, label, d, res]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={scan === key}
                      onClick={() => setWhich({ code: item.binCode, scan: key })}
                      className={cn(
                        'flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition',
                        scan === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700',
                      )}
                    >
                      {res && res !== 'pending' && <span className={cn('h-2 w-2 rounded-full', TONES[DAY_TILE_LOOK[res].tone].dot)} />}
                      {label} · {dayLabel(d)}
                    </button>
                  ))}
                </div>
              )}
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {!day ? (
                <Empty icon={CircleDashed} text="Bin ini belum di-scan bulan ini — belum ada hasil cek." />
              ) : loading ? (
                <div className="flex items-center justify-center gap-2 px-5 py-14 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" /> Membaca hasil scan dari BC…
                </div>
              ) : error ? (
                <div className={cn('m-5 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm', TONES.danger.chip)}>
                  <AlertTriangle className="h-4 w-4" />
                  <span className="flex-1">{error}</span>
                  <button type="button" onClick={() => setTick((t) => t + 1)} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-slate-700 ring-1 ring-slate-200">
                    Coba lagi
                  </button>
                </div>
              ) : (
                <>
                  {!bcOk && (
                    <div className={cn('mx-5 mt-4 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs', TONES.warning.chip)}>
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                      <span>
                        {result?.state === 'not_configured' ? 'Koneksi ke BC belum diatur' : 'BC belum bisa dibaca sekarang'}
                        {fromSaved ? ' — yang tampil: barang salah yang tersimpan dari cek pertama.' : ' — detail barang belum bisa ditampilkan.'}
                      </span>
                    </div>
                  )}

                  {bcOk && (
                    <div className="grid grid-cols-3 gap-2 px-5 pt-4">
                      <Figure label="Item" value={nf(result.wrongLines.length + result.rightLines.length)} />
                      <Figure label="Item salah" value={nf(result.wrongLines.length)} className={result.wrongLines.length ? TONES.warning.strong : undefined} />
                      <Figure label="Qty scan / bin" value={`${nf(scanQty)} / ${nf(binQty)}`} />
                    </div>
                  )}

                  {bcOk && !result.scanned ? (
                    <Empty icon={CircleDashed} text={`BC tidak punya scan bin ini pada ${dayLabel(day)}.`} />
                  ) : (
                    <div className="px-5 pb-5 pt-4">
                      {wrong.length > 0 && <LineList lines={wrong} extraColumns={extraColumns} />}
                      {right.length > 0 && (
                        <>
                          {wrong.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setShowRight(rightOpen ? null : url)}
                              className="mt-3 flex min-h-9 items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-800"
                            >
                              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', rightOpen && 'rotate-180')} />
                              {rightOpen ? 'Sembunyikan item benar' : `Tampilkan ${right.length} item benar`}
                            </button>
                          )}
                          {rightOpen && <LineList lines={right} extraColumns={extraColumns} className={wrong.length ? 'mt-2' : undefined} />}
                        </>
                      )}
                      {bcOk && wrong.length === 0 && right.length === 0 && <p className="py-6 text-center text-sm text-slate-500">Bin ini di-scan kosong — tidak ada item.</p>}
                      {!bcOk && !fromSaved && verdict === 'correct' && (
                        <p className="py-6 text-center text-sm text-slate-500">Hasil cek: semua item di bin ini benar.</p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <footer className="flex items-center gap-2 border-t border-slate-100 px-3 py-2.5">
              <NavButton onClick={prev} label="Bin sebelumnya" side="prev" name={prev ? items[pos - 1].binCode : undefined} />
              <span className="flex-1 text-center text-xs font-semibold tabular-nums text-slate-400">
                {pos + 1} / {items.length}
              </span>
              {bcOk && (
                <button
                  type="button"
                  onClick={() => setTick((t) => t + 1)}
                  aria-label="Baca ulang dari BC"
                  title="Baca ulang dari BC"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              )}
              <NavButton onClick={next} label="Bin berikutnya" side="next" name={next ? items[pos + 1].binCode : undefined} />
            </footer>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function VerdictChip({ verdict, wrongCount }: { verdict: 'correct' | 'wrong' | 'not_scanned'; wrongCount: number }) {
  const tone = TONES[DAY_TILE_LOOK[verdict].tone];
  const label = verdict === 'wrong' ? `Ada kesalahan${wrongCount ? ` · ${wrongCount} item` : ''}` : verdict === 'correct' ? STATUS_LOOK.correct.label : 'Tidak di-scan';
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-bold', tone.chip)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />
      {label}
    </span>
  );
}

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <p className="truncate text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={cn('text-base font-black tabular-nums text-slate-900', className)}>{value}</p>
    </div>
  );
}

function Empty({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <p className="flex items-center justify-center gap-2 px-5 py-14 text-center text-sm text-slate-500">
      <Icon className="h-4 w-4 flex-shrink-0" /> {text}
    </p>
  );
}

function LineChip({ line }: { line: ShownLine }) {
  const tone = TONES[line.wrong ? REASON_TONE[line.reason ?? 'unknown'] : 'success'];
  const label = !line.wrong ? 'Benar' : BIN_CHECK_REASON_META[line.reason ?? 'unknown'].label;
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold', tone.chip)} title={line.status || undefined}>
      <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />
      {label}
    </span>
  );
}

/** Phone: a card per item. From `sm`: a table with BC's column names. */
function LineList({ lines, extraColumns, className }: { lines: ShownLine[]; extraColumns: string[]; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-xl border border-slate-200', className)}>
      <ul className="divide-y divide-slate-100 sm:hidden">
        {lines.map((l) => (
          <li key={l.key} className={cn('relative py-2.5 pl-4 pr-3', l.wrong && TONES.warning.tint)}>
            {l.wrong && <span className={cn('absolute inset-y-0 left-0 w-1', TONES[REASON_TONE[l.reason ?? 'unknown']].dot)} aria-hidden />}
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 break-all font-mono text-[13px] font-bold text-slate-900">{l.sku}</p>
              <LineChip line={l} />
            </div>
            <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
              <dt className="text-slate-400">Qty Scan / BIN</dt>
              <dd className="tabular-nums text-slate-700">
                <b className={l.wrong && l.markScan ? TONES.danger.strong : undefined}>{nf(l.scanQuantity)}</b> / <b>{nf(l.binQuantity)}</b>
                {l.uom ? ` ${l.uom}` : ''}
              </dd>
              {l.actual.length > 0 && (
                <>
                  <dt className="text-slate-400">Actual Bin</dt>
                  <dd className={cn('break-words font-mono', l.wrong && l.markBins ? cn('font-bold', TONES.active.strong) : 'text-slate-700')}>{l.actual.join(' · ')}</dd>
                </>
              )}
              {l.extra.map(([k, v]) => (
                <Fragment key={k}>
                  <dt className="font-mono text-slate-400">{k}</dt>
                  <dd className="tabular-nums text-slate-700">{v}</dd>
                </Fragment>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-left">SKU</th>
              <th className="px-3 py-2 text-left">UoM</th>
              <th className="px-3 py-2 text-left">Actual Bin</th>
              <th className="px-3 py-2 text-right">Qty Scan</th>
              <th className="px-3 py-2 text-right">Qty BIN</th>
              {extraColumns.map((c) => (
                <th key={c} className="px-3 py-2 text-right font-mono normal-case">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l) => (
              <tr key={l.key} className={cn(l.wrong && TONES.warning.tint)}>
                <td className="relative px-3 py-1.5">
                  {l.wrong && <span className={cn('absolute inset-y-0 left-0 w-1', TONES[REASON_TONE[l.reason ?? 'unknown']].dot)} aria-hidden />}
                  <LineChip line={l} />
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 font-mono font-semibold text-slate-800">{l.sku}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">{l.uom || '—'}</td>
                <td className={cn('px-3 py-1.5 font-mono', l.wrong && l.markBins ? cn('font-bold', TONES.active.strong) : 'text-slate-600')}>
                  {l.actual.length ? l.actual.map((b) => <div key={b}>{b}</div>) : '—'}
                </td>
                <td className={cn('px-3 py-1.5 text-right tabular-nums', l.wrong && l.markScan && cn('font-extrabold', TONES.danger.strong))}>{nf(l.scanQuantity)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums text-slate-700">{nf(l.binQuantity)}</td>
                {extraColumns.map((c) => (
                  <td key={c} className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-slate-600">
                    {l.extra.find(([k]) => k === c)?.[1] ?? '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function NavButton({ onClick, label, side, name }: { onClick?: () => void; label: string; side: 'prev' | 'next'; name?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      aria-label={label}
      className={cn(
        'flex h-9 min-w-0 max-w-[40%] items-center gap-1 rounded-lg px-2 text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent',
        side === 'next' && 'flex-row-reverse',
      )}
    >
      {side === 'prev' ? <ChevronLeft className="h-4 w-4 flex-shrink-0" /> : <ChevronRight className="h-4 w-4 flex-shrink-0" />}
      <span className="truncate font-mono">{name ?? ''}</span>
    </button>
  );
}

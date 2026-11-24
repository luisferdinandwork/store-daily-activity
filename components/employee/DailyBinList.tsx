'use client';
// components/employee/DailyBinList.tsx
//
// Cek Bin · "Bin hari ini": the 20 bins the store scans in BC today (monthly bin round, lib/bin-round.ts) —
// numbered in walking order, each Belum di-scan / Benar / Salah from BC's scans, with the month's progress on top.
// A bin that was checked never comes back this month, so the list is different every day. While the store's bin
// list is still being read from BC the card says so and tries again by itself.
//
// A bin with a check result is green when BC found it right and yellow when it found a mistake. The task is done
// once EVERY bin of the list has a result (binHasResult in lib/bin-round.ts). The page is told through
// `onProgress` and records the task; the server re-checks it.
//
// A checked bin can be tapped: its detail (BottomSheet) is what BC judged wrong in THAT bin, as one small table per
// kind of mistake (the same sections the Ops task detail shows for the whole store — BinCheckResults).
//
// GET /api/employee/tasks/cek-bin/bins?taskId=…     the list
// GET /api/employee/tasks/cek-bin/results?taskId=…  BC's result of the day (same access rule)

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ChevronRight, CircleDashed, CloudOff, Loader2, MapPin, RefreshCw, TriangleAlert } from 'lucide-react';

import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import { groupIssuesByReason, type BinCheckResult } from '@/lib/bin-check';
import {
  binHasResult,
  formatPct,
  monthLabel,
  normalizeBinCode,
  pendingBins,
  progressPct,
  scannedBinCodes,
  shortDay,
  type BinRoundStatus,
  type EmployeeBinRound,
} from '@/lib/bin-round';
import { BottomSheet, Card, Notice, Section, SkeletonBlocks } from '@/components/employee/ui';
import { ReasonSection } from '@/components/employee/BinCheckResults';

/** While the bin list is being read from BC: ask again this often, this many times. */
const PREPARING_RETRY_MS = 30_000;
const PREPARING_RETRIES = 8;

/** What the page needs to know to record the task. */
export interface BinScanSummary {
  /** Every bin of the list has a check result, or there is nothing to scan today. */
  complete: boolean;
}

function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn(className, 'animate-spin')} />;
}

const LOOK: Record<BinRoundStatus, { label: string; icon: typeof CheckCircle2; tile: string; text: string }> = {
  pending: { label: 'Belum di-scan', icon: CircleDashed, tile: 'border-border bg-card', text: TONES.muted.text },
  correct: { label: 'Benar', icon: CheckCircle2, tile: `${TONES.success.border} ${TONES.success.tint}`, text: TONES.success.text },
  // A mistake is yellow (by request 2026-11-24), not red: the bin was checked, only some items need another look.
  wrong: { label: 'Salah', icon: TriangleAlert, tile: `${TONES.warning.border} ${TONES.warning.tint}`, text: TONES.warning.text },
};

async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  const json = (await res.json()) as { success?: boolean; data?: T };
  if (!res.ok || !json.success || !json.data) throw new Error(`HTTP ${res.status}`);
  return json.data;
}

export default function DailyBinList({ taskId, onProgress }: { taskId: string; onProgress?: (summary: BinScanSummary) => void }) {
  const [data, setData] = useState<EmployeeBinRound | null>(null);
  const [result, setResult] = useState<BinCheckResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [openBin, setOpenBin] = useState<string | null>(null);
  const retries = useRef(0);

  // `loading` starts true, so the first load needs no setState before its first await.
  const fetchAll = useCallback(async (force: boolean) => {
    const bins = `/api/employee/tasks/cek-bin/bins?taskId=${encodeURIComponent(taskId)}`;
    const results = `/api/employee/tasks/cek-bin/results?taskId=${encodeURIComponent(taskId)}${force ? '&refresh=1' : ''}`;
    try {
      // The results feed never blocks the list: without it the bins still show, just without quantities.
      const [binsRes, resultRes] = await Promise.allSettled([
        fetchJson<EmployeeBinRound>(bins, 60_000),
        fetchJson<BinCheckResult>(results, 30_000),
      ]);
      if (binsRes.status === 'fulfilled') {
        setData(binsRes.value);
        setFailed(false);
      } else {
        console.error('[DailyBinList] load error:', binsRes.reason);
        setFailed(true);
      }
      if (resultRes.status === 'fulfilled') setResult(resultRes.value);
      else console.error('[DailyBinList] results error:', resultRes.reason);
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  /** Reload on demand (button / retry): show the spinner first, `force` also skips the server's short cache. */
  const load = useCallback(async (force = false) => {
    setLoading(true);
    await fetchAll(force);
  }, [fetchAll]);

  useEffect(() => { fetchAll(false); }, [fetchAll]);

  // The store's bin list is still coming from BC: try again a few times by itself.
  useEffect(() => {
    if (data?.state !== 'preparing' || retries.current >= PREPARING_RETRIES) return;
    const t = setTimeout(() => { retries.current += 1; load(); }, PREPARING_RETRY_MS);
    return () => clearTimeout(t);
  }, [data, load]);

  const list = data?.list ?? null;
  const month = data?.month ?? null;

  // What BC's result of the day says per bin: it is fresher than the month data the list statuses come from (which
  // BC's scans reach at most once a minute), so a bin scanned a moment ago already shows its colour.
  const scannedToday = useMemo(() => scannedBinCodes(result?.state === 'ok' ? result.bins : []), [result]);
  const mistakesByBin = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of result?.state === 'ok' ? result.issues : []) {
      const code = normalizeBinCode(i.binCode);
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return counts;
  }, [result]);

  /** pending / correct (green) / wrong (yellow) and, for wrong, how many items. */
  const lookOf = (bin: { binCode: string; status: BinRoundStatus; wrongCount: number }) => {
    const code = normalizeBinCode(bin.binCode);
    const mistakes = mistakesByBin.get(code) ?? 0;
    if (bin.status !== 'pending') return { status: bin.status, wrongCount: bin.wrongCount };
    if (!scannedToday.has(code)) return { status: 'pending' as const, wrongCount: 0 };
    return mistakes > 0 ? { status: 'wrong' as const, wrongCount: mistakes } : { status: 'correct' as const, wrongCount: 0 };
  };

  const checkedCount = list ? list.bins.filter((b) => binHasResult(b, scannedToday.has(normalizeBinCode(b.binCode)))).length : 0;
  // Nothing to hand out (no bins in BC / list unreadable / month all checked) never holds the task back; a list that
  // is still being prepared does.
  const nothingToScan = !!data && data.state !== 'preparing' && (!list || list.bins.length === 0);
  const complete = !!data && (nothingToScan || (!!list && list.bins.length > 0 && checkedCount === list.bins.length));

  const onProgressRef = useRef(onProgress);
  useEffect(() => { onProgressRef.current = onProgress; }, [onProgress]);
  useEffect(() => { onProgressRef.current?.({ complete }); }, [complete]);

  const refresh = (
    <button
      type="button"
      onClick={() => load(true)}
      disabled={loading}
      aria-label="Muat ulang daftar bin"
      className="flex h-7 items-center gap-1 rounded-lg bg-secondary px-2 text-[11px] font-semibold text-muted-foreground transition-colors active:bg-border disabled:opacity-50"
    >
      <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
      Muat ulang
    </button>
  );

  // ── The tapped bin ─────────────────────────────────────────────────────────
  const selected = list?.bins.find((b) => b.binCode === openBin) ?? null;
  const selectedLook = selected ? lookOf(selected) : null;
  const selectedGroups = selected && result
    ? groupIssuesByReason(result.issues.filter((i) => normalizeBinCode(i.binCode) === normalizeBinCode(selected.binCode)))
    : [];

  let body;
  if (loading && !data) {
    body = <SkeletonBlocks count={1} className="h-40" />;
  } else if (failed && !data) {
    body = (
      <Notice tone="neutral" icon={CloudOff} title="Daftar bin belum bisa dimuat">
        Coba muat ulang sebentar lagi.
      </Notice>
    );
  } else if (data?.state === 'preparing') {
    body = (
      <Notice tone="info" icon={Spinner} title="Daftar bin toko sedang diambil dari BC">
        Ini hanya terjadi sekali. Daftar bin hari ini muncul sendiri dalam 1–2 menit.
      </Notice>
    );
  } else if (data?.state === 'no_bins') {
    body = (
      <Notice tone="neutral" icon={CircleDashed} title="Toko ini belum punya bin di BC">
        Daftar bin diambil dari Business Central. Hubungi tim OPS bila toko ini seharusnya sudah punya bin.
      </Notice>
    );
  } else if (data?.state === 'failed') {
    body = (
      <Notice tone="neutral" icon={CloudOff} title="Daftar bin belum bisa diambil dari BC">
        Coba lagi nanti. Task Cek BIN tetap bisa dikerjakan — scan bin di BC seperti biasa.
      </Notice>
    );
  } else if (data) {
    const pct = month ? progressPct(month) : null;
    body = (
      <div className="space-y-3">
        {month && month.totalBins > 0 && (
          <Card className="px-4 py-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-semibold text-muted-foreground">Bin dicek {monthLabel(data.day.slice(0, 7))}</p>
              <p className="text-sm font-bold tabular-nums text-foreground">
                {month.checkedBins.toLocaleString('id-ID')} / {month.totalBins.toLocaleString('id-ID')}
                <span className="ml-1 text-xs font-semibold text-muted-foreground">({formatPct(pct)})</span>
              </p>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
              <div className={cn('h-full rounded-full', TONES.active.dot)} style={{ width: `${pct ?? 0}%` }} />
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Sisa {pendingBins(month).toLocaleString('id-ID')} bin · bin yang sudah dicek tidak muncul lagi bulan ini.
            </p>
          </Card>
        )}

        {list && list.bins.length > 0 ? (
          <>
            <p className="flex items-start gap-1.5 px-1 text-xs leading-relaxed text-muted-foreground">
              <MapPin className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
              <span>
                Scan bin ini di BC, mulai dari nomor 1 — urutannya sudah disusun per lokasi. Task selesai setelah{' '}
                <b className="font-semibold text-foreground">semua bin punya hasil cek</b>.{' '}
                <span className={TONES.success.text}>Hijau</span> = benar, <span className={TONES.warning.text}>kuning</span> = ada
                yang salah. Ketuk bin yang sudah dicek untuk melihat hasilnya.
              </span>
            </p>

            <ol className="grid grid-cols-2 gap-2">
              {list.bins.map((bin) => {
                const { status, wrongCount } = lookOf(bin);
                const look = LOOK[status];
                const Icon = look.icon;
                // A checked bin opens its detail: BC has a result of it (the month's status, or today's check).
                const scanned = status !== 'pending';
                const content = (
                  <>
                    <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-bold tabular-nums text-muted-foreground">
                      {bin.position}
                    </span>
                    <div className="min-w-0 flex-1 text-left">
                      <p className="break-all font-mono text-[13px] font-bold leading-tight text-foreground">{bin.binCode}</p>
                      <p className={cn('mt-0.5 text-[10px] font-semibold', look.text)}>
                        {status === 'wrong' && wrongCount > 0 ? `Salah · ${wrongCount} item` : look.label}
                        {status !== 'pending' && bin.checkedOn && bin.checkedOn !== data.day ? ` · ${shortDay(bin.checkedOn)}` : ''}
                      </p>
                    </div>
                    {scanned ? (
                      <ChevronRight className={cn('h-4 w-4 flex-shrink-0', look.text)} />
                    ) : (
                      <Icon className={cn('h-4 w-4 flex-shrink-0', look.text)} />
                    )}
                  </>
                );
                return (
                  <li key={bin.binCode}>
                    {scanned ? (
                      <button
                        type="button"
                        onClick={() => setOpenBin(bin.binCode)}
                        className={cn('flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors active:bg-secondary', look.tile)}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className={cn('flex items-center gap-2 rounded-xl border px-2.5 py-2', look.tile)}>{content}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        ) : data.allChecked ? (
          <div className={cn('flex items-start gap-3 rounded-2xl border px-4 py-4', TONES.success.border, TONES.success.tint)}>
            <CheckCircle2 className={cn('mt-0.5 h-5 w-5 flex-shrink-0', TONES.success.text)} />
            <div className="min-w-0">
              <p className={cn('text-sm font-bold', TONES.success.strong)}>Semua bin bulan ini sudah dicek 🎉</p>
              <p className={cn('mt-0.5 text-xs leading-relaxed', TONES.success.text)}>
                Daftar baru mulai lagi tanggal 1 bulan depan.
              </p>
            </div>
          </div>
        ) : (
          <Notice tone="neutral" icon={CircleDashed}>Belum ada daftar bin untuk hari ini.</Notice>
        )}

        {data.resultsState && data.resultsState !== 'ok' && (
          <p className="px-1 text-[11px] text-muted-foreground">
            Status scan belum bisa diperbarui dari BC sekarang — coba muat ulang sebentar lagi.
          </p>
        )}
      </div>
    );
  }

  return (
    <>
      <Section
        title="Bin hari ini"
        meta={list?.bins.length ? `${checkedCount}/${list.bins.length} bin dicek` : undefined}
        action={refresh}
      >
        {body}
      </Section>

      <BottomSheet
        open={!!selected}
        onClose={() => setOpenBin(null)}
        title={<span className="break-all font-mono">{selected?.binCode}</span>}
        description={
          selected && (
            <>
              Bin {selected.position} dari {list?.bins.length}
              {selectedLook?.status === 'correct' && ' · Benar'}
              {selectedLook?.status === 'wrong' && ' · Ada yang salah'}
            </>
          )
        }
      >
        <div className="space-y-3">
          {!result || result.state !== 'ok' ? (
            <Notice tone="neutral" icon={CloudOff} title="Hasil scan belum tersedia">
              Hasil dari Business Central belum bisa dimuat sekarang. Tutup lalu tekan Muat ulang.
            </Notice>
          ) : selectedGroups.length > 0 ? (
            selectedGroups.map((g) => <ReasonSection key={g.reason} reason={g.reason} issues={g.issues} />)
          ) : selectedLook?.status === 'wrong' ? (
            <Notice tone="neutral" icon={CircleDashed}>
              Bin ini ditandai salah pada {shortDay(selected?.checkedOn)}, tetapi detail item-nya tidak ada pada hasil hari ini.
            </Notice>
          ) : (
            <div className={cn('flex items-start gap-3 rounded-2xl border px-4 py-4', TONES.success.border, TONES.success.tint)}>
              <CheckCircle2 className={cn('mt-0.5 h-5 w-5 flex-shrink-0', TONES.success.text)} />
              <div className="min-w-0">
                <p className={cn('text-sm font-bold', TONES.success.strong)}>Semua hasil scan di bin ini sudah benar</p>
                <p className={cn('mt-0.5 text-xs leading-relaxed', TONES.success.text)}>Tidak ada item yang perlu diperbaiki.</p>
              </div>
            </div>
          )}
        </div>
      </BottomSheet>
    </>
  );
}

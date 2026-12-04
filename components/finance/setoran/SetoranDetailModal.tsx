'use client';
// components/finance/setoran/SetoranDetailModal.tsx
//
// Finance · Setoran Review: one store's setoran of the day, opened from its row.
// Laid out like Petty Cash's TxDetailModal and Store Closing's detail modal — the
// evidence photos (resi + selfie kartu ATM, or foto sisa setoran + kartu ATM for a
// small setoran) as tabs on the left in a zoomable stage (wheel / double-click to
// zoom, drag, rotate), everything else on the right: the calculation, missing
// evidence, who did what, IT's correction, the store's note and the Verifikasi
// button. ‹ › (or the arrow keys) step to the previous / next store of the list
// it was opened from, in its current order.

import { useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, CircleCheck, ImageOff, Loader2, ShieldCheck } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ZoomableImage } from '@/components/shared/ZoomableImage';
import { correctorLabel } from '@/lib/setoran-correction';
import {
  SETORAN_SHORT_THRESHOLD,
  evidenceSlots,
  fmtDateLong,
  fmtDateTime,
  missingEvidence,
  type ReviewStatus,
  type SetoranStoreRow,
} from '@/lib/setoran-review';
import { rp } from '@/components/finance/petty-cash/shared';
import { StatusBadge } from '@/components/finance/setoran/shared';

export interface SetoranLine {
  row: SetoranStoreRow;
  status: ReviewStatus;
}

// ─── Small pieces ────────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-slate-200 p-4 last:border-b-0">
      <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">{title}</h3>
      {children}
    </section>
  );
}

function CalcLine({
  op,
  label,
  value,
  tone,
  strong,
}: {
  op?: string;
  label: string;
  value: number | null;
  tone?: 'teal' | 'amber';
  strong?: boolean;
}) {
  return (
    <div className={cn('flex items-baseline gap-2 py-1', strong && 'border-t border-slate-200 pt-1.5')}>
      <span className="w-3 text-center text-xs text-slate-400">{op}</span>
      <span className={cn('flex-1 text-xs text-slate-600', strong && 'font-semibold text-slate-800')}>{label}</span>
      <span
        className={cn(
          'text-[13px] tabular-nums text-slate-900',
          strong && 'font-bold',
          tone === 'teal' && 'text-teal-700',
          tone === 'amber' && 'text-amber-700',
        )}
      >
        {value == null ? '–' : rp(value)}
      </span>
    </div>
  );
}

function TrailLine({ label, who, at }: { label: string; who: string | null; at: string | null }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="text-right text-slate-900">
        {who ? (
          <>
            <span className="font-medium">{who}</span>
            {at && <span className="text-slate-500"> · {fmtDateTime(at)}</span>}
          </>
        ) : (
          <span className="text-slate-300">–</span>
        )}
      </dd>
    </div>
  );
}

// ─── Photo stage ─────────────────────────────────────────────────────────────

function PhotoStage({ row, initialKey }: { row: SetoranStoreRow; initialKey?: string }) {
  const slots = evidenceSlots(row);
  const [pick, setPick] = useState(() => Math.max(0, slots.findIndex((s) => s.key === initialKey)));

  if (slots.length === 0) {
    return (
      <div className="flex min-h-[320px] flex-col items-center justify-center gap-2 bg-slate-900 text-slate-400">
        <ImageOff className="h-9 w-9" />
        <p className="text-xs">Belum ada foto bukti yang diupload.</p>
      </div>
    );
  }

  const current = slots[Math.min(pick, slots.length - 1)];

  return (
    <div className="flex min-h-0 flex-col bg-slate-900">
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-700 p-2">
        {slots.map((s, i) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setPick(i)}
            className={cn(
              'shrink-0 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition',
              current === s ? 'bg-white text-slate-900' : 'text-slate-300 hover:bg-slate-800',
              !s.url && current !== s && 'text-amber-300',
            )}
          >
            {s.label}
            {!s.url && <span className="ml-1 font-normal opacity-70">(belum ada)</span>}
          </button>
        ))}
      </div>
      {current.url ? (
        // ZoomableImage shows its own "Foto tidak bisa dimuat" when the URL no longer loads.
        <ZoomableImage key={current.url} src={current.url} alt={current.label} className="min-h-[320px] flex-1" />
      ) : (
        <div className="flex min-h-[320px] flex-1 flex-col items-center justify-center gap-2 text-slate-400">
          <ImageOff className="h-9 w-9" />
          <p className="text-xs">{current.label} belum diupload.</p>
        </div>
      )}
    </div>
  );
}

// ─── Modal ───────────────────────────────────────────────────────────────────

export function SetoranDetailModal({
  line,
  date,
  initialPhoto,
  position,
  total,
  verifying,
  onVerify,
  onNavigate,
  onClose,
}: {
  line: SetoranLine;
  /** The day being reviewed (YYYY-MM-DD). */
  date: string;
  /** Evidence slot key to show first (when opened from a row's thumbnail). */
  initialPhoto?: string;
  /** 1-based place in the list it was opened from. */
  position: number;
  total: number;
  verifying: boolean;
  onVerify: () => void;
  onNavigate: (direction: -1 | 1) => void;
  onClose: () => void;
}) {
  const { row, status } = line;
  const gaps = missingEvidence(row);
  const submitted = row.status === 'completed';

  const unpaidTone = status === 'kurang' ? 'amber' : row.unpaid ? 'teal' : undefined;
  const unpaidHint =
    !submitted || !row.unpaid
      ? null
      : status === 'kurang'
        ? `Melebihi batas pembulatan Rp ${SETORAN_SHORT_THRESHOLD.toLocaleString('id-ID')} — perlu ditindaklanjuti.`
        : 'Pembulatan normal — dibawa ke setoran besok.';

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(94dvh,900px)] w-[min(96vw,1320px)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
        onKeyDown={(e) => {
          const target = e.target as HTMLElement;
          if (e.altKey || e.ctrlKey || e.metaKey || target.closest('input, textarea, select, [contenteditable="true"]')) return;
          const direction = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : null;
          if (direction == null) return;
          e.preventDefault();
          if (direction === -1 ? position > 1 : position < total) onNavigate(direction);
        }}
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="min-w-0 flex-1">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-base text-slate-900">
              <span className="font-mono text-sm text-slate-500">{row.storeNo}</span>
              {row.storeName}
              <StatusBadge status={status} />
              {row.verifiedAt && (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                  <ShieldCheck className="h-3 w-3" />
                  Terverifikasi
                </span>
              )}
            </DialogTitle>
            <DialogDescription className="mt-1 text-xs">
              Setoran · {fmtDateLong(date)} · {row.areaName}
            </DialogDescription>
          </div>
          {row.canVerify && (
            <button
              type="button"
              onClick={onVerify}
              disabled={verifying}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CircleCheck className="h-3.5 w-3.5" />}
              Verifikasi
            </button>
          )}
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => onNavigate(-1)} disabled={position <= 1} aria-label="Toko sebelumnya"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span aria-live="polite" className="min-w-16 text-center text-xs font-semibold tabular-nums text-slate-600">
              {position} / {total}
            </span>
            <button type="button" onClick={() => onNavigate(1)} disabled={position >= total} aria-label="Toko berikutnya"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <button type="button" onClick={onClose}
            className="h-9 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50">
            Tutup
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-rows-[minmax(320px,45%)_1fr] lg:grid-cols-[minmax(0,1.25fr)_minmax(360px,1fr)] lg:grid-rows-1">
          {/* key = store + photo: another store starts on its first (or picked) photo, zoom reset. */}
          <PhotoStage key={`${row.storeId}-${row.taskId ?? 'none'}-${initialPhoto ?? ''}`} row={row} initialKey={initialPhoto} />

          <div className="min-h-0 overflow-y-auto bg-white">
            <Section title="Perhitungan">
              <CalcLine label="Uang diterima" value={row.received} />
              <CalcLine op="+" label="Sisa kemarin" value={row.carryIn || null} tone="teal" />
              <CalcLine op="=" label="Wajib disetor" value={row.required} strong />
              <CalcLine op="−" label="Disetor" value={row.stored} />
              <CalcLine op="=" label="Sisa (dibawa besok)" value={submitted ? row.unpaid : null} tone={unpaidTone} strong />
              {unpaidHint && (
                <p className={cn('mt-2 text-[11px]', status === 'kurang' ? 'text-amber-700' : 'text-teal-700')}>{unpaidHint}</p>
              )}
              {row.isNoSetoran && <p className="mt-2 text-[11px] text-slate-500">Toko melaporkan tidak ada setoran hari ini.</p>}
              {!submitted && (
                <p className="mt-2 text-[11px] text-slate-500">Setoran belum disubmit — angka bisa masih berubah.</p>
              )}
            </Section>

            {gaps.length > 0 && (
              <Section title="Bukti foto">
                <p className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
                  Bukti belum lengkap: {gaps.join(', ')}. Setoran ini tidak bisa ikut verifikasi massal.
                </p>
              </Section>
            )}

            <Section title="Riwayat">
              <dl className="divide-y divide-slate-100">
                <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
                  <dt className="shrink-0 text-slate-500">Jadwal buka</dt>
                  <dd className="text-right font-medium text-slate-900">
                    {row.scheduledStaff.length > 0
                      ? row.scheduledStaff.map((s) => s.name).join(', ')
                      : <span className="font-normal text-slate-300">–</span>}
                  </dd>
                </div>
                <TrailLine label="Uang diterima" who={row.receivedBy} at={row.receivedAt} />
                <TrailLine label="Disetor" who={row.storedBy} at={row.storedAt} />
                <TrailLine label="Disubmit" who={row.submittedBy} at={row.submittedAt} />
                <TrailLine label="Diverifikasi" who={row.verifiedAt ? row.verifiedBy ?? 'Finance' : null} at={row.verifiedAt} />
                {row.correction && (
                  <TrailLine
                    label={`${row.correction.kind === 'create' ? 'Ditambahkan' : 'Dikoreksi'} ${correctorLabel(row.correction.byRole)}`}
                    who={row.correction.by}
                    at={row.correction.at}
                  />
                )}
              </dl>

              {row.correction && (
                <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <span className="font-semibold">
                    {row.correction.kind === 'create'
                      ? `Setoran diisi ${correctorLabel(row.correction.byRole)} (tanpa foto bukti): `
                      : 'Nominal dikoreksi: '}
                  </span>
                  {row.correction.reason}
                </div>
              )}

              {row.notes && (
                <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  <span className="font-semibold text-slate-800">Catatan: </span>
                  {row.notes}
                </div>
              )}
            </Section>
          </div>
        </div>

        <footer className="border-t border-slate-200 bg-white px-4 py-2 text-[11px] text-slate-500">
          ← / → untuk toko sebelumnya / berikutnya sesuai filter dan urutan. Gulir pada foto untuk zoom; tarik untuk menggeser.
        </footer>
      </DialogContent>
    </Dialog>
  );
}

'use client';
// components/finance/store-closing/StoreClosingDetailModal.tsx
//
// Finance · Store Closing: one store's closing of the day, opened from its row.
// Laid out like Petty Cash's TxDetailModal — the Z-Report & EDC Settlement photo
// (and the Indodana dashboard, one tab away) on the left in a zoomable stage
// (wheel / double-click to zoom, drag, rotate), everything the store filled in on
// the right: the Open Statement, the EDC summary per bank × method, Sales Cash,
// the checklist and — when Finance / IT corrected the figures — a note with a
// link to the correction history. ‹ › (or the arrow keys) step to the previous /
// next store of the list it was opened from, in its current order.

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ChevronLeft, ChevronRight, Eraser, ImageOff, PauseCircle } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ZoomableImage } from '@/components/shared/ZoomableImage';
import { STATUS_LABELS as ISSUE_STATUS_LABELS } from '@/lib/issues';
import {
  STATEMENT_META,
  fmtDateLong,
  fmtDateTime,
  type StatementState,
  type StoreClosingRow,
} from '@/lib/store-closing-review';
import {
  EDC_METHODS,
  EDC_METHOD_LABELS,
  INDODANA_PHOTO_LABEL,
  OP_ME_VOUCHER_LABEL,
  closingSalesTotal,
  isSingleAmountBank,
  type EdcSummary,
} from '@/lib/store-closing-edc';
import { CORRECTION_ROLE_LABEL } from '@/lib/store-closing-correction';
import { num, rp } from '@/components/finance/petty-cash/shared';

export const ZREPORT_LABEL = 'Z-Report & EDC Settlement';

export interface ClosingLine {
  row: StoreClosingRow;
  state: StatementState;
  edc: EdcSummary;
}

// ─── Small pieces (also used by the page) ────────────────────────────────────

export function StatementBadge({ state }: { state: StatementState }) {
  const meta = STATEMENT_META[state];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
        meta.badge,
      )}
    >
      {state === 'on_hold' ? <PauseCircle className="h-3 w-3" /> : <span className={cn('h-1.5 w-1.5 rounded-full', meta.dot)} />}
      {meta.label}
    </span>
  );
}

// Same words as the Issues pages (lib/issues.ts).
const ISSUE_LABEL: Record<string, string> = ISSUE_STATUS_LABELS;

export function IssueChip({ issue }: { issue: NonNullable<StoreClosingRow['holdIssue']> }) {
  const done = issue.status === 'completed' || issue.status === 'solved';
  return (
    <span
      title={`Issue Ops #${issue.id}`}
      className={cn(
        'inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
        done ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200',
      )}
    >
      Issue #{issue.id} · {ISSUE_LABEL[issue.status] ?? issue.status}
    </span>
  );
}

/** "Dikoreksi" mark for a row whose figures Finance / IT changed. */
export function CorrectedChip({ row }: { row: StoreClosingRow }) {
  if (!row.lastCorrection) return null;
  const last = row.lastCorrection;
  return (
    <span
      title={`Dikoreksi ${row.correctionCount}× — terakhir oleh ${last.byName} (${CORRECTION_ROLE_LABEL[last.role]}), ${fmtDateTime(last.at)}`}
      className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-200"
    >
      <Eraser className="h-3 w-3" />
      Dikoreksi{row.correctionCount > 1 ? ` ${row.correctionCount}×` : ''}
    </span>
  );
}

/** Bank × QRIS / Debit / Credit, then the sum per method, OP/ME/VOUCHER and the grand total. */
export function EdcMatrix({ summary }: { summary: EdcSummary }) {
  const th = 'border-b border-slate-200 bg-slate-50 px-2.5 py-1.5 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500';
  const td = 'whitespace-nowrap border-b border-slate-100 px-2.5 py-1.5 text-right tabular-nums';

  return (
    <div className="overflow-x-auto rounded-md border border-slate-200">
      <table className="w-full min-w-[380px] border-collapse text-xs">
        <thead>
          <tr>
            <th className={cn(th, 'text-left')}>Bank (Rp)</th>
            {EDC_METHODS.map((m) => <th key={m} className={th}>{EDC_METHOD_LABELS[m]}</th>)}
            <th className={th}>Total</th>
          </tr>
        </thead>
        <tbody>
          {summary.banks.map((b) => (
            <tr key={b.code}>
              <td className={cn(td, 'text-left font-semibold text-slate-800')}>{b.label}</td>
              {isSingleAmountBank(b) ? (
                <td colSpan={EDC_METHODS.length} className={cn(td, b.filled ? 'text-slate-300' : 'font-semibold text-amber-600')}>
                  {b.filled ? 'satu nominal' : 'Belum diisi'}
                </td>
              ) : b.filled ? (
                EDC_METHODS.map((m) => (
                  <td key={m} className={cn(td, b.cells[m] === undefined ? 'text-slate-300' : 'text-slate-700')}>
                    {b.cells[m] === undefined ? '–' : num(b.cells[m])}
                  </td>
                ))
              ) : (
                <td colSpan={EDC_METHODS.length} className={cn(td, 'font-semibold text-amber-600')}>Belum diisi</td>
              )}
              <td className={cn(td, 'font-bold', b.filled ? 'text-slate-900' : 'text-slate-300')}>
                {b.filled ? num(b.total) : '–'}
              </td>
            </tr>
          ))}
          <tr className="bg-slate-50">
            <td className={cn(td, 'text-left font-semibold text-slate-700')}>Total EDC</td>
            {EDC_METHODS.map((m) => (
              <td key={m} className={cn(td, 'font-semibold text-slate-700')}>{num(summary.byMethod[m])}</td>
            ))}
            <td className={cn(td, 'font-bold text-slate-900')}>{num(summary.banksTotal)}</td>
          </tr>
          <tr>
            <td colSpan={EDC_METHODS.length + 1} className={cn(td, 'text-left font-semibold text-slate-800')}>
              {OP_ME_VOUCHER_LABEL}
            </td>
            <td className={cn(td, 'font-bold', summary.opMeVoucher === null ? 'text-amber-600' : 'text-slate-900')}>
              {summary.opMeVoucher === null ? 'Belum diisi' : num(summary.opMeVoucher)}
            </td>
          </tr>
          <tr className="bg-emerald-50">
            <td colSpan={EDC_METHODS.length + 1} className={cn(td, 'border-b-0 text-left font-bold text-emerald-800')}>Total</td>
            <td className={cn(td, 'border-b-0 font-bold text-emerald-800')}>{num(summary.total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="border-b border-slate-200 p-4 last:border-b-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-900">{children}</dd>
    </div>
  );
}

function CheckLine({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 py-1 text-xs">
      <CheckCircle2 className={cn('h-3.5 w-3.5', done ? 'text-emerald-500' : 'text-slate-300')} />
      <span className={done ? 'text-slate-800' : 'text-slate-400'}>{label}</span>
    </li>
  );
}

// ─── Photo stage ─────────────────────────────────────────────────────────────

function PhotoStage({ row }: { row: StoreClosingRow }) {
  const specialOrderPhotos = row.specialOrderPhotos ?? [];
  const photos = [
    { key: 'zreport', label: ZREPORT_LABEL, url: row.zReportPhoto, at: row.photoAt },
    { key: 'indodana', label: INDODANA_PHOTO_LABEL, url: row.indodanaPhoto, at: null },
    // One tab per Special Order receipt — only those that exist (it is optional).
    ...specialOrderPhotos.map((url, i) => ({
      key: `special-order-${i}`,
      label: specialOrderPhotos.length > 1 ? `Special Order ${i + 1}` : 'Special Order',
      url,
      at: null,
    })),
  ];
  const [pick, setPick] = useState(0);
  // The Special Order tabs vary per store — never point past the end when ‹ › moves to another row.
  const current = photos[Math.min(pick, photos.length - 1)];

  return (
    <div className="flex min-h-0 flex-col bg-slate-900">
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-700 p-2">
        {photos.map((p, i) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setPick(i)}
            className={cn(
              'shrink-0 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition',
              current === p ? 'bg-white text-slate-900' : 'text-slate-300 hover:bg-slate-800',
            )}
          >
            {p.label}
            {!p.url && <span className="ml-1 font-normal opacity-60">(tidak ada)</span>}
          </button>
        ))}
      </div>
      {current.url ? (
        <ZoomableImage key={current.url} src={current.url} alt={current.label} className="min-h-[320px] flex-1" />
      ) : (
        <div className="flex min-h-[320px] flex-1 flex-col items-center justify-center gap-2 text-slate-400">
          <ImageOff className="h-9 w-9" />
          <p className="text-xs">
            {current.key === 'indodana' ? 'Foto dashboard Indodana tidak dilampirkan (opsional).' : 'Foto Z-Report & EDC Settlement belum ada.'}
          </p>
        </div>
      )}
      {current.url && current.at && (
        <p className="shrink-0 border-t border-slate-700 px-3 py-1.5 text-[11px] text-slate-400">Diunggah {fmtDateTime(current.at)}</p>
      )}
    </div>
  );
}

// ─── Modal ───────────────────────────────────────────────────────────────────

export function StoreClosingDetailModal({
  line,
  position,
  total,
  onNavigate,
  onClose,
  fix,
  correctionHref,
}: {
  line: ClosingLine;
  /** 1-based place in the list it was opened from. */
  position: number;
  total: number;
  onNavigate: (direction: -1 | 1) => void;
  onClose: () => void;
  /** The "Tandai Posted" control when the statement is on hold. */
  fix: React.ReactNode;
  /** Where "Koreksi EDC" goes for this closing; null hides it (nothing submitted yet). */
  correctionHref: string | null;
}) {
  const { row, state, edc } = line;
  const sales = closingSalesTotal(edc, row.salesCash);
  const edcComplete = edc.hasData || row.edcSummaryDone;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(94dvh,940px)] w-[min(96vw,1400px)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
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
              <StatementBadge state={state} />
              <CorrectedChip row={row} />
            </DialogTitle>
            <DialogDescription className="mt-1 text-xs">
              Store Closing · {fmtDateLong(row.date)} · {row.areaName}
            </DialogDescription>
          </div>
          {correctionHref && (
            <Link
              href={correctionHref}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-violet-300 bg-white px-3 text-xs font-semibold text-violet-700 hover:bg-violet-50"
            >
              <Eraser className="h-3.5 w-3.5" />
              Koreksi EDC
            </Link>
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

        <div className="grid min-h-0 flex-1 grid-rows-[minmax(320px,45%)_1fr] lg:grid-cols-[minmax(0,1.25fr)_minmax(380px,1fr)] lg:grid-rows-1">
          {/* key = task: a new store starts on its Z-Report photo, zoom reset. */}
          <PhotoStage key={`${row.storeId}-${row.taskId ?? 'none'}`} row={row} />

          <div className="min-h-0 overflow-y-auto bg-white">
            <Section title="Open Statement">
              <div className="flex flex-wrap items-center gap-2">
                <StatementBadge state={state} />
                {row.holdIssue && <IssueChip issue={row.holdIssue} />}
              </div>
              <dl className="mt-2 divide-y divide-slate-100">
                {row.submittedBy && (
                  <Field label="Disubmit">
                    {row.submittedBy}
                    {row.completedAt && <span className="font-normal text-slate-500"> · {fmtDateTime(row.completedAt)}</span>}
                  </Field>
                )}
                {(row.isOnHold || row.holdResolvedAt || row.reopened) && <Field label="Ditahan">{fmtDateTime(row.heldAt) ?? '–'}</Field>}
                {row.holdResolvedAt && (
                  <Field label={row.fixedBy ? 'Diperbaiki Finance' : 'Hold selesai'}>
                    {row.fixedBy && `${row.fixedBy} · `}
                    {fmtDateTime(row.fixedAt ?? row.holdResolvedAt)}
                  </Field>
                )}
              </dl>
              {(row.isOnHold || row.holdReason) && (
                <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {row.holdCategory && <p className="mb-1"><span className="font-semibold">Kategori: </span>{row.holdCategory}</p>}
                  <span className="font-semibold">Alasan hold: </span>
                  {row.holdReason ?? 'Tanpa alasan.'}
                </div>
              )}
              {state === 'reopened' && (
                <p className="mt-2 text-[11px] text-sky-700">Ops sudah menyelesaikan issue — toko tinggal memposting statement lagi.</p>
              )}
              {row.canFix && <div className="mt-3">{fix}</div>}
            </Section>

            <Section
              title="Rekap EDC"
              aside={row.lastCorrection && <CorrectedChip row={row} />}
            >
              {edc.hasData ? (
                <EdcMatrix summary={edc} />
              ) : (
                <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-xs text-slate-500">
                  {row.edcSummaryDone
                    ? 'Closing ini dibuat sebelum rekap EDC per bank — hanya checklist “EDC summary selesai” yang tercatat.'
                    : 'Toko belum mengisi rekap EDC.'}
                </p>
              )}
              <dl className="mt-2 divide-y divide-slate-100">
                <Field label="Sales Cash">
                  {row.salesCash != null ? num(row.salesCash) : <span className="font-normal text-slate-400">Belum diisi</span>}
                </Field>
                <Field label="Special Order">
                  {row.specialOrder != null ? num(row.specialOrder) : <span className="font-normal text-slate-400">Tidak diisi</span>}
                  {(row.specialOrderPhotos?.length ?? 0) > 0 && (
                    <span className="ml-1 font-normal text-slate-500">· {row.specialOrderPhotos!.length} foto struk</span>
                  )}
                </Field>
                {sales.hasData && (
                  <Field label="Total Sales">
                    <span className="text-emerald-700">{rp(sales.total)}</span>
                    {sales.missing.length > 0 && (
                      <span className="block text-[11px] font-normal text-slate-400">tanpa {sales.missing.join(' & ')}</span>
                    )}
                  </Field>
                )}
                {row.edcBy && (
                  <Field label="Diisi toko">
                    {row.edcBy}
                    {row.edcAt && <span className="font-normal text-slate-500"> · {fmtDateTime(row.edcAt)}</span>}
                  </Field>
                )}
              </dl>
              {row.lastCorrection && (
                <div className="mt-2 rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900">
                  Angka di atas sudah dikoreksi {row.correctionCount}× — terakhir oleh{' '}
                  <span className="font-semibold">{row.lastCorrection.byName}</span> ({CORRECTION_ROLE_LABEL[row.lastCorrection.role]}),{' '}
                  {fmtDateTime(row.lastCorrection.at)}.
                  {correctionHref && (
                    <Link href={correctionHref} className="ml-1 font-semibold underline">Lihat sebelum → sesudah</Link>
                  )}
                </div>
              )}
              {row.edcNotes && (
                <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  <span className="font-semibold text-slate-800">Catatan EDC: </span>
                  {row.edcNotes}
                </div>
              )}
            </Section>

            <Section title="Checklist toko">
              <ul className="divide-y divide-slate-100">
                <CheckLine done={row.eodZReportDone} label="EOD Z-Report" />
                <CheckLine done={edcComplete} label={edc.hasData ? 'Rekap EDC (semua bank + OP/ME/VOUCHER)' : 'EDC summary (format lama)'} />
                <CheckLine done={row.edcSettlementDone} label="EDC settlement" />
                <CheckLine done={Boolean(row.zReportPhoto)} label={`Foto ${ZREPORT_LABEL}`} />
              </ul>
              <p className="mt-2 text-xs text-slate-600">
                Jadwal tutup: {row.scheduledStaff.length > 0 ? row.scheduledStaff.map((s) => s.name).join(', ') : '–'}
              </p>
              {row.notes && (
                <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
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

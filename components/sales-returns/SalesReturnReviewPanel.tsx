'use client';
// components/sales-returns/SalesReturnReviewPanel.tsx
//
// Finance's decision on one sales return, inside the detail modal: the current
// state (+ Finance's note), the three decisions — Verifikasi · Perlu Perbaikan ·
// Tolak — and the history of every decision and every fix by the store.
// The current decision is shown filled and can't be clicked again; Perlu
// Perbaikan / Tolak ask for a note first (the store reads it). Rules:
// lib/sales-returns.ts; API: POST/GET /api/finance/sales-returns/[id].

import { useEffect, useState } from 'react';
import { CheckCircle2, History, Loader2, RotateCcw, XCircle } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/lib/utils';
import { SalesReturnStatusBadge } from '@/components/sales-returns/shared';
import {
  SALES_RETURN_ACTION_LABEL,
  SALES_RETURN_ACTION_TARGET,
  SALES_RETURN_COMMENT_MAX,
  SALES_RETURN_COMMENT_MIN,
  SALES_RETURN_HISTORY_LABEL,
  SALES_RETURN_STATUS_LABEL,
  commentRequired,
  fmtSalesReturnWhen,
  fmtTransactionDate,
  reviewProblem,
  type SalesReturnAction,
  type SalesReturnHistoryEntry,
  type SalesReturnReviewState,
  type SalesReturnRow,
  type SalesReturnStatus,
} from '@/lib/sales-returns';

const ACTION_STYLE: Record<SalesReturnAction, { icon: typeof CheckCircle2; idle: string; active: string }> = {
  verify: {
    icon: CheckCircle2,
    idle: 'border-emerald-300 text-emerald-700 hover:bg-emerald-50',
    active: 'border-emerald-600 bg-emerald-600 text-white',
  },
  needs_fix: {
    icon: RotateCcw,
    idle: 'border-orange-300 text-orange-700 hover:bg-orange-50',
    active: 'border-orange-500 bg-orange-500 text-white',
  },
  reject: {
    icon: XCircle,
    idle: 'border-rose-300 text-rose-700 hover:bg-rose-50',
    active: 'border-rose-600 bg-rose-600 text-white',
  },
};

const ROLE_LABEL: Record<string, string> = { finance: 'Finance', it: 'IT', employee: 'Toko' };

export function SalesReturnReviewPanel({
  row,
  onReviewed,
}: {
  row: SalesReturnRow;
  /** After a decision went through (its new review state) or turned out stale (null), so the page can reload. */
  onReviewed: (id: number, review: SalesReturnReviewState | null) => void;
}) {
  const [mode, setMode] = useState<SalesReturnAction | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<SalesReturnHistoryEntry[] | null>(null);
  const [historyError, setHistoryError] = useState(false);

  useEffect(() => {
    let stale = false;
    fetch(`/api/finance/sales-returns/${row.id}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((body) => {
        if (stale) return;
        if (body.success) setHistory(body.history);
        else setHistoryError(true);
      })
      .catch(() => { if (!stale) setHistoryError(true); });
    return () => { stale = true; };
  }, [row.id, row.financeStatus]);

  const current = row.financeStatus;
  const trimmed = comment.trim();
  const problem = mode ? reviewProblem(current, mode, trimmed) : null;

  async function decide(action: SalesReturnAction) {
    if (busy) return;
    const note = action === mode ? trimmed : '';
    const why = reviewProblem(current, action, note);
    if (why) { toast.error(why); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/finance/sales-returns/${row.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, comment: note, expected: current }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        toast.error(body?.error ?? 'Gagal menyimpan keputusan.');
        if (res.status === 409) onReviewed(row.id, null);
        return;
      }
      toast.success(`Retur ${row.newReceiptNumber ?? row.receiptNumber}: ${SALES_RETURN_STATUS_LABEL[body.status as SalesReturnStatus]}.`);
      setMode(null);
      setComment('');
      onReviewed(row.id, body.review);
    } catch {
      toast.error('Koneksi bermasalah. Coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Verifikasi Finance" className="border-b border-slate-200 bg-white px-4 py-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500">Status Finance</span>
            <SalesReturnStatusBadge status={current} />
            {row.fixCount > 0 && <span className="text-[11px] text-slate-500">· diperbaiki toko {row.fixCount}×</span>}
          </div>
          {current !== 'pending' && row.financeReviewedBy && row.financeReviewedAt && (
            <p className="text-xs text-slate-600">
              {row.financeReviewedBy} · {fmtSalesReturnWhen(row.financeReviewedAt)}
              {row.financeComment && <span className="mt-0.5 block whitespace-pre-wrap text-slate-800">“{row.financeComment}”</span>}
            </p>
          )}
          {current === 'pending' && row.resubmittedAt && (
            <p className="text-xs text-slate-600">Dikirim ulang toko {fmtSalesReturnWhen(row.resubmittedAt)} — cek perbaikannya di riwayat.</p>
          )}
          {current === 'needs_fix' && (
            <p className="text-xs text-orange-700">Menunggu toko memperbaiki dan mengirim ulang.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Keputusan Finance">
          {(['verify', 'needs_fix', 'reject'] as const).map((action) => {
            const style = ACTION_STYLE[action];
            const Icon = style.icon;
            const isCurrent = SALES_RETURN_ACTION_TARGET[action] === current;
            const open = mode === action;
            return (
              <button key={action} type="button" disabled={busy || isCurrent}
                aria-pressed={isCurrent || open}
                title={isCurrent ? `Sudah ${SALES_RETURN_STATUS_LABEL[current]}` : undefined}
                onClick={() => {
                  if (commentRequired(action)) { setMode(open ? null : action); return; }
                  void decide(action);
                }}
                className={cn(
                  'flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-xs font-semibold transition disabled:cursor-not-allowed',
                  isCurrent ? style.active : style.idle,
                  open && 'ring-2 ring-offset-1 ring-slate-300',
                  busy && !isCurrent && 'opacity-60',
                )}>
                {busy && action === 'verify' && !mode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
                {isCurrent ? SALES_RETURN_STATUS_LABEL[current] : SALES_RETURN_ACTION_LABEL[action]}
              </button>
            );
          })}
        </div>
      </div>

      {mode && (
        <form className="mt-3 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3"
          onSubmit={(e) => { e.preventDefault(); void decide(mode); }}>
          <label htmlFor="sr-review-note" className="block text-xs font-semibold text-slate-700">
            {mode === 'needs_fix' ? 'Apa yang harus diperbaiki toko?' : 'Alasan penolakan'}{' '}
            <span className="font-normal text-slate-500">(dibaca toko)</span>
          </label>
          <textarea id="sr-review-note" value={comment} autoFocus rows={2} maxLength={SALES_RETURN_COMMENT_MAX}
            onChange={(e) => setComment(e.target.value)} disabled={busy}
            onKeyDown={(e) => { e.stopPropagation(); }}
            placeholder={mode === 'needs_fix' ? 'mis. Foto struk baru buram, nomor struk tidak terbaca' : 'mis. Struk bukan transaksi retur'}
            className="w-full resize-y rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={cn('text-[11px]', problem && trimmed.length > 0 ? 'text-rose-600' : 'text-slate-500')}>
              {problem && trimmed.length > 0 ? problem : `Minimal ${SALES_RETURN_COMMENT_MIN} karakter · ${trimmed.length}/${SALES_RETURN_COMMENT_MAX}`}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => { setMode(null); setComment(''); }} disabled={busy}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50">Batal</button>
              <button type="submit" disabled={busy || Boolean(problem)}
                className={cn('flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold text-white disabled:opacity-50',
                  mode === 'needs_fix' ? 'bg-orange-500 hover:bg-orange-600' : 'bg-rose-600 hover:bg-rose-700')}>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {mode === 'needs_fix' ? 'Kirim ke toko untuk diperbaiki' : 'Tolak retur'}
              </button>
            </div>
          </div>
        </form>
      )}

      {(historyError || (history && history.length > 0)) && (
        <details className="mt-2 text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-1 font-semibold text-slate-600 hover:text-slate-900">
            <History className="h-3.5 w-3.5" /> Riwayat {history ? `(${history.length})` : ''}
          </summary>
          {historyError ? <p className="mt-2 text-rose-600">Riwayat gagal dimuat.</p> : (
            <ol className="mt-2 space-y-2 border-l border-slate-200 pl-3">
              {history!.map((h, i) => (
                <li key={h.id}>
                  <p className="font-semibold text-slate-800">
                    {SALES_RETURN_HISTORY_LABEL[h.action] ?? h.action}
                    <span className="font-normal text-slate-500"> · {h.by} ({ROLE_LABEL[h.role] ?? h.role}) · {fmtSalesReturnWhen(h.at)}</span>
                  </p>
                  {h.comment && <p className="whitespace-pre-wrap text-slate-700">“{h.comment}”</p>}
                  {h.before && <ResubmitDiff before={h.before} after={afterFix(history!, i, row)} />}
                </li>
              ))}
            </ol>
          )}
        </details>
      )}
    </section>
  );
}

type FixFields = Pick<SalesReturnRow, 'oldReceiptNumber' | 'newReceiptNumber' | 'transactionDate'>;

/** The data right after the fix at `index`: the next fix's "before", else the return as it is now. */
function afterFix(history: SalesReturnHistoryEntry[], index: number, row: SalesReturnRow): FixFields {
  const next = history.slice(index + 1).find((h) => h.before);
  return next?.before ?? row;
}

/** What the store changed in one fix (numbers / date / retaken photos). */
function ResubmitDiff({ before, after }: { before: NonNullable<SalesReturnHistoryEntry['before']>; after: FixFields }) {
  const lines: string[] = [];
  if (before.newReceiptNumber !== after.newReceiptNumber) lines.push(`Struk baru: ${before.newReceiptNumber ?? '—'} → ${after.newReceiptNumber ?? '—'}`);
  if (before.oldReceiptNumber !== after.oldReceiptNumber) lines.push(`Struk lama: ${before.oldReceiptNumber ?? '—'} → ${after.oldReceiptNumber ?? '—'}`);
  if (before.transactionDate !== after.transactionDate) {
    lines.push(`Tgl transaksi: ${fmtTransactionDate(before.transactionDate)} → ${fmtTransactionDate(after.transactionDate)}`);
  }
  return (
    <div className="mt-0.5 space-y-0.5 text-slate-600">
      {lines.length === 0 && before.replacedPhotos.length === 0 && <p>Tidak ada data yang berubah.</p>}
      {lines.map((l) => <p key={l} className="font-mono text-[11px]">{l}</p>)}
      {before.replacedPhotos.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5">
          Foto diganti:
          {before.replacedPhotos.map((p) => (
            <a key={p.url} href={p.url} target="_blank" rel="noreferrer"
              className="font-semibold text-emerald-700 underline-offset-2 hover:underline">
              {p.kind === 'old' ? 'struk lama' : 'struk baru'} (sebelumnya)
            </a>
          ))}
        </p>
      )}
    </div>
  );
}

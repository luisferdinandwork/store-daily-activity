'use client';
// components/employee/SalesReturnFixSheet.tsx
//
// Staff app: fix a sales return Finance marked Perlu Perbaikan and send it back
// for verification. Shows Finance's note first, then the same fields as filing —
// prefilled — and both current photos, each with "Ambil ulang" (DocumentScanner,
// paper only). A photo is only sent when retaken. → PATCH /api/employee/sales-returns/[id].

import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Camera, RotateCcw, Send } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/lib/utils';
import { ActionButton, BottomSheet, FieldHint, FieldLabel, Notice, inputClass } from '@/components/employee/ui';
import DocumentScanner from '@/components/shared/DocumentScanner';
import {
  RECEIPT_NUMBER_MAX, TRANSACTION_DATE_MAX_DAYS_BACK, fmtSalesReturnWhen, validateFixTransactionDate,
  validateReceiptNumber, validateSalesReturnReceipts, type EmployeeSalesReturn,
} from '@/lib/sales-returns';
import { shiftDate, todayJakarta } from '@/lib/finance/dates';

type Kind = 'old' | 'new';
const FIELDS = [
  { kind: 'old', label: 'Nomor struk lama', photoLabel: 'Foto struk lama', required: false },
  { kind: 'new', label: 'Nomor struk baru', photoLabel: 'Foto struk baru', required: true },
] as const;

export function SalesReturnFixSheet({ item, onClose, onSaved }: {
  item: EmployeeSalesReturn;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [receipts, setReceipts] = useState({ old: item.oldReceiptNumber ?? '', new: item.newReceiptNumber ?? item.receiptNumber });
  const [date, setDate] = useState(item.transactionDate ?? '');
  const [photos, setPhotos] = useState<Partial<Record<Kind, { file: File; url: string }>>>({});
  const [cameraFor, setCameraFor] = useState<Kind | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const urls = useRef<string[]>([]);

  useEffect(() => { urls.current = Object.values(photos).map((p) => p.url); }, [photos]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const current: Record<Kind, string | null> = { old: item.oldReceiptImageUrl, new: item.newReceiptImageUrl };
  const today = todayJakarta();
  const check = validateSalesReturnReceipts(receipts.old, receipts.new);
  const dateCheck = validateFixTransactionDate(date, item.transactionDate, today);
  const photosOk = (['old', 'new'] as const).every((k) => photos[k] || current[k]);
  const canSubmit = check.ok && dateCheck.ok && photosOk && !submitting;

  function onCapture(file: File) {
    if (!cameraFor) return;
    const prev = photos[cameraFor];
    if (prev) URL.revokeObjectURL(prev.url);
    setPhotos((p) => ({ ...p, [cameraFor]: { file, url: URL.createObjectURL(file) } }));
    setCameraFor(null);
  }

  async function submit() {
    if (!canSubmit || !check.ok || !dateCheck.ok) return;
    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('newReceiptNumber', check.newReceiptNumber);
      if (check.oldReceiptNumber) form.append('oldReceiptNumber', check.oldReceiptNumber);
      form.append('transactionDate', dateCheck.value);
      if (photos.old) form.append('oldReceiptPhoto', photos.old.file, photos.old.file.name);
      if (photos.new) form.append('newReceiptPhoto', photos.new.file, photos.new.file.name);
      const res = await fetch(`/api/employee/sales-returns/${item.id}`, { method: 'PATCH', body: form });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error ?? (res.status === 413 ? 'Foto terlalu besar. Ambil ulang.' : 'Gagal mengirim perbaikan.'));
      }
      toast.success('Perbaikan terkirim. Menunggu verifikasi Finance.');
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengirim perbaikan.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <BottomSheet open onClose={onClose} dismissible={!submitting && cameraFor === null}
        title="Perbaiki retur"
        description={`Struk ${item.newReceiptNumber ?? item.receiptNumber}`}
        footer={
          <ActionButton icon={Send} loading={submitting} disabled={!canSubmit} onClick={() => void submit()} className="w-full">
            {submitting ? 'Mengirim…' : 'Kirim perbaikan ke Finance'}
          </ActionButton>
        }>
        <div className="space-y-4">
          <Notice tone="warning" title="Catatan Finance">
            <span className="whitespace-pre-wrap">{item.financeComment ?? 'Finance meminta retur ini diperbaiki.'}</span>
            {item.financeReviewedBy && item.financeReviewedAt && (
              <span className="mt-1 block text-[11px] opacity-80">{item.financeReviewedBy} · {fmtSalesReturnWhen(item.financeReviewedAt)}</span>
            )}
          </Notice>

          <div className="space-y-1.5">
            <FieldLabel><label htmlFor="fix-date">Tanggal transaksi retur</label></FieldLabel>
            <div className="relative">
              <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input id="fix-date" type="date" value={date} disabled={submitting}
                min={item.transactionDate && item.transactionDate < shiftDate(today, -TRANSACTION_DATE_MAX_DAYS_BACK)
                  ? item.transactionDate : shiftDate(today, -TRANSACTION_DATE_MAX_DAYS_BACK)}
                max={today} onChange={(e) => setDate(e.target.value)}
                className={cn(inputClass, 'pl-9', !dateCheck.ok && date && 'border-red-400')} />
            </div>
            {!dateCheck.ok && <FieldHint error>{dateCheck.error}</FieldHint>}
          </div>

          {FIELDS.map(({ kind, label, photoLabel, required }) => {
            const v = required || receipts[kind] ? validateReceiptNumber(receipts[kind], label) : null;
            const error = v && !v.ok ? v.error : null;
            const shown = photos[kind]?.url ?? current[kind];
            return (
              <div key={kind} className="space-y-2 rounded-xl border border-border p-3">
                <FieldLabel>
                  <label htmlFor={`fix-${kind}`}>{label} <span className={required ? 'text-red-500' : 'text-muted-foreground'}>{required ? '(wajib)' : '(opsional)'}</span></label>
                </FieldLabel>
                <input id={`fix-${kind}`} value={receipts[kind]} disabled={submitting} maxLength={RECEIPT_NUMBER_MAX}
                  onChange={(e) => setReceipts((p) => ({ ...p, [kind]: e.target.value.replace(/\s+/g, '').toUpperCase() }))}
                  autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false}
                  className={cn(inputClass, 'font-mono tracking-wide', error && 'border-red-400')} />
                {error && <FieldHint error>{error}</FieldHint>}

                <div className="flex items-center gap-3">
                  <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-secondary">
                    {shown ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={shown} alt={photoLabel} className="h-full w-full object-cover" />
                    ) : <Camera className="h-5 w-5 text-muted-foreground" />}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-semibold">{photoLabel}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {photos[kind] ? 'Foto baru — akan dikirim' : current[kind] ? 'Foto lama dipakai' : 'Belum ada foto (wajib)'}
                    </p>
                    <button type="button" onClick={() => setCameraFor(kind)} disabled={submitting}
                      className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary active:opacity-70 disabled:opacity-50">
                      {current[kind] || photos[kind] ? <RotateCcw className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                      {current[kind] || photos[kind] ? 'Ambil ulang' : 'Ambil foto'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          <p className="text-[11px] text-muted-foreground">Setelah dikirim, retur kembali menunggu verifikasi Finance.</p>
        </div>
      </BottomSheet>
      <DocumentScanner open={cameraFor !== null} onClose={() => setCameraFor(null)} onCapture={onCapture}
        title={cameraFor === 'old' ? 'Foto struk lama' : 'Foto struk baru'} />
    </>
  );
}

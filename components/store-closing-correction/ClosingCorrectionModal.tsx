'use client';
// components/store-closing-correction/ClosingCorrectionModal.tsx
//
// One Store Closing in "Koreksi Store Closing": on the left the Z-Report & EDC
// Settlement photo (zoomable, Indodana dashboard one tab away) above every
// earlier correction as a before → after diff (or "Asli" when nobody changed
// it); on the right the form — every EDC cell, OP/ME/VOUCHER and Sales Cash,
// pre-filled with today's figures, a required reason and optional proof files
// (Berita Acara, bank statement…). Saving overwrites the closing and adds one
// correction row (lib/db/utils/store-closing-correction.ts).

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, Eraser, FileText, ImageOff, Loader2, Paperclip, Save, Undo2, X } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ZoomableImage } from '@/components/shared/ZoomableImage';
import { num, rp } from '@/components/finance/petty-cash/shared';
import { cn } from '@/lib/utils';
import { fmtDateLong, fmtDateTime } from '@/lib/finance/dates';
import { INDODANA_PHOTO_LABEL } from '@/lib/store-closing-edc';
import {
  CORRECTION_ATTACHMENT_MAX_BYTES,
  CORRECTION_FIELDS,
  CORRECTION_MAX_ATTACHMENTS,
  CORRECTION_REASON_MAX,
  CORRECTION_ROLE_LABEL,
  diffSnapshots,
  parseCorrectionValues,
  reasonProblem,
  snapshotTotals,
  snapshotToValues,
  snapshotValue,
  type ClosingCorrectionDetail,
  type ClosingSnapshot,
  type CorrectionAttachment,
  type CorrectionChange,
  type CorrectionRecord,
  type CorrectionRole,
} from '@/lib/store-closing-correction';

const ZREPORT_LABEL = 'Z-Report & EDC Settlement';

// ─── Small pieces ────────────────────────────────────────────────────────────

export function RoleChip({ role }: { role: CorrectionRole }) {
  return (
    <span
      className={cn(
        'inline-flex rounded px-1 py-px text-[10px] font-bold uppercase tracking-wide ring-1 ring-inset',
        role === 'it' ? 'bg-sky-50 text-sky-700 ring-sky-200' : 'bg-emerald-50 text-emerald-700 ring-emerald-200',
      )}
    >
      {CORRECTION_ROLE_LABEL[role]}
    </span>
  );
}

export function StatementChip({ statement }: { statement: 'posted' | 'on_hold' }) {
  return statement === 'posted' ? (
    <span className="inline-flex rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">Posted</span>
  ) : (
    <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-300">On Hold</span>
  );
}

const show = (v: number | null) => (v == null ? 'kosong' : num(v));

function delta(c: CorrectionChange): string {
  const d = (c.after ?? 0) - (c.before ?? 0);
  if (d === 0) return '';
  return `${d > 0 ? '+' : '−'}${num(Math.abs(d))}`;
}

/** Rupiah input: digits only, shown with thousand dots; empty = blank (null). */
function MoneyInput({
  id,
  value,
  onChange,
  changed,
  disabled,
}: {
  id: string;
  value: number | null;
  onChange: (v: number | null) => void;
  changed: boolean;
  disabled: boolean;
}) {
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={value == null ? '' : value.toLocaleString('id-ID')}
      placeholder="kosong"
      disabled={disabled}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '').slice(0, 12);
        onChange(digits ? Number(digits) : null);
      }}
      className={cn(
        'h-9 w-full rounded-md border bg-white px-2.5 text-right text-sm tabular-nums placeholder:text-slate-300 focus:outline-none focus:ring-2',
        changed
          ? 'border-violet-400 bg-violet-50 font-semibold text-violet-900 focus:ring-violet-500/20'
          : 'border-slate-300 text-slate-900 focus:border-emerald-500 focus:ring-emerald-500/20',
      )}
    />
  );
}

function DiffTable({ changes, before, after }: { changes: CorrectionChange[]; before: ClosingSnapshot; after: ClosingSnapshot }) {
  const tb = snapshotTotals(before);
  const ta = snapshotTotals(after);
  const td = 'border-b border-slate-100 px-2 py-1 text-right tabular-nums';
  return (
    <table className="w-full border-collapse text-xs">
      <thead>
        <tr className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          <th className="border-b border-slate-200 px-2 py-1 text-left">Kolom</th>
          <th className="border-b border-slate-200 px-2 py-1 text-right">Sebelum</th>
          <th className="border-b border-slate-200 px-2 py-1 text-right">Sesudah</th>
          <th className="border-b border-slate-200 px-2 py-1 text-right">Selisih</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.key}>
            <td className="border-b border-slate-100 px-2 py-1 font-medium text-slate-800">{c.label}</td>
            <td className={cn(td, 'text-slate-500 line-through decoration-slate-300')}>{show(c.before)}</td>
            <td className={cn(td, 'font-semibold text-slate-900')}>{show(c.after)}</td>
            <td className={cn(td, 'text-[11px]', (c.after ?? 0) >= (c.before ?? 0) ? 'text-emerald-700' : 'text-rose-700')}>{delta(c)}</td>
          </tr>
        ))}
        <tr className="bg-slate-50">
          <td className="px-2 py-1 font-semibold text-slate-700">Total Sales</td>
          <td className="px-2 py-1 text-right tabular-nums text-slate-500">{num(tb.sales)}</td>
          <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{num(ta.sales)}</td>
          <td className="px-2 py-1 text-right text-[11px] tabular-nums text-slate-600">
            {delta({ key: 't', label: '', before: tb.sales, after: ta.sales })}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function AttachmentLinks({ items }: { items: CorrectionAttachment[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((a) => (
        <li key={a.url}>
          <a
            href={a.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex max-w-[220px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-violet-400 hover:text-violet-700"
            title={a.name}
          >
            {a.kind === 'pdf' ? (
              <FileText className="h-3.5 w-3.5 shrink-0 text-rose-500" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={a.url} alt="" className="h-6 w-6 shrink-0 rounded object-cover" />
            )}
            <span className="truncate">{a.name}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function CorrectionCard({ c, index, total }: { c: CorrectionRecord; index: number; total: number }) {
  return (
    <li className="rounded-md border border-violet-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-violet-100 bg-violet-50/60 px-3 py-2 text-xs">
        <span className="font-bold text-violet-800">Koreksi #{total - index}</span>
        <span className="font-semibold text-slate-900">{c.byName}</span>
        <RoleChip role={c.role} />
        <span className="ml-auto text-slate-500">{fmtDateTime(c.at)}</span>
      </div>
      <div className="space-y-2 p-3">
        <p className="whitespace-pre-wrap break-words text-xs text-slate-700">
          <span className="font-semibold text-slate-900">Alasan: </span>
          {c.reason}
        </p>
        <DiffTable changes={c.changes} before={c.before} after={c.after} />
        <AttachmentLinks items={c.attachments} />
      </div>
    </li>
  );
}

function PhotoStage({ detail }: { detail: ClosingCorrectionDetail }) {
  const photos = [
    { label: ZREPORT_LABEL, url: detail.zReportPhoto },
    { label: INDODANA_PHOTO_LABEL, url: detail.indodanaPhoto },
  ];
  const [pick, setPick] = useState(0);
  const current = photos[pick];
  return (
    <div className="flex flex-col overflow-hidden rounded-md border border-slate-300 bg-slate-900">
      <div className="flex gap-1 border-b border-slate-700 p-1.5">
        {photos.map((p, i) => (
          <button
            key={p.label}
            type="button"
            onClick={() => setPick(i)}
            className={cn('rounded px-2 py-1 text-[11px] font-semibold', i === pick ? 'bg-white text-slate-900' : 'text-slate-300 hover:bg-slate-800')}
          >
            {p.label}
            {!p.url && <span className="ml-1 font-normal opacity-60">(tidak ada)</span>}
          </button>
        ))}
      </div>
      {current.url ? (
        <ZoomableImage key={current.url} src={current.url} alt={current.label} className="h-[340px]" />
      ) : (
        <div className="flex h-[340px] flex-col items-center justify-center gap-2 text-slate-400">
          <ImageOff className="h-8 w-8" />
          <p className="text-xs">Foto tidak ada.</p>
        </div>
      )}
    </div>
  );
}

// ─── Modal ───────────────────────────────────────────────────────────────────

export function ClosingCorrectionModal({
  api,
  taskId,
  onClose,
  onSaved,
}: {
  api: string;
  taskId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [detail, setDetail] = useState<ClosingCorrectionDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, number | null>>({});
  const [reason, setReason] = useState('');
  const [attachments, setAttachments] = useState<CorrectionAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let stale = false;
    fetch(`${api}?taskId=${taskId}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((body) => {
        if (stale) return;
        if (!body.success) { setLoadError(body.error ?? 'Gagal memuat Store Closing.'); return; }
        setDetail(body.detail);
        setValues(snapshotToValues(body.detail.current));
      })
      .catch(() => { if (!stale) setLoadError('Network error.'); });
    return () => { stale = true; };
  }, [api, taskId]);

  const draft = useMemo(() => {
    const parsed = parseCorrectionValues(values);
    return parsed.ok ? parsed.value : null;
  }, [values]);
  const changes = useMemo(() => (detail && draft ? diffSnapshots(detail.current, draft) : []), [detail, draft]);
  const reasonError = reasonProblem(reason);
  const canSave = Boolean(detail && draft && changes.length > 0 && !reasonError && !saving && !uploading);

  const groups = useMemo(() => {
    const out: { group: string; fields: typeof CORRECTION_FIELDS }[] = [];
    for (const f of CORRECTION_FIELDS) {
      const last = out[out.length - 1];
      if (last?.group === f.group) last.fields.push(f);
      else out.push({ group: f.group, fields: [f] });
    }
    return out;
  }, []);

  async function upload(files: FileList | null) {
    if (!files?.length || !detail) return;
    const room = CORRECTION_MAX_ATTACHMENTS - attachments.length;
    const picked = Array.from(files).slice(0, Math.max(0, room));
    if (picked.length < files.length) toast.error(`Lampiran maksimal ${CORRECTION_MAX_ATTACHMENTS} file.`);
    setUploading(true);
    try {
      for (const file of picked) {
        if (file.size > CORRECTION_ATTACHMENT_MAX_BYTES) {
          toast.error(`${file.name}: maksimal ${CORRECTION_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.`);
          continue;
        }
        const form = new FormData();
        form.append('taskId', String(detail.taskId));
        form.append('file', file, file.name);
        const res = await fetch(`${api}/upload`, { method: 'POST', body: form });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.success) { toast.error(`${file.name}: ${body?.error ?? 'gagal diunggah.'}`); continue; }
        setAttachments((prev) => [...prev, body.attachment]);
      }
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function save() {
    if (!detail || !canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: detail.taskId, version: detail.version, values, reason, attachments }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) { setSaveError(body?.error ?? 'Gagal menyimpan koreksi.'); return; }
      setDetail(body.detail);
      setValues(snapshotToValues(body.detail.current));
      setReason('');
      setAttachments([]);
      toast.success(`Koreksi ${body.detail.storeNo} tersimpan.`);
      onSaved();
    } catch {
      setSaveError('Network error.');
    } finally {
      setSaving(false);
    }
  }

  const nowTotals = detail ? snapshotTotals(detail.current) : null;
  const draftTotals = draft ? snapshotTotals(draft) : null;
  const originalTotals = detail ? snapshotTotals(detail.original) : null;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(94dvh,960px)] w-[min(96vw,1400px)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="min-w-0 flex-1">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-base text-slate-900">
              <Eraser className="h-4 w-4 text-violet-600" />
              Koreksi Store Closing
              {detail && <StatementChip statement={detail.statement} />}
              {detail && (detail.correctionCount ? (
                <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-200">Dikoreksi {detail.correctionCount}×</span>
              ) : (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 ring-1 ring-inset ring-slate-200">Asli · belum dikoreksi</span>
              ))}
            </DialogTitle>
            <DialogDescription className="mt-1 text-xs">
              {detail ? `${detail.storeNo} · ${detail.storeName} · ${fmtDateLong(detail.date)}${detail.submittedBy ? ` · disubmit ${detail.submittedBy}` : ''}` : 'Memuat…'}
            </DialogDescription>
          </div>
          <button type="button" onClick={onClose} disabled={saving}
            className="h-9 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            Tutup
          </button>
        </header>

        {loadError ? (
          <p className="m-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{loadError}</p>
        ) : !detail ? (
          <div className="flex flex-1 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(440px,1fr)] lg:overflow-hidden">
            {/* Left: photo + history */}
            <div className="space-y-4 border-slate-200 bg-slate-50 p-4 lg:overflow-y-auto lg:border-r">
              <PhotoStage detail={detail} />

              <section className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Riwayat koreksi</h3>
                {detail.corrections.length === 0 ? (
                  <p className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-4 text-xs text-slate-500">
                    Belum pernah dikoreksi — angka masih seperti yang diisi toko.
                  </p>
                ) : (
                  <>
                    {originalTotals && nowTotals && (
                      <p className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                        Total Sales asli dari toko <span className="font-semibold tabular-nums text-slate-800">{rp(originalTotals.sales)}</span>
                        <ArrowRight className="mx-1 inline h-3 w-3" />
                        sekarang <span className="font-bold tabular-nums text-slate-900">{rp(nowTotals.sales)}</span>
                      </p>
                    )}
                    <ol className="space-y-3">
                      {detail.corrections.map((c, i) => (
                        <CorrectionCard key={c.id} c={c} index={i} total={detail.corrections.length} />
                      ))}
                    </ol>
                  </>
                )}
              </section>
            </div>

            {/* Right: the form */}
            <div className="flex min-h-0 flex-col bg-white lg:overflow-y-auto">
              <div className="space-y-4 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Angka baru</h3>
                  {changes.length > 0 && (
                    <button type="button" onClick={() => setValues(snapshotToValues(detail.current))}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800">
                      <Undo2 className="h-3 w-3" />Kembalikan ke angka sekarang
                    </button>
                  )}
                </div>

                {groups.map(({ group, fields }) => (
                  <fieldset key={group} className="rounded-md border border-slate-200 p-3">
                    <legend className="px-1 text-xs font-semibold text-slate-700">{group}</legend>
                    <div className={cn('grid gap-2', fields.length > 1 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
                      {fields.map((f) => {
                        const now = snapshotValue(detail.current, f.key);
                        const original = snapshotValue(detail.original, f.key);
                        const changed = (values[f.key] ?? null) !== now;
                        const shortLabel = f.label.includes(' · ') ? f.label.split(' · ')[1] : f.label;
                        return (
                          <label key={f.key} htmlFor={`cc-${f.key}`} className="block space-y-1">
                            <span className="block text-[11px] font-medium text-slate-500">{shortLabel}</span>
                            <MoneyInput
                              id={`cc-${f.key}`}
                              value={values[f.key] ?? null}
                              onChange={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
                              changed={changed}
                              disabled={saving}
                            />
                            <span className="block min-h-4 text-[10px] text-slate-400">
                              {changed ? <>sekarang {show(now)}</> : original !== now ? <>asli toko {show(original)}</> : null}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                ))}

                {nowTotals && draftTotals && (
                  <dl className="grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-3 text-xs">
                    <div>
                      <dt className="text-slate-500">Total EDC (+ OP/ME/VOUCHER)</dt>
                      <dd className="mt-0.5 tabular-nums">
                        {draftTotals.edc !== nowTotals.edc && <span className="mr-1 text-slate-400 line-through">{num(nowTotals.edc)}</span>}
                        <span className="font-bold text-slate-900">{num(draftTotals.edc)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Total Sales (+ Sales Cash)</dt>
                      <dd className="mt-0.5 tabular-nums">
                        {draftTotals.sales !== nowTotals.sales && <span className="mr-1 text-slate-400 line-through">{num(nowTotals.sales)}</span>}
                        <span className="font-bold text-emerald-700">{num(draftTotals.sales)}</span>
                      </dd>
                    </div>
                  </dl>
                )}

                {changes.length > 0 && (
                  <div className="rounded-md border border-violet-200 bg-violet-50/50 p-3">
                    <p className="mb-1.5 text-xs font-semibold text-violet-900">{changes.length} kolom akan berubah</p>
                    <DiffTable changes={changes} before={detail.current} after={draft!} />
                  </div>
                )}

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Alasan koreksi <span className="text-rose-500">(wajib)</span></span>
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value.slice(0, CORRECTION_REASON_MAX))}
                    rows={3}
                    disabled={saving}
                    placeholder="mis. Nominal BCA Debit salah ketik, sesuai settlement EDC Rp 1.250.000 (lihat Berita Acara)."
                    className="w-full resize-y rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                  />
                  <span className="flex justify-between text-[11px] text-slate-400">
                    <span className={reason && reasonError ? 'text-rose-600' : ''}>{reason ? reasonError ?? '' : ''}</span>
                    <span className="tabular-nums">{reason.length}/{CORRECTION_REASON_MAX}</span>
                  </span>
                </label>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">Lampiran bukti <span className="font-normal text-slate-400">(opsional — Berita Acara, rekening koran, foto settlement…)</span></span>
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      disabled={uploading || saving || attachments.length >= CORRECTION_MAX_ATTACHMENTS}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
                      Tambah file
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      multiple
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => void upload(e.target.files)}
                    />
                  </div>
                  {attachments.length > 0 ? (
                    <ul className="space-y-1">
                      {attachments.map((a) => (
                        <li key={a.url} className="flex items-center gap-2 rounded-md border border-slate-200 px-2 py-1.5 text-xs">
                          {a.kind === 'pdf' ? <FileText className="h-4 w-4 text-rose-500" /> : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={a.url} alt="" className="h-7 w-7 rounded object-cover" />
                          )}
                          <a href={a.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-slate-700 hover:underline">{a.name}</a>
                          <button type="button" onClick={() => setAttachments((prev) => prev.filter((x) => x.url !== a.url))}
                            aria-label={`Hapus ${a.name}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-slate-400">PDF, JPG, PNG atau WebP · maks. {CORRECTION_MAX_ATTACHMENTS} file, {CORRECTION_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB per file.</p>
                  )}
                </div>
              </div>

              <div className="sticky bottom-0 mt-auto space-y-2 border-t border-slate-200 bg-white p-4">
                {saveError && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">{saveError}</p>}
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={!canSave}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  Simpan koreksi
                </button>
                <p className="text-center text-[11px] text-slate-400">
                  {!draft
                    ? 'Ada nominal yang tidak valid.'
                    : changes.length === 0
                      ? 'Ubah minimal satu angka untuk mengoreksi.'
                      : reasonError
                        ? reasonError
                        : 'Angka toko akan diganti; angka sebelumnya tetap tercatat di riwayat.'}
                </p>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

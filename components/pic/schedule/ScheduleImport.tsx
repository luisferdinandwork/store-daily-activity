'use client';
// components/pic/schedule/ScheduleImport.tsx
//
// PIC Panel schedule import: the "Import Excel" button (posts the file to
// /api/pic/schedule/import) and the result panel the page shows in its body —
// inline, not a floating popover, so a long list of wrong dates / unknown
// names can be read in full and stays until dismissed.

import { useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Loader2, Lock, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { monthLabel } from '@/lib/pic-schedule-view';

export interface ImportResult {
  success:          boolean;
  schedulesCreated: number;
  entriesCreated:   number;
  skipped:          number;
  /** Cells left alone because attendance is already recorded for that employee-day. */
  skippedAttended?: number;
  errors:           string[];
  notFound:         string[];
  /** Not fatal — e.g. unrecognised shift codes imported as a day off. */
  warnings:         string[];
  month?:           string;
  sheet?:           string;
  sections?:        string[];
  dateErrors?:      string[];
}

function normalise(json: Partial<ImportResult> & { error?: string }): ImportResult {
  return {
    success:          json.success          ?? false,
    schedulesCreated: json.schedulesCreated ?? 0,
    entriesCreated:   json.entriesCreated   ?? 0,
    skipped:          json.skipped          ?? 0,
    skippedAttended:  json.skippedAttended  ?? 0,
    errors:           json.errors           ?? (json.error ? [json.error] : []),
    notFound:         json.notFound         ?? [],
    warnings:         json.warnings         ?? [],
    month:            json.month,
    sheet:            json.sheet,
    sections:         json.sections,
    dateErrors:       json.dateErrors,
  };
}

/** The file picker. `onResult` gets every outcome; `imported` is true once rows were written. */
export function ImportButton({ onResult, lockedReason, size = 'md' }: {
  onResult: (result: ImportResult, imported: boolean) => void;
  /** Set when this month can't be imported into — the button is locked and says why on hover. */
  lockedReason?: string | null;
  size?: 'md' | 'lg';
}) {
  const [importing, setImporting] = useState(false);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImporting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/pic/schedule/import', { method: 'POST', body: form });
      const result = normalise(await res.json());

      if ((result.dateErrors?.length ?? 0) > 0) {
        toast.error('Tanggal di Excel salah — perbaiki lalu upload ulang');
        onResult(result, false);
        return;
      }
      const clean = result.errors.length === 0 && result.notFound.length === 0 && result.warnings.length === 0;
      if (result.schedulesCreated > 0) {
        if (clean) toast.success(`${result.entriesCreated} jadwal harian berhasil diimport`);
        else toast.warning('Import berhasil, dengan catatan');
        onResult(result, true);
      } else if (!result.success) {
        toast.error(result.errors[0] ?? 'Import gagal');
        onResult(result, false);
      } else {
        toast.info('Tidak ada data baru yang diimport');
        onResult(result, false);
      }
    } catch (err) {
      toast.error('Koneksi bermasalah — coba lagi');
      onResult({ success: false, schedulesCreated: 0, entriesCreated: 0, skipped: 0, errors: [String(err)], notFound: [], warnings: [] }, false);
    } finally {
      setImporting(false);
    }
  }

  const locked = !!lockedReason;
  return (
    <label
      title={lockedReason ?? 'Upload file Excel jadwal (.xlsx)'}
      aria-disabled={locked || importing}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors focus-within:ring-2 focus-within:ring-indigo-300',
        size === 'lg' ? 'h-11 px-5' : 'h-10 px-4',
        locked
          ? 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400'
          : importing
            ? 'cursor-wait bg-indigo-400 text-white'
            : 'cursor-pointer bg-indigo-600 text-white shadow-sm hover:bg-indigo-700',
      )}
    >
      <input type="file" accept=".xlsx,.xls" className="sr-only" onChange={handleFile} disabled={importing || locked} />
      {locked ? <Lock className="h-4 w-4" /> : importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
      {importing ? 'Mengimport…' : 'Import Excel'}
    </label>
  );
}

function Section({ title, tone, children }: { title: string; tone: 'red' | 'amber'; children: React.ReactNode }) {
  return (
    <div>
      <p className={cn('mb-1.5 text-[10px] font-bold uppercase tracking-widest', tone === 'red' ? 'text-rose-700' : 'text-amber-700')}>{title}</p>
      {children}
    </div>
  );
}

export function ImportResultPanel({ result, onClose }: { result: ImportResult; onClose: () => void }) {
  const dateErrors = result.dateErrors ?? [];
  const hasIssues  = dateErrors.length + result.errors.length + result.notFound.length + result.warnings.length > 0;
  const ok         = result.success && !hasIssues;
  const failed     = !result.success && (dateErrors.length > 0 || result.schedulesCreated === 0);
  const [open, setOpen] = useState(hasIssues);

  const title = ok ? 'Import berhasil'
    : dateErrors.length > 0 ? 'Tanggal di Excel salah'
    : failed ? 'Import gagal'
    : 'Import berhasil, dengan catatan';

  return (
    <div className={cn(
      'overflow-hidden rounded-2xl border text-sm',
      ok ? 'border-emerald-200 bg-emerald-50' : failed ? 'border-rose-200 bg-rose-50' : 'border-amber-200 bg-amber-50',
    )}>
      <div className="flex items-start gap-3 px-4 py-3">
        {ok
          ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          : <AlertCircle className={cn('mt-0.5 h-4 w-4 shrink-0', failed ? 'text-rose-600' : 'text-amber-600')} />}
        <div className="min-w-0 flex-1">
          <p className={cn('font-bold', ok ? 'text-emerald-800' : failed ? 'text-rose-800' : 'text-amber-800')}>{title}</p>
          <p className="mt-0.5 text-xs text-slate-600">
            {result.entriesCreated} jadwal harian diimport
            {result.month && ` · ${monthLabel(result.month)}`}
            {result.sheet && ` · sheet "${result.sheet}"`}
          </p>
          {(result.skippedAttended ?? 0) > 0 && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-600">
              <Lock className="h-3 w-3 shrink-0" />
              {result.skippedAttended} hari tidak diubah — absensinya sudah tercatat
            </p>
          )}
        </div>
        {hasIssues && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={cn('flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-semibold hover:bg-white/60', failed ? 'text-rose-700' : 'text-amber-700')}
          >
            {open ? 'Sembunyikan' : 'Lihat detail'} {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        )}
        <button type="button" aria-label="Tutup" onClick={onClose} className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-white/60 hover:text-slate-600">
          <X className="h-4 w-4" />
        </button>
      </div>

      {hasIssues && open && (
        <div className={cn('grid gap-4 border-t bg-white/70 px-4 py-3 lg:grid-cols-2', failed ? 'border-rose-200' : 'border-amber-200')}>
          {dateErrors.length > 0 && (
            <Section title="Tanggal salah — perbaiki file Excel" tone="red">
              <ul className="max-h-48 space-y-1 overflow-y-auto">
                {dateErrors.map((e, i) => <li key={i} className="text-xs leading-relaxed text-rose-700">• {e}</li>)}
              </ul>
            </Section>
          )}
          {result.notFound.length > 0 && (
            <Section title={`Karyawan tidak ditemukan (${result.notFound.length})`} tone="amber">
              <p className="mb-1.5 text-xs text-slate-500">Cek NIK / nama di Excel, atau minta IT mendaftarkan karyawan ini.</p>
              <div className="flex flex-wrap gap-1">
                {result.notFound.map((n) => <span key={n} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{n}</span>)}
              </div>
            </Section>
          )}
          {result.warnings.length > 0 && (
            <Section title="Kode shift tidak dikenal" tone="amber">
              <ul className="max-h-32 space-y-0.5 overflow-y-auto">
                {result.warnings.map((w, i) => <li key={i} className="text-xs leading-relaxed text-amber-800">• {w}</li>)}
              </ul>
            </Section>
          )}
          {result.errors.length > 0 && (
            <Section title="Error" tone="red">
              <ul className="max-h-32 space-y-0.5 overflow-y-auto">
                {result.errors.map((e, i) => <li key={i} className="break-all font-mono text-xs text-rose-700">{e}</li>)}
              </ul>
            </Section>
          )}
        </div>
      )}
    </div>
  );
}

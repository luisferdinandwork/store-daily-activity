'use client';
// app/pic/page.tsx — PIC Panel home: the store's monthly schedule.
//
// PIC can only view the roster and import an Excel file — creating/editing/
// deleting is Ops-only. Import works when the month has no schedule yet, or
// when every listed day already has attendance (e.g. after Ops deleted the
// schedule keeping attendance history): those days stay, the file fills the
// rest. Otherwise Ops has to delete the schedule first (same rule as the
// import route's blockIfUnattended).
//
// Layout: header (month stepper · refresh · template · Import as the main
// action) → import result → lock / kept-days note → "Hari ini" (current month
// only) + month totals → legend → the roster grid (components/pic/schedule/*).
// View logic lives in lib/pic-schedule-view.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import {
  CalendarDays, ChevronLeft, ChevronRight, Download, FileSpreadsheet,
  Info, Loader2, Lock, RefreshCw, Upload, Users,
} from 'lucide-react';
import { toast } from 'sonner';

import PanelPageHeader from '@/components/shared/PanelPageHeader';
import { ImportButton, ImportResultPanel, type ImportResult } from '@/components/pic/schedule/ScheduleImport';
import ScheduleGrid from '@/components/pic/schedule/ScheduleGrid';
import TodayCard from '@/components/pic/schedule/TodayCard';
import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import { jakartaDateKey, jakartaTodayKey } from '@/lib/day-bucket';
import {
  type PicDayEntry, type PicEmployee, type PicShift,
  LEAVE_LOOK, OFF_LOOK, daysInMonth, indexEntries, isWorking, longDayLabel, monthLabel,
  shiftCode, shiftHours, shiftMonth, sortRoster, todayRoster,
} from '@/lib/pic-schedule-view';
import { paletteOf } from '@/lib/shift-tasks';

interface MonthlySchedule {
  id:        string;
  storeId:   string;
  yearMonth: string;
  note:      string | null;
  createdAt: string;
  updatedAt: string;
  entries:   PicDayEntry[];
}

// ─── Small pieces ─────────────────────────────────────────────────────────────

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-0.5 text-2xl font-black tabular-nums text-slate-800">{value}</p>
      {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

function LegendChip({ code, label, hours, palette }: { code: string; label: string; hours?: string | null; palette: { bg: string; text: string; border: string } }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
      <span
        className="flex h-5 min-w-5 items-center justify-center rounded px-1 text-[9px] font-bold"
        style={{ background: palette.bg, color: palette.text, border: `1px solid ${palette.border}` }}
      >
        {code}
      </span>
      {label}
      {hours && <span className="tabular-nums text-slate-400">{hours}</span>}
    </span>
  );
}

function TemplateButton({ month, size = 'md' }: { month: string; size?: 'md' | 'lg' }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const res = await fetch(`/api/pic/schedule/template?yearMonth=${month}`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error ?? `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const filename = res.headers.get('content-disposition')?.match(/filename="(.+)"/)?.[1] ?? `schedule_template_${month}.xlsx`;
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Template diunduh: ${filename}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengunduh template');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={download}
      disabled={busy}
      title={`Template Excel jadwal ${monthLabel(month)}, sudah berisi daftar karyawan toko`}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60',
        size === 'lg' ? 'h-11 px-5' : 'h-10 px-4',
      )}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      Template
    </button>
  );
}

function GridSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Memuat jadwal">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-[76px] animate-pulse rounded-2xl bg-slate-200/60" />)}
      </div>
      <div className="h-[360px] animate-pulse rounded-2xl bg-slate-200/60" />
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function PicPanelPage() {
  const { data: session, status: authStatus } = useSession();
  const employeeType = session?.user?.employeeType ?? null;
  const storeId = session?.user?.homeStoreId ?? null;
  // The layout already sends non-PIC users away; this only gates the fetches.
  const isPic = employeeType === 'pic_1' || employeeType === 'pic_2';

  const thisMonth = jakartaTodayKey().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(thisMonth);
  const [schedule,      setSchedule]      = useState<MonthlySchedule | null>(null);
  /** Month whose data is on screen — a refresh keeps it visible instead of blanking the page. */
  const [loadedMonth,   setLoadedMonth]   = useState<string | null>(null);
  const [loading,       setLoading]       = useState(false);
  const [importResult,  setImportResult]  = useState<ImportResult | null>(null);
  /** Remounts the result panel per import, so its open/closed state starts fresh. */
  const [importSeq,     setImportSeq]     = useState(0);

  const [shifts,    setShifts]    = useState<PicShift[]>([]);
  const [employees, setEmployees] = useState<PicEmployee[]>([]);

  useEffect(() => {
    if (!isPic) return;
    fetch('/api/pic/schedule/shifts')
      .then((r) => r.json())
      .then((j) => { if (j.success) setShifts(j.shifts ?? []); })
      .catch(() => toast.error('Gagal memuat daftar shift'));
    fetch('/api/pic/schedule/employees')
      .then((r) => r.json())
      .then((j) => { if (j.success) setEmployees(j.employees ?? []); })
      .catch(() => toast.error('Gagal memuat daftar karyawan'));
  }, [isPic]);

  // Paging months quickly fires overlapping loads; only the last month asked
  // for may land, or the grid (and the import lock) would show another month.
  const latestRequestedMonth = useRef<string | null>(null);
  const loadSchedule = useCallback(async (ym: string) => {
    if (!storeId) return;
    latestRequestedMonth.current = ym;
    setLoading(true);
    try {
      const res  = await fetch(`/api/pic/schedule/monthly?yearMonth=${ym}`, { cache: 'no-store' });
      const json = await res.json();
      if (latestRequestedMonth.current !== ym) return;
      setSchedule(json.schedule ?? null);
      setLoadedMonth(ym);
    } catch {
      if (latestRequestedMonth.current === ym) toast.error('Gagal memuat jadwal');
    } finally {
      if (latestRequestedMonth.current === ym) setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    if (isPic) void loadSchedule(selectedMonth);
  }, [isPic, selectedMonth, loadSchedule]);

  function handleImportResult(result: ImportResult, imported: boolean) {
    setImportResult(result);
    setImportSeq((n) => n + 1);
    if (!imported) return;
    // The file says which month it is for — show that month.
    if (result.month && result.month !== selectedMonth) setSelectedMonth(result.month);
    else void loadSchedule(selectedMonth);
  }

  // ── Derived ──────────────────────────────────────────────────────────────────
  const showing = loadedMonth === selectedMonth ? schedule : null;
  const days = useMemo(() => Array.from({ length: daysInMonth(selectedMonth) }, (_, i) => i + 1), [selectedMonth]);
  const todayKey = jakartaTodayKey();
  const todayDay = todayKey.startsWith(`${selectedMonth}-`) ? Number(todayKey.slice(8)) : -1;

  const entryMap = useMemo(
    () => indexEntries(showing?.entries ?? [], selectedMonth, jakartaDateKey),
    [showing, selectedMonth],
  );

  const roster = useMemo(() => {
    // The store's roster plus anyone with an entry this month (moved staff), deduped.
    const byId = new Map<string, PicEmployee>();
    for (const emp of employees) byId.set(emp.id, emp);
    for (const e of showing?.entries ?? []) {
      if (!byId.has(e.userId)) byId.set(e.userId, { id: e.userId, name: e.userName ?? e.userId, employeeType: e.userType });
    }
    return sortRoster([...byId.values()]);
  }, [employees, showing]);

  const entries      = showing?.entries ?? [];
  const staffCount   = new Set(entries.map((e) => e.userId)).size;
  const workShifts   = entries.filter((e) => isWorking(e)).length;
  const leaveDays    = entries.filter((e) => e.isLeave).length;
  const attendedDays = entries.filter((e) => e.hasAttendance).length;
  const openDays     = entries.length - attendedDays;

  // Same rule the import route enforces (blockIfUnattended).
  const importLockedReason = showing && openDays > 0
    ? `Jadwal ${monthLabel(selectedMonth)} masih punya ${openDays} jadwal harian tanpa absensi — minta Ops menghapus jadwal (simpan riwayat absensi) dulu, lalu upload ulang.`
    : null;

  const today = useMemo(
    () => (todayDay > 0 && showing ? todayRoster(todayDay, roster, entryMap, shifts) : null),
    [todayDay, showing, roster, entryMap, shifts],
  );

  const firstLoad = loading && loadedMonth !== selectedMonth;

  if (authStatus === 'loading' || !session) {
    return (
      <div className="flex min-h-full items-center justify-center bg-slate-50">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
      </div>
    );
  }

  return (
    <div className="min-h-full bg-slate-50">
      <PanelPageHeader
        scope="PIC Panel"
        title={<><CalendarDays />Jadwal Toko</>}
        subtitle="Jadwal hanya bisa dilihat — perubahan dilakukan Ops. PIC bisa import jadwal lewat Excel."
        actions={
          <>
            <div className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white">
              <button type="button" aria-label="Bulan sebelumnya" onClick={() => setSelectedMonth((m) => shiftMonth(m, -1))} className="flex h-full w-9 items-center justify-center rounded-l-xl text-slate-500 hover:bg-slate-50">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[8.5rem] whitespace-nowrap px-1 text-center text-sm font-bold text-slate-700">{monthLabel(selectedMonth)}</span>
              <button type="button" aria-label="Bulan berikutnya" onClick={() => setSelectedMonth((m) => shiftMonth(m, 1))} className="flex h-full w-9 items-center justify-center rounded-r-xl text-slate-500 hover:bg-slate-50">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            {selectedMonth !== thisMonth && (
              <button type="button" onClick={() => setSelectedMonth(thisMonth)} className="h-10 rounded-xl px-3 text-sm font-semibold text-indigo-600 hover:bg-indigo-50">
                Bulan ini
              </button>
            )}
            <button
              type="button"
              onClick={() => loadSchedule(selectedMonth)}
              disabled={loading}
              aria-label="Muat ulang"
              title="Muat ulang"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
            </button>
            <TemplateButton month={selectedMonth} />
            <ImportButton onResult={handleImportResult} lockedReason={importLockedReason} />
          </>
        }
      />

      <div className="space-y-4 p-3 sm:p-6 lg:p-8">
        {importResult && <ImportResultPanel key={importSeq} result={importResult} onClose={() => setImportResult(null)} />}

        {firstLoad ? (
          <GridSkeleton />
        ) : !showing ? (
          // ── No schedule yet: walk the PIC through making one ──
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50">
              <FileSpreadsheet className="h-7 w-7 text-indigo-500" />
            </div>
            <p className="mt-4 text-base font-bold text-slate-800">Belum ada jadwal {monthLabel(selectedMonth)}</p>
            <p className="mt-1 text-sm text-slate-500">Buat jadwal dengan import file Excel.</p>

            <ol className="mx-auto mt-6 grid max-w-3xl gap-3 text-left sm:grid-cols-3">
              {[
                { icon: Download, title: 'Unduh template', text: `Sudah berisi nama karyawan toko & tanggal ${monthLabel(selectedMonth)}.` },
                { icon: FileSpreadsheet, title: 'Isi kode shift', text: 'E · M · L · F · JP · JS · D, X untuk off, C untuk cuti.' },
                { icon: Upload, title: 'Import Excel', text: 'Jadwal langsung tampil di sini dan di aplikasi karyawan.' },
              ].map(({ icon: Icon, title, text }, i) => (
                <li key={title} className="flex gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">{i + 1}</span>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-bold text-slate-700"><Icon className="h-3.5 w-3.5 text-slate-400" />{title}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{text}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              <TemplateButton month={selectedMonth} size="lg" />
              <ImportButton onResult={handleImportResult} size="lg" />
            </div>
          </div>
        ) : (
          <>
            {/* Import state for this month */}
            {importLockedReason ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <p>
                  <span className="font-semibold text-slate-700">Jadwal bulan ini sudah ada.</span> Untuk menggantinya, minta Ops menghapus
                  jadwal dengan pilihan <span className="font-semibold text-slate-700">Keep attendance history</span>, lalu import ulang — hari
                  yang sudah ada absensinya tetap disimpan.
                </p>
              </div>
            ) : attendedDays > 0 ? (
              <div className={cn('flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm', TONES.info.chip)}>
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{attendedDays} jadwal harian di bulan ini sudah ada absensinya dan tidak akan berubah. Import Excel untuk mengisi hari lainnya.</p>
              </div>
            ) : null}

            {/* Today + month totals */}
            <div className={cn('grid gap-4', today && 'xl:grid-cols-[minmax(0,1fr)_320px]')}>
              {today && <TodayCard dayLabel={longDayLabel(selectedMonth, todayDay)} today={today} />}
              <div className={cn('grid content-start gap-3', today ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')}>
                <Stat label="Staf" value={staffCount} hint={roster.length > staffCount ? `${roster.length - staffCount} belum dijadwalkan` : undefined} />
                <Stat label="Shift kerja" value={workShifts} hint="bulan ini" />
                <Stat label="Hari cuti" value={leaveDays} hint="cuti / izin" />
                <Stat label="Absensi tercatat" value={attendedDays} hint={`dari ${entries.length} jadwal`} />
              </div>
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
              {shifts.map((s) => (
                <LegendChip key={s.code} code={shiftCode(s.code)} label={s.label} hours={shiftHours(s)} palette={paletteOf(s.accent)} />
              ))}
              <LegendChip code={LEAVE_LOOK.code} label={LEAVE_LOOK.label} palette={LEAVE_LOOK.palette} />
              <LegendChip code={OFF_LOOK.code} label={OFF_LOOK.label} palette={OFF_LOOK.palette} />
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                <span className={cn('h-2 w-2 rounded-full', TONES.success.dot)} /> Absensi tercatat
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                <span className="h-4 w-4 rounded bg-slate-100 ring-1 ring-inset ring-slate-200" /> Sabtu / Minggu
              </span>
            </div>

            {roster.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-16 text-center">
                <Users className="mx-auto mb-2 h-7 w-7 text-slate-300" />
                <p className="text-sm font-semibold text-slate-600">Belum ada karyawan di toko ini.</p>
              </div>
            ) : (
              <ScheduleGrid month={selectedMonth} days={days} roster={roster} entryMap={entryMap} shifts={shifts} todayDay={todayDay} />
            )}

            {showing.note && <p className="px-1 text-xs italic text-slate-500">Catatan: {showing.note}</p>}
          </>
        )}
      </div>
    </div>
  );
}

'use client';
// components/pic/schedule/TodayCard.tsx
//
// "Hari ini" on the PIC Panel home: who works today, by shift (with hours),
// who already checked in, and who is off / on leave / has no schedule.

import { CalendarCheck, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import { empTypeLabel, type TodayRoster } from '@/lib/pic-schedule-view';

function NameList({ label, names }: { label: string; names: string[] }) {
  if (names.length === 0) return null;
  return (
    <p className="text-xs text-slate-500">
      <span className="font-semibold text-slate-600">{label} ({names.length}):</span> {names.join(', ')}
    </p>
  );
}

export default function TodayCard({ dayLabel, today }: { dayLabel: string; today: TodayRoster }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
          <CalendarCheck className="h-4 w-4" />
        </div>
        <div className="min-w-[9rem] flex-1">
          <p className="text-[10px] font-bold uppercase tracking-widest text-indigo-500">Hari ini</p>
          <p className="truncate text-sm font-bold text-slate-800">{dayLabel}</p>
        </div>
        <p className="text-xs text-slate-500 max-sm:w-full max-sm:pl-11">
          <span className="font-bold text-slate-800">{today.working}</span> orang masuk
          {today.working > 0 && (
            <> · <span className={cn('font-bold', TONES.success.strong)}>{today.checkedIn}</span> sudah absen</>
          )}
        </p>
      </header>

      <div className="space-y-3 px-4 py-3">
        {today.groups.length === 0 ? (
          <p className={cn('rounded-xl px-3 py-2 text-sm font-medium', TONES.warning.soft)}>Tidak ada yang dijadwalkan masuk hari ini.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
            {today.groups.map((g) => (
              <div key={g.look.code} className="rounded-xl border border-slate-100 p-2.5">
                <div className="mb-2 flex items-center gap-2">
                  <span
                    className="flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-[10px] font-bold"
                    style={{ background: g.look.palette.bg, color: g.look.palette.text, border: `1px solid ${g.look.palette.border}` }}
                  >
                    {g.look.code}
                  </span>
                  <p className="min-w-0 flex-1 truncate text-xs font-bold text-slate-700">{g.look.label}</p>
                  {g.look.hours && <span className="shrink-0 text-[11px] tabular-nums text-slate-400">{g.look.hours}</span>}
                </div>
                <ul className="flex flex-wrap gap-1">
                  {g.people.map((p) => (
                    <li
                      key={p.id}
                      title={`${p.name} · ${empTypeLabel(p.type)}${p.hasAttendance ? ' · sudah absen' : ' · belum absen'}`}
                      className={cn(
                        'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                        p.hasAttendance ? TONES.success.chip : 'border-slate-200 bg-slate-50 text-slate-600',
                      )}
                    >
                      {p.hasAttendance && <Check className="h-3 w-3 shrink-0" />}
                      <span className="truncate">{p.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {(today.off.length > 0 || today.leave.length > 0 || today.unscheduled.length > 0) && (
          <div className="space-y-0.5 border-t border-slate-100 pt-2">
            <NameList label="Cuti / Izin" names={today.leave} />
            <NameList label="Off" names={today.off} />
            <NameList label="Belum ada jadwal" names={today.unscheduled} />
          </div>
        )}
      </div>
    </section>
  );
}

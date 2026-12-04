'use client';
// components/pic/schedule/ScheduleGrid.tsx
//
// The PIC Panel's employee × day roster (read-only). Sticky header + name
// column inside its own scroll box, weekends shaded, today outlined, a
// per-employee total (Kerja · Off · Cuti) on the right and a "Masuk" line
// at the bottom counting who works each day — a day nobody works is flagged.

import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import {
  type PicDayEntry, type PicEmployee, type PicShift,
  cellLook, dayCoverage, empTypeLabel, employeeTotals, isWeekend, longDayLabel, weekdayShort,
} from '@/lib/pic-schedule-view';

export default function ScheduleGrid({ month, days, roster, entryMap, shifts, todayDay }: {
  month:    string;
  days:     number[];
  roster:   PicEmployee[];
  entryMap: Map<string, PicDayEntry>;
  shifts:   PicShift[];
  /** Day of `month` that is today in Jakarta, or -1. */
  todayDay: number;
}) {
  const shiftMap = useMemo(() => new Map(shifts.map((s) => [s.code, s])), [shifts]);
  const coverage = useMemo(() => dayCoverage(days, roster, entryMap), [days, roster, entryMap]);

  const dayHead = (d: number) => cn(
    'sticky top-0 z-20 min-w-[34px] border-b border-slate-200 px-0.5 py-2 text-center text-[10px] font-bold',
    d === todayDay ? 'bg-indigo-600 text-white' : isWeekend(month, d) ? 'bg-slate-100 text-slate-500' : 'bg-white text-slate-500',
  );
  const dayCol = (d: number) => cn(
    d === todayDay ? 'bg-indigo-50/70' : isWeekend(month, d) && 'bg-slate-50',
  );

  return (
    <div className="max-h-[calc(100vh-15rem)] overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 top-0 z-30 min-w-[128px] border-b border-r border-slate-200 bg-white px-3 py-2 text-left text-[10px] font-bold uppercase tracking-widest text-slate-400 sm:min-w-[184px]">
              Karyawan
            </th>
            {days.map((d) => (
              <th key={d} className={dayHead(d)} title={longDayLabel(month, d)}>
                <div className="text-[11px] leading-tight">{d}</div>
                <div className={cn('font-medium leading-tight', d === todayDay ? 'text-indigo-100' : 'opacity-70')}>{weekdayShort(month, d)}</div>
              </th>
            ))}
            {(['Kerja', 'Off', 'Cuti'] as const).map((h, i) => (
              <th key={h} className={cn('sticky top-0 z-20 min-w-[44px] border-b border-slate-200 bg-white px-1.5 py-2 text-center text-[10px] font-bold uppercase tracking-wide text-slate-400', i === 0 && 'border-l')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>

        <tbody>
          {roster.map((emp) => {
            const totals = employeeTotals(emp.id, days, entryMap);
            return (
              <tr key={emp.id} className="group">
                <td className="sticky left-0 z-10 max-w-[128px] border-b border-r border-slate-100 bg-white px-3 py-1.5 group-hover:bg-slate-50 sm:max-w-[184px]">
                  <p className="truncate font-semibold text-slate-800" title={emp.name}>{emp.name}</p>
                  <p className="text-[10px] font-medium text-slate-400">{empTypeLabel(emp.employeeType)}</p>
                </td>
                {days.map((d) => {
                  const entry = entryMap.get(`${emp.id}|${d}`);
                  const look = cellLook(entry, shiftMap);
                  const tip = look
                    ? [longDayLabel(month, d), `${look.label}${look.hours ? ` (${look.hours})` : ''}`, entry?.hasAttendance ? 'Absensi tercatat' : null].filter(Boolean).join(' · ')
                    : `${longDayLabel(month, d)} · Belum ada jadwal`;
                  return (
                    <td key={d} className={cn('border-b border-slate-100 p-0.5 text-center group-hover:bg-slate-50', dayCol(d))}>
                      <div
                        title={tip}
                        className={cn(
                          'relative mx-auto flex h-7 w-7 items-center justify-center rounded-md text-[9px] font-bold',
                          !look && 'border border-dashed border-slate-200',
                        )}
                        style={look ? { background: look.palette.bg, color: look.palette.text, border: `1px solid ${look.palette.border}` } : undefined}
                      >
                        {look?.code}
                        {entry?.hasAttendance && (
                          <span className={cn('absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-white', TONES.success.dot)} />
                        )}
                      </div>
                    </td>
                  );
                })}
                <td className="border-b border-l border-slate-100 px-1.5 text-center font-bold tabular-nums text-slate-700 group-hover:bg-slate-50">{totals.work}</td>
                <td className="border-b border-slate-100 px-1.5 text-center tabular-nums text-slate-400 group-hover:bg-slate-50">{totals.off}</td>
                <td className="border-b border-slate-100 px-1.5 text-center tabular-nums text-slate-400 group-hover:bg-slate-50">{totals.leave || '–'}</td>
              </tr>
            );
          })}
        </tbody>

        <tfoot>
          <tr>
            <td className="sticky bottom-0 left-0 z-30 border-r border-t border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Masuk</p>
              <p className="text-[10px] text-slate-400">orang / hari</p>
            </td>
            {days.map((d) => {
              const n = coverage.get(d) ?? 0;
              return (
                <td
                  key={d}
                  title={n === 0 ? `${longDayLabel(month, d)} · tidak ada yang masuk` : `${longDayLabel(month, d)} · ${n} orang masuk`}
                  className={cn(
                    'sticky bottom-0 z-20 border-t border-slate-200 py-2 text-center text-[11px] font-bold tabular-nums',
                    n === 0 ? cn(TONES.danger.tint, TONES.danger.strong) : d === todayDay ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-50 text-slate-600',
                  )}
                >
                  {n}
                </td>
              );
            })}
            <td colSpan={3} className="sticky bottom-0 z-20 border-l border-t border-slate-200 bg-slate-50" />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

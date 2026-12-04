// lib/pic-schedule-view.ts
//
// Pure view logic for the PIC Panel home (/pic — the store's monthly schedule).
// Client-safe: no DB, no React. The page and components/pic/schedule/* draw
// from here so the grid, the "Hari ini" card and the totals count the same way.
//
// Shift colours are the shift's own accent (shifts.accent, set by IT at
// /it/shift-tasks → paletteOf) and its letter is the Excel roster code
// (SHIFT_ROSTER_CODE) — the same code PIC types into the import sheet.

import { ACCENT_PALETTE, SHIFT_ROSTER_CODE, paletteOf, type Palette } from '@/lib/shift-tasks';

// ─── Types (what /api/pic/schedule/* send) ───────────────────────────────────

export interface PicShift {
  id:         number;
  code:       string;
  label:      string;
  startTime:  string | null;
  endTime:    string | null;
  accent:     string | null;
}

export interface PicDayEntry {
  id:       string;
  userId:   string;
  userName: string | null;
  userType: string | null;
  date:     string;
  shiftId:  number | null;
  shift:    string | null;
  isOff:    boolean;
  isLeave:  boolean;
  /** Attendance is recorded — an import never changes this day. */
  hasAttendance?: boolean;
}

export interface PicEmployee {
  id:           string;
  name:         string;
  employeeType: string | null;
}

// ─── Months / days ───────────────────────────────────────────────────────────

export const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const WEEKDAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const WEEKDAYS_ID_LONG = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export function monthLabel(ym: string | null | undefined): string {
  if (!ym) return '—';
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return `${MONTHS_ID[m - 1]} ${y}`;
}

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 0 = Sunday … 6 = Saturday, for day `day` of `ym`. */
export function weekdayOf(ym: string, day: number): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).getUTCDay();
}

export function weekdayShort(ym: string, day: number): string {
  return WEEKDAYS_ID[weekdayOf(ym, day)];
}

/** "Rabu, 3 Desember" */
export function longDayLabel(ym: string, day: number): string {
  const [, m] = ym.split('-').map(Number);
  return `${WEEKDAYS_ID_LONG[weekdayOf(ym, day)]}, ${day} ${MONTHS_ID[m - 1]}`;
}

export function isWeekend(ym: string, day: number): boolean {
  const w = weekdayOf(ym, day);
  return w === 0 || w === 6;
}

// ─── Employees ───────────────────────────────────────────────────────────────

export const EMP_TYPE_LABEL: Record<string, string> = { pic_1: 'PIC 1', pic_2: 'PIC 2', sa: 'SA', so: 'SO' };
const EMP_TYPE_ORDER: Record<string, number> = { pic_1: 0, pic_2: 1, sa: 2, so: 3 };

export function empTypeLabel(type: string | null | undefined): string {
  return (type && EMP_TYPE_LABEL[type]) || type || '—';
}

/** PIC 1 → PIC 2 → SA → others, then by name — the order of the Excel roster. */
export function sortRoster<T extends PicEmployee>(list: T[]): T[] {
  return [...list].sort((a, b) =>
    (EMP_TYPE_ORDER[a.employeeType ?? ''] ?? 9) - (EMP_TYPE_ORDER[b.employeeType ?? ''] ?? 9)
    || a.name.localeCompare(b.name, 'id'),
  );
}

// ─── Cells ───────────────────────────────────────────────────────────────────

export type CellKind = 'shift' | 'off' | 'leave';

export interface CellLook {
  kind:    CellKind;
  /** What the cell shows — the roster code (E, L, F, …), "C" or "OFF". */
  code:    string;
  /** "Morning", "Cuti / Izin", "Off". */
  label:   string;
  /** "08:00–17:00" for a shift with hours. */
  hours:   string | null;
  palette: Palette;
}

export const LEAVE_PALETTE: Palette = { dot: '#818cf8', bg: '#eef2ff', border: '#c7d2fe', text: '#3730a3' };
export const OFF_PALETTE: Palette   = { dot: '#cbd5e1', bg: '#f8fafc', border: '#e2e8f0', text: '#94a3b8' };

export const LEAVE_LOOK: Omit<CellLook, 'hours'> = { kind: 'leave', code: 'C', label: 'Cuti / Izin', palette: LEAVE_PALETTE };
export const OFF_LOOK: Omit<CellLook, 'hours'>   = { kind: 'off', code: 'OFF', label: 'Off', palette: OFF_PALETTE };

function hhmm(t: string | null): string | null {
  return t ? t.slice(0, 5) : null;
}

export function shiftHours(s: Pick<PicShift, 'startTime' | 'endTime'> | undefined): string | null {
  const a = hhmm(s?.startTime ?? null);
  const b = hhmm(s?.endTime ?? null);
  return a && b ? `${a}–${b}` : null;
}

export function shiftCode(code: string): string {
  return (SHIFT_ROSTER_CODE as Record<string, string>)[code] ?? code.slice(0, 2).toUpperCase();
}

export function shiftLook(code: string, shifts: Map<string, PicShift>): CellLook {
  const s = shifts.get(code);
  return {
    kind: 'shift',
    code: shiftCode(code),
    label: s?.label ?? code,
    hours: shiftHours(s),
    palette: s ? paletteOf(s.accent) : ACCENT_PALETTE.slate,
  };
}

export function cellLook(entry: PicDayEntry | undefined, shifts: Map<string, PicShift>): CellLook | null {
  if (!entry) return null;
  if (entry.isLeave) return { ...LEAVE_LOOK, hours: null };
  if (entry.isOff || !entry.shift) return { ...OFF_LOOK, hours: null };
  return shiftLook(entry.shift, shifts);
}

export function isWorking(entry: PicDayEntry | undefined): boolean {
  return !!entry && !entry.isOff && !entry.isLeave && !!entry.shift;
}

// ─── Indexing + totals ───────────────────────────────────────────────────────

/** `${userId}|${day}` → entry, for the month's Jakarta days (dates are day buckets). */
export function indexEntries(
  entries: PicDayEntry[],
  ym: string,
  dateKey: (d: string) => string,
): Map<string, PicDayEntry> {
  const map = new Map<string, PicDayEntry>();
  for (const e of entries) {
    const key = dateKey(e.date);
    if (!key.startsWith(`${ym}-`)) continue;
    map.set(`${e.userId}|${Number(key.slice(8))}`, e);
  }
  return map;
}

export interface EmployeeTotals { work: number; off: number; leave: number }

export function employeeTotals(userId: string, days: number[], map: Map<string, PicDayEntry>): EmployeeTotals {
  const t: EmployeeTotals = { work: 0, off: 0, leave: 0 };
  for (const d of days) {
    const e = map.get(`${userId}|${d}`);
    if (!e) continue;
    if (e.isLeave) t.leave++;
    else if (isWorking(e)) t.work++;
    else t.off++;
  }
  return t;
}

/** How many of the roster work on each day. */
export function dayCoverage(days: number[], roster: PicEmployee[], map: Map<string, PicDayEntry>): Map<number, number> {
  const out = new Map<number, number>();
  for (const d of days) {
    let n = 0;
    for (const emp of roster) if (isWorking(map.get(`${emp.id}|${d}`))) n++;
    out.set(d, n);
  }
  return out;
}

// ─── Today ───────────────────────────────────────────────────────────────────

export interface TodayGroup {
  look:   CellLook;
  people: { id: string; name: string; type: string | null; hasAttendance: boolean }[];
}

export interface TodayRoster {
  groups:  TodayGroup[];
  off:     string[];
  leave:   string[];
  /** Working today, and of those, how many already have attendance. */
  working: number;
  checkedIn: number;
  unscheduled: string[];
}

/** Who works today, grouped by shift in the shifts' own order. */
export function todayRoster(
  day: number,
  roster: PicEmployee[],
  map: Map<string, PicDayEntry>,
  shifts: PicShift[],
): TodayRoster {
  const byCode = new Map(shifts.map((s) => [s.code, s]));
  const order = new Map(shifts.map((s, i) => [s.code, i]));
  const groups = new Map<string, TodayGroup>();
  const off: string[] = [];
  const leave: string[] = [];
  const unscheduled: string[] = [];
  let working = 0;
  let checkedIn = 0;

  for (const emp of roster) {
    const e = map.get(`${emp.id}|${day}`);
    if (!e) { unscheduled.push(emp.name); continue; }
    if (e.isLeave) { leave.push(emp.name); continue; }
    if (!isWorking(e)) { off.push(emp.name); continue; }
    working++;
    if (e.hasAttendance) checkedIn++;
    const code = e.shift!;
    if (!groups.has(code)) groups.set(code, { look: shiftLook(code, byCode), people: [] });
    groups.get(code)!.people.push({ id: emp.id, name: emp.name, type: emp.employeeType, hasAttendance: !!e.hasAttendance });
  }

  return {
    groups: [...groups.entries()]
      .sort(([a], [b]) => (order.get(a) ?? 99) - (order.get(b) ?? 99))
      .map(([, g]) => g),
    off, leave, unscheduled, working, checkedIn,
  };
}

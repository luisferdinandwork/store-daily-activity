'use client';
// components/bin-check/BinDailyView.tsx
//
// "Progres Cek Bin" store page → tab "Harian": the month day by day (buildBinDays in lib/bin-round.ts), newest first.
// A day row = the day's list of 20 bins as a strip of squares + how many came out right / with a mistake / not
// scanned; it opens to the bins themselves — GREEN = right, YELLOW = the check found a mistake, grey = not scanned
// (DAY_TILE_LOOK). A scanned bin opens its check result (BinResultModal, ‹ › through the day's bins). Bins the staff
// scanned that day without them being on a list are shown under "Di-scan di luar daftar". Runs of days without a
// list or a scan fold into one line.

import { Fragment, useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, CircleDashed, Plus } from 'lucide-react';

import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import {
  accuracyPct,
  buildBinDays,
  formatPct,
  isEmptyDay,
  pendingBins,
  shortDay,
  type BinDayTile,
  type BinDayView,
  type BinProgressDetail,
} from '@/lib/bin-round';
import { DAY_TILE_LOOK, Panel, accuracyTone, dayLabel } from './shared';
import type { BinModalItem } from './BinResultModal';

export interface BinDailyViewProps {
  detail: BinProgressDetail;
  /** Opens the bin modal on `items[index]`. */
  onOpenBin: (items: BinModalItem[], index: number, context: string) => void;
}

type Block = { kind: 'day'; day: BinDayView } | { kind: 'gap'; from: string; to: string; count: number };

export default function BinDailyView({ detail, onOpenBin }: BinDailyViewProps) {
  const days = useMemo(() => buildBinDays(detail), [detail]);
  const binByCode = useMemo(() => new Map(detail.bins.map((b) => [b.binCode, b])), [detail.bins]);
  const isCurrent = detail.yearMonth === detail.today.slice(0, 7);

  // Days newest first; empty days (no list, no scan) folded into runs — except today, which explains itself.
  const blocks = useMemo(() => {
    const out: Block[] = [];
    for (const d of days) {
      const empty = isEmptyDay(d) && d.day !== detail.today;
      const last = out[out.length - 1];
      if (empty && last?.kind === 'gap') {
        last.from = d.day;
        last.count += 1;
      } else if (empty) out.push({ kind: 'gap', from: d.day, to: d.day, count: 1 });
      else out.push({ kind: 'day', day: d });
    }
    return out;
  }, [days, detail.today]);

  const withData = days.filter((d) => !isEmptyDay(d));
  // Every checked bin counts on exactly one day, so these add up to the month's figures.
  const month = { correctBins: withData.reduce((n, d) => n + d.correct, 0), wrongBins: withData.reduce((n, d) => n + d.wrong, 0) };
  const monthAccuracy = accuracyPct(month);

  // The newest day with something in it starts open.
  const [open, setOpen] = useState<Set<string> | null>(null);
  const opened = open ?? new Set(withData.slice(0, 1).map((d) => d.day));
  const toggle = (day: string) =>
    setOpen(() => {
      const next = new Set(opened);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return next;
    });

  const openTile = (d: BinDayView, tile: BinDayTile) => {
    const clickable = [...d.listed, ...d.extra].filter((t) => t.checkedOn);
    const items: BinModalItem[] = clickable.map((t) => ({ binCode: t.binCode, bin: binByCode.get(t.binCode) ?? null }));
    const index = clickable.findIndex((t) => t === tile);
    if (index >= 0) onOpenBin(items, index, `Harian ${dayLabel(d.day)}`);
  };

  return (
    <Panel
      title="Cek bin harian"
      meta={
        withData.length
          ? `${withData.filter((d) => d.hasList).length} hari dengan daftar · ${month.correctBins.toLocaleString('id-ID')} bin benar · ${month.wrongBins.toLocaleString('id-ID')} ada kesalahan · akurasi ${formatPct(monthAccuracy)}`
          : undefined
      }
      action={<Legend />}
    >
      {withData.length === 0 && !(isCurrent && days[0]?.day === detail.today) ? (
        <p className="flex items-center justify-center gap-2 px-5 py-10 text-center text-sm text-slate-500">
          <CalendarDays className="h-4 w-4" /> Belum ada daftar cek bin harian di bulan ini.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {blocks.map((b) =>
            b.kind === 'gap' ? (
              <li key={`gap-${b.to}`} className="flex items-center gap-2 px-4 py-2 text-xs text-slate-400 sm:px-5">
                <CircleDashed className="h-3.5 w-3.5" />
                {b.count === 1 ? dayLabel(b.from) : `${shortDay(b.from)} – ${shortDay(b.to)}`} · tidak ada daftar bin
              </li>
            ) : (
              <DayRow
                key={b.day.day}
                d={b.day}
                today={detail.today}
                allChecked={!!detail.stats && pendingBins(detail.stats) === 0}
                open={opened.has(b.day.day)}
                onToggle={() => toggle(b.day.day)}
                onTile={(t) => openTile(b.day, t)}
              />
            ),
          )}
        </ul>
      )}
    </Panel>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-slate-500">
      {(['correct', 'wrong', 'not_scanned'] as const).map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className={cn('h-2.5 w-2.5 rounded-sm', TONES[DAY_TILE_LOOK[s].tone].dot)} />
          {DAY_TILE_LOOK[s].label}
        </span>
      ))}
    </div>
  );
}

function DayRow({
  d,
  today,
  allChecked,
  open,
  onToggle,
  onTile,
}: {
  d: BinDayView;
  today: string;
  allChecked: boolean;
  open: boolean;
  onToggle: () => void;
  onTile: (t: BinDayTile) => void;
}) {
  const isToday = d.day === today;
  const empty = isEmptyDay(d);

  if (empty) {
    // Only today reaches here empty: its list is made when the staff open the task.
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
        <DayTitle d={d} isToday={isToday} />
        <p className="flex items-center gap-1.5 text-xs text-slate-500">
          <CircleDashed className="h-3.5 w-3.5" />
          {allChecked ? 'Semua bin bulan ini sudah dicek.' : 'Daftar hari ini belum dibuat — dibuat saat staf membuka task Cek BIN hari ini.'}
        </p>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={cn('flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:px-5', open && 'bg-slate-50/70')}
      >
        <DayTitle d={d} isToday={isToday} />
        <TileStrip tiles={[...d.listed, ...d.extra]} extraFrom={d.listed.length} />
        <div className="ml-auto flex items-center gap-3">
          <DayCounts d={d} isToday={isToday} />
          <span className={cn('w-12 text-right text-sm font-black tabular-nums', TONES[accuracyTone(d.accuracy)].strong)} title="Akurasi: bin benar ÷ bin di-scan">
            {formatPct(d.accuracy)}
          </span>
          <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} />
        </div>
      </button>

      {open && (
        <div className="space-y-3 border-t border-slate-100 bg-slate-50/40 px-4 pb-4 pt-3 sm:px-5">
          {d.listed.length > 0 ? (
            <TileGrid tiles={d.listed} day={d.day} today={today} onTile={onTile} />
          ) : (
            <p className="text-xs text-slate-500">Tidak ada daftar bin hari ini — bin di bawah di-scan staf tanpa daftar.</p>
          )}
          {d.extra.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                <Plus className="h-3.5 w-3.5" /> Di-scan di luar daftar · {d.extra.length} bin
              </p>
              <TileGrid tiles={d.extra} day={d.day} today={today} onTile={onTile} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function DayTitle({ d, isToday }: { d: BinDayView; isToday: boolean }) {
  return (
    <div className="w-36 flex-shrink-0">
      <p className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
        {dayLabel(d.day)}
        {isToday && <span className={cn('rounded-full border px-1.5 py-px text-[10px] font-bold', TONES.active.chip)}>Hari ini</span>}
      </p>
      <p className="text-[11px] text-slate-500">
        {d.hasList
          ? `${d.listed.length} bin di daftar${d.extra.length ? ` · +${d.extra.length} di luar daftar` : ''}`
          : `Tanpa daftar${d.extra.length ? ` · ${d.extra.length} bin di-scan` : ''}`}
      </p>
    </div>
  );
}

/** The day's bins as small squares, list first, extra bins after a gap. */
function TileStrip({ tiles, extraFrom }: { tiles: BinDayTile[]; extraFrom: number }) {
  return (
    <div className="flex max-w-full flex-wrap items-center gap-[3px]" aria-hidden>
      {tiles.map((t, i) => (
        <Fragment key={`${t.binCode}-${i}`}>
          {i === extraFrom && i > 0 && <span className="w-1.5" />}
          <span className={cn('h-3 w-3 rounded-[3px]', TONES[DAY_TILE_LOOK[t.state].tone].dot)} />
        </Fragment>
      ))}
    </div>
  );
}

function DayCounts({ d, isToday }: { d: BinDayView; isToday: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2.5 text-xs font-semibold tabular-nums">
      <span className={TONES.success.strong}>{d.correct} benar</span>
      <span className={d.wrong ? TONES.warning.strong : 'text-slate-400'}>{d.wrong} ada kesalahan</span>
      {d.notScanned > 0 && (
        <span className="text-slate-400">
          {d.notScanned} {isToday ? 'belum' : 'tidak'} di-scan
        </span>
      )}
    </p>
  );
}

function TileGrid({ tiles, day, today, onTile }: { tiles: BinDayTile[]; day: string; today: string; onTile: (t: BinDayTile) => void }) {
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-5">
      {tiles.map((t) => {
        const look = DAY_TILE_LOOK[t.state];
        const tone = TONES[look.tone];
        const clickable = !!t.checkedOn;
        const otherDay = t.checkedOn && t.checkedOn !== day ? ` · ${shortDay(t.checkedOn)}` : '';
        const label =
          t.state === 'correct'
            ? `Benar${otherDay}`
            : t.state === 'wrong'
              ? `Ada kesalahan${t.wrongCount ? ` · ${t.wrongCount} item` : ''}${otherDay}`
              : t.checkedOn
                ? `Di-scan ${shortDay(t.checkedOn)}`
                : day === today
                  ? 'Belum di-scan'
                  : 'Tidak di-scan';
        const body = (
          <>
            <span
              className={cn(
                'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums',
                t.state === 'not_scanned' ? 'bg-slate-100 text-slate-400' : tone.solid,
              )}
            >
              {t.position ?? '+'}
            </span>
            <span className="min-w-0">
              <span className={cn('block break-all font-mono text-xs font-bold', t.state === 'not_scanned' ? 'text-slate-500' : 'text-slate-900')}>{t.binCode}</span>
              <span className={cn('block text-[10px] font-semibold', t.state === 'not_scanned' ? 'text-slate-400' : tone.strong)}>{label}</span>
            </span>
          </>
        );
        const box = cn(
          'flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left',
          t.state === 'not_scanned' ? 'border-slate-200 bg-white' : cn(tone.border, tone.tint),
        );
        return (
          <li key={t.binCode}>
            {clickable ? (
              <button type="button" onClick={() => onTile(t)} className={cn(box, 'transition hover:shadow-sm hover:brightness-[0.98] focus-visible:outline-2 focus-visible:outline-indigo-500')}>
                {body}
              </button>
            ) : (
              <div className={box}>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}


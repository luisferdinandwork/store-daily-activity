'use client';
// app/ops/tasks/progress/task-detail.tsx

import { createContext, useCallback, useContext, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Banknote,
  Box,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleSlash,
  ClipboardList,
  CreditCard,
  ImageOff,
  PauseCircle,
  ShieldCheck,
  Store,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { TONES, taskStatusTone } from '@/lib/status-theme';
import { taskStatusInfo, taskStatusTile } from '@/components/status/TaskStatus';
import { ZoomableImage } from '@/components/shared/ZoomableImage';
import BinCheckResults from '@/components/employee/BinCheckResults';
import { jakartaDateKey } from '@/lib/day-bucket';
import {
  closingSalesTotal,
  EDC_METHODS,
  EDC_METHOD_LABELS,
  isSingleAmountBank,
  INDODANA_PHOTO_LABEL,
  OP_ME_VOUCHER_LABEL,
  summariseEdc,
  type ClosingSalesTotal,
  type EdcEntryLike,
  type EdcSummary,
} from '@/lib/store-closing-edc';
import { SPECIAL_ORDER_PHOTO_LABEL, parseSpecialOrderPhotos } from '@/lib/store-closing-special-order';

// ─── Types ────────────────────────────────────────────────────────────────────

export type TaskStatus =
  | 'not_started'
  | 'in_progress'
  | 'completed'
  | 'pending'
  | 'verified'
  | 'rejected';

export type FlatTask = {
  id: string;
  type: string;
  scheduleId: string;
  userId: string;
  userName: string | null;
  // Actor display fields resolved server-side.
  completedBy: string | null;
  completedByName: string | null;
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  storeId: string;
  shift: 'morning' | 'evening' | 'full_day' | null;
  date: string;
  status: TaskStatus | string | null;
  notes: string | null;
  completedAt: string | null;
  isBalanced: boolean | null;
  parentTaskId: number | null;
  extra: Record<string, unknown>;
  // Scheduled, but nobody on that shift has opened the task yet — no row/data.
  isPlaceholder?: boolean;
};

// ─── Label / icon maps ──────────────────────────────────────────────────────

export const TASK_LABELS: Record<string, string> = {
  store_front: 'Store Front',
  store_opening: 'Store Opening',
  setoran: 'Setoran',
  cek_bin: 'Cek Bin',
  vm_checklist: 'VM Checklist',
  marketing_check: 'Marketing Check',
  cek_uang_modal: 'Cek Uang Modal',
  briefing: 'Briefing',
  serah_terima: 'Serah Terima',
  store_closing: 'Store Closing',
  grooming: 'Grooming',
};

/**
 * Task types whose detail carries photos (they render `PhotoGrid`s): Store Opening,
 * Store Front, Setoran, Store Closing, Grooming. Only these get the big zoomable photo
 * stage in TaskDetailModal; every other task (Cek Bin, VM Checklist, Marketing Check,
 * Cek Uang Modal, Briefing) opens as a compact single-column dialog. Decided by TYPE,
 * not by whether this store happens to have photos, so the dialog doesn't change shape
 * while Ops steps from store to store. A new task type with photos goes in here.
 */
export const PHOTO_TASK_TYPES: ReadonlySet<string> = new Set([
  'store_opening',
  'store_front',
  'setoran',
  'store_closing',
  'grooming',
]);

export const taskHasPhotos = (type: string): boolean => PHOTO_TASK_TYPES.has(type);

export const TASK_ICONS: Record<string, React.ElementType> = {
  store_opening: Store,
  store_front: Camera,
  setoran: Wallet,
  cek_bin: Box,
  vm_checklist: ClipboardList,
  marketing_check: ClipboardList,
  cek_uang_modal: Banknote,
  briefing: Users,
  serah_terima: ClipboardList,
  store_closing: CreditCard,
  grooming: User,
};

// ─── Formatters ──────────────────────────────────────────────────────────────

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

export function fmtAmount(val: unknown): string {
  const n = Number(val);
  if (!val || isNaN(n)) return '—';
  return `Rp ${n.toLocaleString('id-ID')}`;
}

function fmtRupiah(val: unknown): string {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 'Rp 0';
  return `Rp ${n.toLocaleString('id-ID')}`;
}

// Words and colours of a task status are shared (components/status/TaskStatus.tsx, lib/status-theme.ts).
export function statusLabel(status: string | null | undefined): string {
  return taskStatusInfo(status).label;
}

export function statusBadgeClass(status: string | null | undefined): string {
  return TONES[taskStatusTone(status)].chip;
}

// ─── Who did the task ────────────────────────────────────────────────────────
//
// The task list names the person behind the work, not the PIC: a finished task
// is credited to whoever completed it (falling back to whoever opened it — the
// vm / briefing / cek-uang-modal rows keep no separate "completed by"), a task
// in the works to whoever opened it, and a task nobody has started names nobody.

export type TaskDoer = {
  /** "Dikerjakan oleh", "Sedang dikerjakan oleh" or "Belum dikerjakan". */
  label: string;
  /** The person, when somebody has started it. */
  who: string | null;
  /** When it was finished ("14:32"), if it was. */
  time: string | null;
};

export function taskDoer(
  task: Pick<FlatTask, 'status' | 'isPlaceholder' | 'userName' | 'userId' | 'completedByName' | 'completedAt'>,
): TaskDoer {
  const status = task.status ?? 'not_started';
  if (task.isPlaceholder || status === 'not_started') return { label: 'Belum dikerjakan', who: null, time: null };

  const opener = task.userName ?? task.userId;
  if (status === 'in_progress') return { label: 'Sedang dikerjakan oleh', who: opener, time: null };

  const finished = status === 'completed' || status === 'verified' || status === 'rejected';
  return {
    label: 'Dikerjakan oleh',
    who: finished ? (task.completedByName ?? opener) : opener,
    time: finished && task.completedAt ? fmtTime(task.completedAt) : null,
  };
}

/** "Dikerjakan oleh Budi · 14:32" — the person in bold, the rest quiet. */
export function DoerLine({ task, className }: { task: Parameters<typeof taskDoer>[0]; className?: string }) {
  const { label, who, time } = taskDoer(task);
  return (
    <p className={cn('truncate text-slate-400', className)}>
      {label}
      {who && <> <span className="font-semibold text-slate-700">{who}</span></>}
      {time && <> · {time}</>}
    </p>
  );
}

// ─── Actor-name resolution ───────────────────────────────────────────────────
//
// For a checklist key like `loginPos`, the server stores `loginPosBy` (id) and
// `loginPosByName` (resolved name). Prefer the name, fall back to the id, and
// return null when nothing was recorded.

export function actorName(
  extra: Record<string, unknown>,
  baseKey: string,
): string | null {
  const name = extra[`${baseKey}ByName`];
  if (typeof name === 'string' && name.length > 0) return name;
  const id = extra[`${baseKey}By`];
  if (typeof id === 'string' && id.length > 0) return id;
  return null;
}

function actorAt(extra: Record<string, unknown>, baseKey: string): string | null {
  const at = extra[`${baseKey}At`];
  return typeof at === 'string' && at.length > 0 ? at : null;
}

// ─── Photo helpers ───────────────────────────────────────────────────────────
//
// `extra` photo fields can arrive as a string[] (already parsed server-side),
// a raw JSON string, or a single plain path string. `asPhotos` normalises all
// three into a clean string[].
//
// ⚠️ Adjust `resolvePhotoUrl` to match where your uploads actually live
//    (e.g. a CDN base, an S3 bucket, or a `/api/files/…` proxy route).

export function resolvePhotoUrl(path: string): string {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  if (path.startsWith('/')) return path;
  return `/${path}`;
}

export function asPhotos(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string' && v.length > 0);
  }
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return [];
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        return Array.isArray(parsed)
          ? parsed.filter((v): v is string => typeof v === 'string' && v.length > 0)
          : [];
      } catch {
        return [];
      }
    }
    return [s];
  }
  return [];
}

// ─── Lightbox ────────────────────────────────────────────────────────────────

function Lightbox({
  urls,
  index,
  onChange,
  onClose,
  brokenUrls,
  onPhotoError,
}: {
  urls: string[];
  index: number;
  onChange: (i: number) => void;
  onClose: () => void;
  brokenUrls: Set<string>;
  onPhotoError: (url: string) => void;
}) {
  const go = useCallback(
    (dir: number) => onChange((index + dir + urls.length) % urls.length),
    [index, urls.length, onChange],
  );

  useEffect(() => {
    // Capture + stop: the viewer is opened from inside a sheet / dialog, whose own Escape
    // handler would otherwise close that as well — Escape should only close the viewer.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'ArrowRight') { e.stopPropagation(); go(1); }
      if (e.key === 'ArrowLeft') { e.stopPropagation(); go(-1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, onClose]);

  // Portal straight to <body> — this is opened from deep inside
  // TaskDetailView's `overflow-hidden` scroll panel, and browsers clip
  // `position: fixed` descendants to a clipped/scrolling ancestor's box
  // despite the fixed containing block technically being the viewport. Left
  // in place, the panel's own header (a sibling a few levels up) painted on
  // top of the lightbox. Rendering outside that subtree avoids the clip
  // entirely instead of trying to out-z-index it.
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      // A Radix sheet / dialog behind this sets `pointer-events: none` on <body>, which this portal
      // would inherit — without `auto` every click falls through to the sheet's overlay and closes it.
      style={{ pointerEvents: 'auto' }}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
        aria-label="Tutup"
      >
        <X className="h-5 w-5" />
      </button>

      {urls.length > 1 && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); go(-1); }}
          className="absolute left-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          aria-label="Sebelumnya"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      )}

      {brokenUrls.has(urls[index]) ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex h-[50vh] w-[50vw] max-w-md flex-col items-center justify-center gap-2 rounded-lg bg-white/10 text-white"
        >
          <ImageOff className="h-10 w-10 text-white/50" />
          <p className="text-sm font-semibold text-white/70">Foto tidak tersedia</p>
        </div>
      ) : (
        // Same zoomable stage as the Finance petty cash receipt: wheel / double-click to zoom,
        // drag to pan. Clicks inside it must not reach the backdrop (which closes the viewer).
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex h-[88vh] w-[min(90vw,1100px)] overflow-hidden rounded-lg shadow-2xl"
        >
          <ZoomableImage
            key={urls[index]}
            src={urls[index]}
            alt={`Foto ${index + 1}`}
            onError={() => onPhotoError(urls[index])}
            className="flex-1"
          />
        </div>
      )}

      {urls.length > 1 && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); go(1); }}
          className="absolute right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          aria-label="Berikutnya"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      )}

      {urls.length > 1 && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white">
          {index + 1} / {urls.length}
        </div>
      )}
    </div>,
    document.body,
  );
}

// ─── Photo stage ─────────────────────────────────────────────────────────────
//
// Inside the task detail modal (components/tasks/TaskDetailModal.tsx) the photos
// are not opened in a lightbox: every PhotoGrid reports its photos to the modal,
// which shows the chosen one in the zoomable stage next to the task's details.
// Anywhere else (PIC tasks, IT task pages) there is no stage and a PhotoGrid
// opens its own zoomable lightbox.

export interface PhotoStage {
  register: (id: string, label: string, urls: string[]) => void;
  unregister: (id: string) => void;
  /** Photos are picked by key (`<grid id>#<position>`), not URL — two photos may share one URL. */
  select: (key: string) => void;
  /** Key of the photo currently on the stage. */
  active: string | null;
}

export const photoKey = (gridId: string, index: number) => `${gridId}#${index}`;

export const PhotoStageContext = createContext<PhotoStage | null>(null);

// ─── PhotoGrid (opens the stage it sits in, else its own lightbox) ───────────

export function PhotoGrid({
  label,
  photos,
  columns = 3,
  emptyHint,
}: {
  label?: string;
  photos: unknown;
  columns?: 1 | 2 | 3;
  emptyHint?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [brokenUrls, setBrokenUrls] = useState<Set<string>>(new Set());
  const urls = asPhotos(photos).map(resolvePhotoUrl).filter(Boolean);

  const stage = useContext(PhotoStageContext);
  const register = stage?.register;
  const unregister = stage?.unregister;
  const id = useId();
  const urlKey = urls.join('\n');
  useEffect(() => {
    if (!register || !unregister || !urlKey) return;
    register(id, label ?? 'Foto', urlKey.split('\n'));
    return () => unregister(id);
  }, [register, unregister, id, label, urlKey]);

  const markBroken = (url: string) =>
    setBrokenUrls((prev) => (prev.has(url) ? prev : new Set(prev).add(url)));

  if (urls.length === 0) {
    if (!emptyHint) return null;
    return (
      <div className="py-1.5">
        {label && <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">{label}</p>}
        <p className="text-xs text-amber-500">{emptyHint}</p>
      </div>
    );
  }

  const gridCols =
    columns === 1 ? 'grid-cols-1' : columns === 2 ? 'grid-cols-2' : 'grid-cols-3';

  return (
    <div className="py-1.5">
      {label && (
        <p className="mb-1.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
          <Camera className="h-3 w-3" />
          {label} · {urls.length}
        </p>
      )}
      <div className={cn('grid gap-2', gridCols)}>
        {urls.map((url, i) =>
          brokenUrls.has(url) ? (
            <div
              key={`${url}-${i}`}
              className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-300"
            >
              <ImageOff className="h-5 w-5" />
              <span className="text-[9px] font-semibold text-slate-400">Tidak tersedia</span>
            </div>
          ) : (
            <button
              key={`${url}-${i}`}
              type="button"
              onClick={() => (stage ? stage.select(photoKey(id, i)) : setActive(i))}
              className={cn(
                'group relative aspect-square overflow-hidden rounded-lg border bg-slate-50',
                stage?.active === photoKey(id, i) ?'border-indigo-500 ring-2 ring-indigo-500/40' : 'border-slate-200',
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt={`${label ?? 'Foto'} ${i + 1}`}
                loading="lazy"
                onError={() => markBroken(url)}
                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
              />
              <span className="absolute inset-0 bg-black/0 transition group-hover:bg-black/10" />
            </button>
          ),
        )}
      </div>
      {active !== null && (
        <Lightbox
          urls={urls}
          index={active}
          onChange={setActive}
          onClose={() => setActive(null)}
          brokenUrls={brokenUrls}
          onPhotoError={markBroken}
        />
      )}
    </div>
  );
}

// ─── Mini-atoms ──────────────────────────────────────────────────────────────

export function CheckRow({
  label, done, by, at,
}: { label: string; done: boolean; by?: string | null; at?: string | null }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <div className="flex items-center gap-2">
        {done
          ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          : <Circle className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
        <span className={cn('text-xs font-medium', done ? 'text-slate-700' : 'text-amber-700')}>{label}</span>
      </div>
      {done && (by || at) && (
        <span className="shrink-0 text-right text-[10px] text-slate-400">
          {by ? by : ''}{by && at ? ' · ' : ''}{at ? fmtTime(at) : ''}
        </span>
      )}
    </div>
  );
}

export function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-xs font-semibold text-slate-400">{label}</span>
      <span className="text-xs font-semibold text-slate-700">{value}</span>
    </div>
  );
}

function NotesBlock({ notes }: { notes: string | null | undefined }) {
  if (!notes) return null;
  return <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">{notes}</p>;
}

// ─── Serah Terima board ──────────────────────────────────────────────────────
//
// Serah Terima is a shared, rolling per-store handover board — unlike every
// other task on this page, it has no date/status columns and is never
// "completed" as a whole (see lib/db/utils/serah-terima.ts). It's shown
// here as a backlog/health panel (active items + staleness) plus a
// collapsible history, rather than folded into the completed/total tally.

export type SerahTerimaEntryView = {
  id: string;
  message: string;
  createdByUserId: string;
  createdByName: string;
  createdAt: string | null;
  isCompleted: boolean;
  completedByUserId: string | null;
  completedByName: string | null;
  completedAt: string | null;
  isOnHold: boolean;
  note: string | null;
  photoUrl: string | null;
};

export type SerahTerimaBoardView = {
  active: SerahTerimaEntryView[];
  recentCompleted: SerahTerimaEntryView[];
};

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

function timeAgo(iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'baru saja';
  if (mins < 60) return `${mins} menit lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return `${days} hari lalu`;
}

function isStaleEntry(iso: string | null): boolean {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() > STALE_THRESHOLD_MS;
}

export function SerahTerimaPanel({ board }: { board: SerahTerimaBoardView }) {
  const [showHistory, setShowHistory] = useState(false);
  const oldest = board.active[0] ?? null;
  const isStale = isStaleEntry(oldest?.createdAt ?? null);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className={cn(
            'flex h-8 w-8 items-center justify-center rounded-lg',
            board.active.length > 0 ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600',
          )}>
            <ClipboardList className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">Serah Terima</p>
            <p className="text-[11px] text-slate-400">Papan handover berjalan · tidak terikat tanggal</p>
          </div>
        </div>
        <span className={cn(
          'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold',
          board.active.length > 0 ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700',
        )}>
          {board.active.length} item aktif
        </span>
      </div>

      {isStale && oldest && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
          <p className="text-[11px] text-red-700">Item tertua sudah {timeAgo(oldest.createdAt)} belum ditangani.</p>
        </div>
      )}

      {board.active.length === 0 ? (
        <p className="mt-3 text-xs text-slate-400">Tidak ada item aktif.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {board.active.map((e) => (
            <div
              key={e.id}
              className={cn(
                'rounded-lg border px-3 py-2',
                e.isOnHold ? 'border-amber-200 bg-amber-50' : 'border-slate-100 bg-slate-50',
              )}
            >
              <div className="flex items-center gap-1.5">
                <p className="text-xs text-slate-700">{e.message}</p>
                {e.isOnHold && (
                  <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-700">Ditahan</span>
                )}
              </div>
              {e.isOnHold && e.note && (
                <p className="mt-1 text-[11px] text-amber-700">Alasan: {e.note}</p>
              )}
              <div className="mt-1 flex items-center gap-2">
                <p className="text-[10px] text-slate-400">{e.createdByName} · {timeAgo(e.createdAt)}</p>
                {e.photoUrl && (
                  <a href={e.photoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={e.photoUrl} alt="Bukti foto" className="h-8 w-8 rounded-md border border-slate-200 object-cover" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {board.recentCompleted.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600"
          >
            {showHistory ? 'Sembunyikan' : 'Lihat'} riwayat selesai ({board.recentCompleted.length})
          </button>
          {showHistory && (
            <div className="mt-2 space-y-2">
              {board.recentCompleted.map((e) => (
                <div key={e.id} className="rounded-lg border border-slate-100 px-3 py-2">
                  <p className="text-xs text-slate-500 line-through decoration-slate-300">{e.message}</p>
                  {e.note && <p className="mt-1 text-[11px] text-slate-500">Catatan: {e.note}</p>}
                  <div className="mt-1 flex items-center gap-2">
                    <p className="text-[10px] text-slate-400">
                      {e.createdByName} → {e.completedByName ?? '—'} · {timeAgo(e.completedAt)}
                    </p>
                    {e.photoUrl && (
                      <a href={e.photoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={e.photoUrl} alt="Bukti foto" className="h-8 w-8 rounded-md border border-slate-200 object-cover" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Shared footer that surfaces who completed/verified the task using the
// server-resolved display names.
function ActorFooter({ task }: { task: FlatTask }) {
  const completedName = task.completedByName ?? task.completedBy;
  const verifiedName = task.verifiedByName ?? task.verifiedBy;

  if (!completedName && !verifiedName && !task.completedAt) return null;

  return (
    <div className="mt-3 space-y-1 rounded-lg bg-slate-50 px-3 py-2">
      {completedName && (
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <CheckCircle2 className="h-3 w-3 text-emerald-500" /> Diselesaikan oleh
          </span>
          <span className="text-xs font-semibold text-slate-700">
            {completedName}{task.completedAt ? ` · ${fmtTime(task.completedAt)}` : ''}
          </span>
        </div>
      )}
      {verifiedName && (
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <ShieldCheck className="h-3 w-3 text-teal-500" /> Diverifikasi oleh
          </span>
          <span className="text-xs font-semibold text-slate-700">
            {verifiedName}{task.verifiedAt ? ` · ${fmtTime(task.verifiedAt)}` : ''}
          </span>
        </div>
      )}
    </div>
  );
}

// ─── Per-task detail bodies ──────────────────────────────────────────────────

function StoreOpeningDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  // Each checklist row resolves its own actor name from extra via actorName().
  const checks = [
    { label: 'Login POS / Kasir',  base: 'loginPos',          done: !!e.loginPos },
    { label: 'Cek Absen Sunfish',  base: 'checkAbsenSunfish', done: !!e.checkAbsenSunfish },
    { label: 'Tarik SOH & Sales',  base: 'tarikSohSales',     done: !!e.tarikSohSales },
    { label: 'Cek Lampu',          base: 'cekLamp',           done: !!e.cekLamp },
    { label: 'Cek Sound System',   base: 'cekSoundSystem',    done: !!e.cekSoundSystem },
  ];
  const doneCount = checks.filter(c => c.done).length;

  const fiveR: { label: string; base: string; photos: unknown }[] = [
    { label: '5R Area Kasir',  base: 'fiveRAreaKasir',  photos: e.fiveRAreaKasirPhotos },
    { label: '5R Depan Toko',  base: 'fiveRAreaDepan',  photos: e.fiveRAreaDepanPhotos },
    { label: '5R Sisi Kanan',  base: 'fiveRAreaKanan',  photos: e.fiveRAreaKananPhotos },
    { label: '5R Sisi Kiri',   base: 'fiveRAreaKiri',   photos: e.fiveRAreaKiriPhotos },
    { label: '5R Gudang',      base: 'fiveRAreaGudang', photos: e.fiveRAreaGudangPhotos },
  ];

  return (
    <div>
      <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">{doneCount}/{checks.length} checklist selesai</p>
      <div className="divide-y divide-slate-100">
        {checks.map(c => (
          <CheckRow
            key={c.base}
            label={c.label}
            done={c.done}
            by={actorName(e, c.base)}
            at={actorAt(e, c.base)}
          />
        ))}
      </div>

      <div className="mt-3 space-y-2">
        <PhotoGrid label="Foto Meja / Cash Drawer" photos={e.cashDrawerPhotos ?? e.cashierDeskPhotos} columns={2} emptyHint="Belum ada foto cash drawer." />
        {fiveR.map(area => (
          <PhotoGrid
            key={area.base}
            label={area.label}
            photos={area.photos}
            columns={2}
            emptyHint={`Belum ada foto ${area.label}.`}
          />
        ))}
      </div>

      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

function StoreFrontDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  return (
    <div>
      <div className="space-y-1 divide-y divide-slate-100">
        <InfoRow label="Dikerjakan oleh" value={task.userName ?? task.userId} />
      </div>
      <div className="mt-2 space-y-2">
        <PhotoGrid label="Foto Storefront" photos={e.storefrontPhotos} columns={3} emptyHint="Belum ada foto storefront." />
        <PhotoGrid label="Foto Rolling Door" photos={e.rollingDoorClosedPhoto} columns={2} emptyHint="Belum ada foto rolling door." />
      </div>
      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

function SetoranDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  const actualReceived = e.actualReceivedAmount ?? e.expectedAmount;
  const previousUnpaid = e.previousUnpaidAmount ?? e.carriedDeficit;
  const requiredStore  = e.requiredStoreAmount;
  const stored         = e.storedAmount ?? e.amount;
  const unpaid         = e.unpaidAmount;
  const isNoSetoran    = Boolean(e.isNoSetoran);
  const hasSmallSetoranPhotos = Boolean(e.cashierPhoto) || Boolean(e.atmCardPhoto);
  return (
    <div>
      {isNoSetoran && (
        <div className="mb-2 flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500">
          <Wallet className="h-3.5 w-3.5" />
          Tidak ada setoran hari ini
        </div>
      )}
      {/* Same words as Finance Setoran Review + IT Koreksi Setoran (the staff
          app calls these "uang aktual diterima" / "total uang cash drawer" /
          "total wajib disetor"). */}
      <div className="space-y-1 divide-y divide-slate-100">
        <InfoRow label="Uang diterima" value={actualReceived == null ? '—' : fmtRupiah(actualReceived)} />
        {Number(previousUnpaid) > 0 && (
          <InfoRow label="Sisa kemarin" value={<span className="text-amber-600">{fmtAmount(previousUnpaid)}</span>} />
        )}
        {Boolean(requiredStore) && <InfoRow label="Wajib disetor" value={fmtAmount(requiredStore)} />}
        <InfoRow label="Disetor" value={fmtAmount(stored)} />
        {Number(unpaid) > 0 && (
          <InfoRow label="Sisa" value={<span className="font-bold text-amber-600">{fmtAmount(unpaid)}</span>} />
        )}
      </div>
      {hasSmallSetoranPhotos ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs italic text-slate-400">
            {isNoSetoran
              ? 'Tidak ada setoran hari ini — cukup foto sisa setoran dan foto kartu ATM.'
              : 'Wajib disetor di bawah Rp 50.000 — tidak disetor, cukup foto sisa setoran dan foto kartu ATM.'}
          </p>
          <PhotoGrid label="Foto Sisa Setoran" photos={e.cashierPhoto} columns={2} />
          <PhotoGrid label="Foto Kartu ATM" photos={e.atmCardPhoto} columns={2} />
        </div>
      ) : isNoSetoran ? (
        <p className="mt-2 text-xs italic text-slate-400">
          Foto bukti tidak diperlukan karena tidak ada setoran hari ini.
        </p>
      ) : (
        <div className="mt-2 space-y-2">
          <PhotoGrid label="Foto Resi" photos={e.resiPhoto} columns={2} emptyHint="Belum ada foto resi." />
          <PhotoGrid label="Selfie + Kartu ATM" photos={e.atmCardSelfiePhoto} columns={2} />
        </div>
      )}
      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

// Cek Bin stores no figures of its own: the task is marked done when the employee opens
// it, and the bins + what is wrong in them live in Business Central. Reviewers see the
// same "Hasil scan BC" panel the staff see, read live for this store + day, then who
// opened it (and any old notes).
function CekBinDetail({ task }: { task: FlatTask }) {
  const storeId = Number(task.storeId);
  const day = jakartaDateKey(task.date);
  return (
    <div>
      {Number.isInteger(storeId) && storeId > 0 && day && (
        <BinCheckResults storeId={storeId} date={day} audience="review" />
      )}
      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

function VmChecklistDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  const items = [
    { label: 'Shoe lace / filler / price tag / hangtag / label K3L', done: !!e.shoeLaceShoeFillerPriceTagHangtagLabelK3L },
    { label: 'Last pair & pigskin hangtag', done: !!e.lastPairAndPigskinHangtag },
    { label: 'POP promo update', done: !!e.popPromoUpdate },
    { label: 'Display table / wall shelving / showcase / hangbar / stacking / pedestal', done: !!e.displayTableWallShelvingShowcaseHangbarStackingPedestal },
    { label: 'Floor display cleanliness', done: !!e.floorDisplayCleanliness },
    { label: 'VM tools storage', done: !!e.vmToolsStorage },
  ];
  return (
    <div className="divide-y divide-slate-100">
      {items.map(i => <CheckRow key={i.label} label={i.label} done={i.done} />)}
      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

function MarketingCheckDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  const items = [
    { label: 'Nama promo',             base: 'promoName',          done: !!e.promoName },
    { label: 'Periode promo',          base: 'promoPeriod',        done: !!e.promoPeriod },
    { label: 'Mekanisme promo',        base: 'promoMechanism',     done: !!e.promoMechanism },
    { label: 'Random item sepatu',     base: 'randomShoeItems',    done: !!e.randomShoeItems },
    { label: 'Random item non-sepatu', base: 'randomNonShoeItems', done: !!e.randomNonShoeItems },
    { label: 'Sell tag',               base: 'sellTag',            done: !!e.sellTag },
  ];
  // The employee answered "tidak ada marketing / promo baru" — no checklist to show.
  if (e.hasMarketingCheck === false) {
    return (
      <div>
        <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <CircleSlash className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-700">Tidak ada marketing / promo baru</p>
            <p className="mt-0.5 text-[10px] text-slate-500">Disubmit tanpa checklist promo, random checking dan sell tag.</p>
          </div>
        </div>
        <ActorFooter task={task} />
        <NotesBlock notes={task.notes} />
      </div>
    );
  }
  return (
    <div className="divide-y divide-slate-100">
      {items.map(i => (
        <CheckRow
          key={i.base}
          label={i.label}
          done={i.done}
          by={actorName(e, i.base)}
          at={actorAt(e, i.base)}
        />
      ))}
      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

function CekUangModalDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  const denominations = Array.isArray(e.denominations)
    ? (e.denominations as Record<string, unknown>[])
    : [];

  const totalAmount = Number(e.totalAmount ?? 0);
  const maxAmount = Number(e.maxAmount ?? 500000);
  const remainingAmount = Number(
    e.remainingAmount ?? Math.max(0, maxAmount - totalAmount),
  );
  const filledCount = denominations.filter((row) => Number(row.quantity ?? 0) > 0).length;
  const emptyCount = denominations.length - filledCount;
  const done = task.status === 'completed' || task.status === 'verified';
  // "Belum penuh" — total below the daily max (employees no longer have to
  // reach it). "Pecahan belum terisi" — some denomination left at 0. Either
  // way the task still completes; these are just marks for Ops.
  const isPartial = e.isPartial === true
    || (e.isPartial == null && remainingAmount > 0 && totalAmount > 0);
  const hasEmptyDenoms = done && emptyCount > 0 && totalAmount > 0;

  return (
    <div>
      {(isPartial || hasEmptyDenoms) && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-amber-800">
              {isPartial ? 'Uang modal belum penuh' : 'Pecahan belum lengkap'}
            </p>
            {isPartial && (
              <p className="mt-0.5 text-[10px] text-amber-700">
                Kurang {fmtRupiah(remainingAmount)} dari batas harian {fmtRupiah(maxAmount)}.
              </p>
            )}
            {hasEmptyDenoms && (
              <p className="mt-0.5 text-[10px] text-amber-700">
                {emptyCount} pecahan belum terisi.
              </p>
            )}
            <p className="mt-0.5 text-[10px] text-amber-700">Task tetap selesai.</p>
          </div>
        </div>
      )}

      <div className="space-y-1 divide-y divide-slate-100">
        {/* Same words as Finance Uang Modal Review. */}
        <InfoRow label="Terhitung" value={<span className="font-bold text-slate-800">{fmtRupiah(totalAmount)}</span>} />
        <InfoRow label="Batas harian" value={fmtRupiah(maxAmount)} />
        <InfoRow
          label="Kurang dari batas"
          value={
            <span className={remainingAmount >= 0 ? 'text-emerald-600' : 'text-red-600'}>
              {fmtRupiah(remainingAmount)}
            </span>
          }
        />
      </div>

      <p className={cn(
        'mb-1 mt-3 text-[10px] font-bold uppercase tracking-widest',
        hasEmptyDenoms ? 'text-amber-600' : 'text-slate-400',
      )}>
        Pecahan terisi {filledCount}/{denominations.length}
        {hasEmptyDenoms && ` · ${emptyCount} belum terisi`}
      </p>

      {denominations.length === 0 ? (
        <p className="py-2 text-xs text-amber-600">Belum ada data pecahan uang modal.</p>
      ) : (
        <div className="divide-y divide-slate-100 rounded-lg bg-slate-50 px-3 py-1">
          {denominations.map((row, index) => {
            const denominationValue = Number(row.denominationValue ?? 0);
            const quantity = Number(row.quantity ?? 0);
            const amount = Number(row.amount ?? denominationValue * quantity);
            const empty = done && quantity <= 0;

            return (
              <div key={String(row.id ?? denominationValue ?? index)} className="flex items-center justify-between gap-3 py-2">
                <div>
                  <p className="text-xs font-bold text-slate-700">{fmtRupiah(denominationValue)}</p>
                  <p className="text-[10px] text-slate-400">Qty: {quantity.toLocaleString('id-ID')}</p>
                </div>
                {empty ? (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                    Kosong
                  </span>
                ) : (
                  <span className="text-xs font-bold text-slate-700">{fmtRupiah(amount)}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

function BriefingDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  const done = task.status === 'completed' || Boolean(e.done);
  return (
    <div className="space-y-1 divide-y divide-slate-100">
      <InfoRow
        label="Briefing selesai"
        value={done
          ? <span className="flex items-center gap-1 text-emerald-600"><CheckCircle2 className="h-3 w-3" />Ya</span>
          : <span className="text-amber-500">Belum</span>}
      />
      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

const fmtNum = (n: number) => n.toLocaleString('id-ID');

/** The EDC summary of a Store Closing as the store typed it: bank × QRIS / Debit / Credit. */
export function edcSummaryOf(extra: Record<string, unknown>): EdcSummary {
  return summariseEdc(
    Array.isArray(extra.edcEntries) ? (extra.edcEntries as EdcEntryLike[]) : [],
    extra.opMeVoucherAmount as number | string | null | undefined,
  );
}

/** Sales Cash + every bank's EDC + OP/ME/VOUCHER of a Store Closing, as one number. */
export function closingTotalOf(extra: Record<string, unknown>): ClosingSalesTotal {
  return closingSalesTotal(edcSummaryOf(extra), extra.salesCashAmount as number | string | null | undefined);
}

/** The day's sales on one line: Total Sales, with what it is made of underneath. */
function ClosingTotalCard({ total }: { total: ClosingSalesTotal }) {
  const parts: { label: string; value: number | null }[] = [
    { label: 'Sales Cash', value: total.salesCash },
    { label: 'EDC (semua bank)', value: total.banksTotal },
    { label: OP_ME_VOUCHER_LABEL, value: total.opMeVoucher },
  ];
  return (
    <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs font-bold text-emerald-800">Total Sales</p>
        <p className="text-base font-bold tabular-nums text-emerald-800">{fmtRupiah(total.total)}</p>
      </div>
      <dl className="mt-1.5 space-y-0.5 border-t border-emerald-200/70 pt-1.5">
        {parts.map((p) => (
          <div key={p.label} className="flex items-center justify-between gap-3 text-[11px]">
            <dt className="text-emerald-700">{p.label}</dt>
            <dd className={cn('tabular-nums', p.value === null ? 'italic text-amber-600' : 'font-semibold text-emerald-900')}>
              {p.value === null ? 'Belum diisi' : fmtRupiah(p.value)}
            </dd>
          </div>
        ))}
      </dl>
      {total.missing.length > 0 && (
        <p className="mt-1.5 text-[10px] text-amber-700">
          Belum termasuk: {total.missing.join(', ')}.
        </p>
      )}
    </div>
  );
}

function EdcSummaryTable({ summary }: { summary: EdcSummary }) {
  const th = 'px-2 py-1.5 text-right text-[10px] font-bold uppercase tracking-wide text-slate-400';
  const td = 'whitespace-nowrap px-2 py-1.5 text-right tabular-nums';

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-100">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-slate-50">
            <th className={cn(th, 'pl-2.5 text-left')}>Bank (Rp)</th>
            {EDC_METHODS.map((m) => <th key={m} className={th}>{EDC_METHOD_LABELS[m]}</th>)}
            <th className={cn(th, 'pr-2.5')}>Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {summary.banks.map((b) => (
            <tr key={b.code}>
              <td className="whitespace-nowrap py-1.5 pl-2.5 pr-2 font-semibold text-slate-700">{b.label}</td>
              {isSingleAmountBank(b) ? (
                <td colSpan={EDC_METHODS.length} className={cn(td, b.filled ? 'text-slate-300' : 'font-semibold text-amber-600')}>
                  {b.filled ? 'satu nominal' : 'Belum diisi'}
                </td>
              ) : b.filled ? (
                EDC_METHODS.map((m) => (
                  <td key={m} className={cn(td, b.cells[m] === undefined ? 'text-slate-300' : 'text-slate-600')}>
                    {b.cells[m] === undefined ? '—' : fmtNum(b.cells[m])}
                  </td>
                ))
              ) : (
                <td colSpan={EDC_METHODS.length} className="px-2 py-1.5 text-right font-semibold text-amber-600">
                  Belum diisi
                </td>
              )}
              <td className={cn(td, 'pr-2.5 font-bold', b.filled ? 'text-slate-800' : 'text-slate-300')}>
                {b.filled ? fmtNum(b.total) : '—'}
              </td>
            </tr>
          ))}
          <tr className="bg-slate-50/70">
            <td colSpan={EDC_METHODS.length + 1} className="py-1.5 pl-2.5 pr-2 font-semibold text-slate-700">
              {OP_ME_VOUCHER_LABEL}
            </td>
            <td className={cn(td, 'pr-2.5 font-bold', summary.opMeVoucher === null ? 'text-amber-600' : 'text-slate-800')}>
              {summary.opMeVoucher === null ? 'Belum diisi' : fmtNum(summary.opMeVoucher)}
            </td>
          </tr>
          <tr className="bg-emerald-50/60">
            <td colSpan={EDC_METHODS.length + 1} className="py-1.5 pl-2.5 pr-2 font-bold text-emerald-800">
              Total EDC
            </td>
            <td className={cn(td, 'pr-2.5 font-bold text-emerald-800')}>{fmtNum(summary.total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// Store Closing — replaces edc_reconciliation + eod_z_report + open_statement.
// Order per OPS request: EOD Z-Report → EDC Summary → EDC Settlement → evidence
// photo → Open Statement. The EDC Summary is money per bank × payment method
// (+ OP/ME/VOUCHER, + the Indodana dashboard photo); a closing made before that
// format only has the old checklist tick.
function StoreClosingDetail({ task }: { task: FlatTask }) {
  const e = task.extra;

  const decision    = (e.openStatementDecision as string | null) ?? null;
  const isOnHold    = !!e.isOnHold;
  const heldAt      = (e.heldAt as string | null | undefined) ?? null;
  const holdReason  = (e.openStatementHoldReason as string | null | undefined) ?? null;
  const holdCategory = (e.openStatementHoldCategory as string | null | undefined) ?? null;
  const reopenedAt  = (e.reopenedAt as string | null | undefined) ?? null;

  const edc            = edcSummaryOf(e);
  const closingTotal   = closingTotalOf(e);
  const indodanaPhoto = typeof e.indodanaDashboardPhoto === 'string' ? e.indodanaDashboardPhoto : null;
  const specialOrderAmount = e.specialOrderAmount == null ? null : Number(e.specialOrderAmount);
  const specialOrderPhotos = parseSpecialOrderPhotos(e.specialOrderPhotos);
  const edcBy          = actorName(e, 'edcSummary');
  const edcAt          = actorAt(e, 'edcSummary');

  const edcSummaryNotes    = typeof e.edcSummaryNotes === 'string' ? e.edcSummaryNotes.trim() : '';
  const edcSettlementNotes = typeof e.edcSettlementNotes === 'string' ? e.edcSettlementNotes.trim() : '';

  const openStatement =
    decision === 'post_statement'
      ? { label: 'Posted', cls: 'text-emerald-600', Icon: CheckCircle2 }
      : decision === 'on_hold'
        ? { label: 'On Hold', cls: 'text-amber-600', Icon: PauseCircle }
        : { label: 'Belum dipilih', cls: 'text-amber-500', Icon: Circle };
  const OpenIcon = openStatement.Icon;

  return (
    <div>
      {isOnHold && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
          <PauseCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-amber-800">Statement On Hold</p>
            <p className="mt-0.5 text-[10px] text-amber-700">
              Issue terkait sedang ditangani; task dibuka kembali setelah resolved.
              {heldAt ? ` · Ditahan ${fmtTime(heldAt)}` : ''}
            </p>
          </div>
        </div>
      )}

      {/* 1 · EOD Z-Report */}
      <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">EOD Z-Report</p>
      <div className="divide-y divide-slate-100">
        <CheckRow
          label="EOD Z-Report selesai"
          done={!!e.eodZReportDone}
          by={actorName(e, 'eodZReport')}
          at={actorAt(e, 'eodZReport')}
        />
      </div>

      {/* 2 · EDC Summary (shown before Settlement). Without figures or the old tick the
          closing was made without the money part (IT switch `store_closing_update` off). */}
      {(edc.hasData || !!e.edcSummaryDone || !!e.storeClosingUpdate) && (
        <p className="mb-1 mt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">EDC Summary</p>
      )}
      {!edc.hasData && !e.edcSummaryDone && !e.storeClosingUpdate ? null : edc.hasData ? (
        <>
          <EdcSummaryTable summary={edc} />
          {edcBy && (
            <p className="mt-1 text-right text-[10px] text-slate-400">
              Diisi {edcBy}{edcAt ? ` · ${fmtTime(edcAt)}` : ''}
            </p>
          )}
          <PhotoGrid
            label={INDODANA_PHOTO_LABEL}
            photos={indodanaPhoto}
            columns={2}
          />
        </>
      ) : (
        <div className="divide-y divide-slate-100">
          <CheckRow
            label={e.edcSummaryDone ? 'EDC Summary selesai (format lama: checklist)' : 'Rekap EDC belum diisi'}
            done={!!e.edcSummaryDone}
            by={edcBy}
            at={edcAt}
          />
        </div>
      )}
      {edcSummaryNotes && (
        <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{edcSummaryNotes}</p>
      )}

      {/* Sales Cash — settled by the next morning's Setoran ("Jumlah Sales Cash"). */}
      {(e.salesCashAmount != null || !!e.storeClosingUpdate) && (
        <div className="mt-2 divide-y divide-slate-100">
          <InfoRow
            label="Sales Cash"
            value={
              e.salesCashAmount == null
                ? <span className="text-amber-600">Belum diisi</span>
                : fmtRupiah(Number(e.salesCashAmount))
            }
          />
        </div>
      )}

      {/* Sales Cash + EDC + OP/ME/VOUCHER, added into one */}
      {closingTotal.hasData && <ClosingTotalCard total={closingTotal} />}

      {/* Special Order — optional; its receipts are a must once there is one. Not in Total Sales. */}
      <p className="mb-1 mt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Special Order</p>
      <div className="divide-y divide-slate-100">
        <InfoRow
          label="Total Special Order"
          value={
            specialOrderAmount == null
              ? <span className="text-slate-400">Tidak diisi</span>
              : fmtRupiah(specialOrderAmount)
          }
        />
      </div>
      {specialOrderPhotos.length > 0 && (
        <PhotoGrid label={SPECIAL_ORDER_PHOTO_LABEL} photos={specialOrderPhotos} columns={2} />
      )}

      {/* 3 · EDC Settlement */}
      <p className="mb-1 mt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">EDC Settlement</p>
      <div className="divide-y divide-slate-100">
        <CheckRow
          label="EDC Settlement selesai"
          done={!!e.edcSettlementDone}
          by={actorName(e, 'edcSettlement')}
          at={actorAt(e, 'edcSettlement')}
        />
      </div>
      {edcSettlementNotes && (
        <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{edcSettlementNotes}</p>
      )}

      {/* 4 · Evidence photos */}
      <div className="mt-3 space-y-2">
        <PhotoGrid
          label="Foto Z-Report & EDC Settlement"
          photos={e.eodEdcSettlementPhoto}
          columns={2}
          emptyHint="Belum ada foto Z-Report & EDC Settlement."
        />
        <PhotoGrid
          label="Foto Storefront Dikunci"
          photos={e.storefrontLockedPhoto}
          columns={2}
          emptyHint="Belum ada foto storefront terkunci."
        />
      </div>

      {/* 5 · Open Statement */}
      <div className="mt-3 space-y-1 divide-y divide-slate-100">
        <InfoRow
          label="Open Statement"
          value={<span className={cn('flex items-center gap-1 font-bold', openStatement.cls)}><OpenIcon className="h-3 w-3" />{openStatement.label}</span>}
        />
        {reopenedAt && (
          <InfoRow label="Hold selesai" value={<span className="text-indigo-600">{fmtTime(reopenedAt)}</span>} />
        )}
      </div>
      {isOnHold && holdCategory && (
        <InfoRow label="Kategori hold" value={<span className="font-bold text-slate-800">{holdCategory}</span>} />
      )}
      {isOnHold && holdReason && (
        <div className="py-1.5">
          <p className="text-xs font-semibold text-slate-400">Alasan hold</p>
          <p className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">{holdReason}</p>
        </div>
      )}

      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

export function GroomingEmployeeDetail({ task }: { task: FlatTask }) {
  const e = task.extra;
  const fields: { label: string; active: boolean; checked: boolean | null }[] = [
    { label: 'Seragam',  active: e.uniformActive !== false, checked: (e.uniformChecked ?? null) as boolean | null },
    { label: 'Rambut',   active: e.hairActive    !== false, checked: (e.hairChecked    ?? null) as boolean | null },
    { label: 'Aroma',    active: e.smellActive   !== false, checked: (e.smellChecked   ?? null) as boolean | null },
    { label: 'Make-up',  active: e.makeUpActive  !== false, checked: (e.makeUpChecked  ?? null) as boolean | null },
    { label: 'Sepatu',   active: e.shoeActive    !== false, checked: (e.shoeChecked    ?? null) as boolean | null },
    { label: 'Name tag', active: e.nameTagActive !== false, checked: (e.nameTagChecked ?? null) as boolean | null },
  ];
  const activeFields = fields.filter(f => f.active);
  const doneCount = activeFields.filter(f => f.checked === true).length;

  return (
    <div>
      <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
        {doneCount}/{activeFields.length} item aktif selesai
      </p>
      <div className="divide-y divide-slate-100">
        {fields.map(f => (
          <div key={f.label} className={cn('flex items-center justify-between py-1.5', !f.active && 'opacity-40')}>
            <div className="flex items-center gap-2">
              {!f.active
                ? <Circle className="h-3.5 w-3.5 text-slate-300" />
                : f.checked
                  ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  : <Circle className="h-3.5 w-3.5 text-amber-400" />}
              <span className="text-xs font-medium text-slate-700">{f.label}</span>
            </div>
            {!f.active && <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">N/A</span>}
          </div>
        ))}
      </div>
      <PhotoGrid label="Selfie" photos={e.selfiePhotos} columns={3} />
      <ActorFooter task={task} />
      <NotesBlock notes={task.notes} />
    </div>
  );
}

// ─── Switch ──────────────────────────────────────────────────────────────────

export function TaskDetailBody({ task }: { task: FlatTask }) {
  if (task.isPlaceholder) {
    return (
      <p className="py-2 text-xs text-slate-400">
        Task ini terjadwal, tetapi belum dibuka oleh karyawan di shift ini — belum ada data.
      </p>
    );
  }

  switch (task.type) {
    case 'store_opening':   return <StoreOpeningDetail task={task} />;
    case 'store_front':     return <StoreFrontDetail task={task} />;
    case 'setoran':         return <SetoranDetail task={task} />;
    case 'cek_bin':         return <CekBinDetail task={task} />;
    case 'vm_checklist':    return <VmChecklistDetail task={task} />;
    case 'marketing_check': return <MarketingCheckDetail task={task} />;
    case 'cek_uang_modal':   return <CekUangModalDetail task={task} />;
    case 'briefing':        return <BriefingDetail task={task} />;
    case 'store_closing':   return <StoreClosingDetail task={task} />;
    case 'grooming':        return <GroomingEmployeeDetail task={task} />;
    default:
      return task.notes
        ? <p className="py-2 text-xs text-slate-500">{task.notes}</p>
        : <p className="py-2 text-xs text-slate-400">Tidak ada detail tambahan.</p>;
  }
}

// ─── Full right-panel detail view ────────────────────────────────────────────

export function TaskDetailView({
  task,
  onBack,
}: {
  task: FlatTask;
  onBack: () => void;
}) {
  const label = TASK_LABELS[task.type] ?? task.type.replaceAll('_', ' ');
  const TaskIcon = TASK_ICONS[task.type] ?? ClipboardList;
  const status = task.status ?? 'not_started';

  const iconBg = taskStatusTile(status);

  return (
    <article className="flex max-h-[calc(100vh-9rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Header */}
      <div className="shrink-0 border-b border-slate-100 p-4 sm:p-5">
        <button
          type="button"
          onClick={onBack}
          className="mb-3 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Kembali ke daftar task
        </button>

        <div className="flex items-start gap-3">
          <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', iconBg)}>
            <TaskIcon className="h-5 w-5" strokeWidth={2} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-lg font-bold text-slate-900">{label}</h2>
            </div>
            <DoerLine task={task} className="mt-0.5 text-[11px]" />
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-bold', statusBadgeClass(status))}>
              {statusLabel(status)}
            </span>
            {task.completedAt && <span className="text-[10px] text-slate-400">{fmtTime(task.completedAt)}</span>}
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        <TaskDetailBody task={task} />
      </div>
    </article>
  );
}
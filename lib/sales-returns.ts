// lib/sales-returns.ts
//
// Sales Return — shapes + rules shared by the staff app, the Ops / Finance
// lists and their APIs (client-safe, no DB imports). DB side:
// lib/db/utils/sales-returns.ts.

import { isIsoDay, shiftDate, todayJakarta } from '@/lib/finance/dates';

// ─── Upload limits ───────────────────────────────────────────────────────────

export const SALES_RETURN_MAX_PHOTOS = 2;
/** Per photo — a camera shot is already under 1 MB (useCameraCapture), this is only the server's guard. */
export const SALES_RETURN_MAX_PHOTO_BYTES = 5 * 1024 * 1024;
/** One request carries every photo; proxy.ts buffers at most 10 MB of a body. */
export const SALES_RETURN_MAX_TOTAL_BYTES = 9 * 1024 * 1024;
/** What the staff app lists under the form. */
export const EMPLOYEE_SALES_RETURNS_LIMIT = 50;

/** Explicit multipart fields keep the old/new roles stable, regardless of upload order. */
export function validateSalesReturnPhotos(form: FormData):
  | { ok: true; files: [File, File] }
  | { ok: false; error: string; status: 400 | 413 } {
  const files: File[] = [];
  for (const [field, label] of [['oldReceiptPhoto', 'Foto struk lama'], ['newReceiptPhoto', 'Foto struk baru']]) {
    const entries = form.getAll(field);
    if (entries.length !== 1 || typeof entries[0] === 'string' || entries[0].size === 0) {
      return { ok: false, error: `${label} wajib diunggah tepat 1 foto.`, status: 400 };
    }
    files.push(entries[0]);
  }
  if (files.some((f) => f.size > SALES_RETURN_MAX_PHOTO_BYTES)) {
    return { ok: false, error: `Ukuran satu foto maksimal ${SALES_RETURN_MAX_PHOTO_BYTES / 1024 / 1024} MB.`, status: 413 };
  }
  if (files.reduce((sum, f) => sum + f.size, 0) > SALES_RETURN_MAX_TOTAL_BYTES) {
    return { ok: false, error: 'Total ukuran foto terlalu besar. Ambil ulang dengan ukuran lebih kecil.', status: 413 };
  }
  return { ok: true, files: files as [File, File] };
}

// ─── Receipt number ──────────────────────────────────────────────────────────

export const RECEIPT_NUMBER_MIN = 3;
export const RECEIPT_NUMBER_MAX = 40;

/** What is stored and searched on: no spaces, upper-case ("000000p001000091825 " → "000000P001000091825"). */
export function normalizeReceiptNumber(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/** The POS slip number as typed → the value to store, or an Indonesian message for the employee. */
export function validateReceiptNumber(raw: string, label = 'Nomor struk'): { ok: true; value: string } | { ok: false; error: string } {
  const value = normalizeReceiptNumber(raw);
  if (!value) return { ok: false, error: `${label} wajib diisi.` };
  if (value.length < RECEIPT_NUMBER_MIN) {
    return { ok: false, error: `${label} minimal ${RECEIPT_NUMBER_MIN} karakter.` };
  }
  if (value.length > RECEIPT_NUMBER_MAX) {
    return { ok: false, error: `${label} maksimal ${RECEIPT_NUMBER_MAX} karakter.` };
  }
  if (!/^[A-Z0-9][A-Z0-9._/#-]*$/.test(value)) {
    return { ok: false, error: `${label} hanya boleh huruf, angka, dan tanda - . / _ #` };
  }
  return { ok: true, value };
}

/** Empty old receipt numbers are valid; supplied numbers follow the same POS rules. */
export function validateSalesReturnReceipts(oldRaw: string, newRaw: string):
  | { ok: true; oldReceiptNumber: string | null; newReceiptNumber: string }
  | { ok: false; error: string } {
  const next = validateReceiptNumber(newRaw, 'Nomor struk baru');
  if (!next.ok) return next;
  const old = normalizeReceiptNumber(oldRaw) ? validateReceiptNumber(oldRaw, 'Nomor struk lama') : null;
  if (old && !old.ok) return old;
  return { ok: true, oldReceiptNumber: old?.value ?? null, newReceiptNumber: next.value };
}

// ─── Transaction date ────────────────────────────────────────────────────────

/** How far back a return may be dated — a store files late, but not a year late. */
export const TRANSACTION_DATE_MAX_DAYS_BACK = 90;

/**
 * The day the return was done at the till, as the employee picked it (YYYY-MM-DD,
 * Jakarta). Required; not in the future, at most TRANSACTION_DATE_MAX_DAYS_BACK
 * days back. `today` is injectable for tests.
 */
export function validateTransactionDate(raw: string, today = todayJakarta()):
  | { ok: true; value: string }
  | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: false, error: 'Tanggal transaksi retur wajib diisi.' };
  if (!isIsoDay(value)) return { ok: false, error: 'Tanggal transaksi tidak valid.' };
  if (value > today) return { ok: false, error: 'Tanggal transaksi tidak boleh setelah hari ini.' };
  if (value < shiftDate(today, -TRANSACTION_DATE_MAX_DAYS_BACK)) {
    return { ok: false, error: `Tanggal transaksi maksimal ${TRANSACTION_DATE_MAX_DAYS_BACK} hari yang lalu.` };
  }
  return { ok: true, value };
}

/** "09 Okt 2026" for a YYYY-MM-DD day; "Belum tercatat" for rows filed before the field existed. */
export function fmtTransactionDate(day: string | null): string {
  if (!day) return 'Belum tercatat';
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('id-ID', {
    timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric',
  });
}

export interface SalesReturnReceipts {
  /** Kept for legacy records, whose receipt type was never recorded. */
  receiptNumber: string;
  oldReceiptNumber: string | null;
  newReceiptNumber: string | null;
  oldReceiptImageUrl: string | null;
  newReceiptImageUrl: string | null;
  imageUrls: string[];
}

/** Never infer old/new labels from the order of legacy photos. */
export function salesReturnPhotos(row: SalesReturnReceipts): { url: string; label: string }[] {
  if (row.oldReceiptImageUrl || row.newReceiptImageUrl) {
    return [
      ...(row.oldReceiptImageUrl ? [{ url: row.oldReceiptImageUrl, label: 'Foto struk lama' }] : []),
      ...(row.newReceiptImageUrl ? [{ url: row.newReceiptImageUrl, label: 'Foto struk baru' }] : []),
    ];
  }
  return row.imageUrls.map((url, i) => ({ url, label: `Foto arsip ${i + 1} (jenis belum tercatat)` }));
}

/** image_urls is a JSON array in a text column; tolerate a bare URL or junk. */
export function parseImageUrls(raw: string | null | undefined): string[] {
  const text = raw?.trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }
  return [text];
}

// ─── Finance verification ────────────────────────────────────────────────────
//
// A return is not done until Finance checked it. Every return starts (and every
// fix by the store comes back) as `pending`; Finance then picks one of three:
//   verify    → verified   (Terverifikasi — done)
//   needs_fix → needs_fix  (Perlu Perbaikan — the SAME return goes back to the
//                           store, which fixes numbers / date / photos and sends
//                           it again → pending)
//   reject    → rejected   (Ditolak — the store can't fix it)
// Finance may change its own decision later (a mistake), never to the state it
// already has. A note is required for needs_fix / reject (the store must know why).

export const SALES_RETURN_STATUSES = ['pending', 'needs_fix', 'verified', 'rejected'] as const;
export type SalesReturnStatus = (typeof SALES_RETURN_STATUSES)[number];

export function isSalesReturnStatus(v: unknown): v is SalesReturnStatus {
  return typeof v === 'string' && (SALES_RETURN_STATUSES as readonly string[]).includes(v);
}

/** One name per state, Finance + Ops + staff app. */
export const SALES_RETURN_STATUS_LABEL: Record<SalesReturnStatus, string> = {
  pending: 'Menunggu Verifikasi',
  needs_fix: 'Perlu Perbaikan',
  verified: 'Terverifikasi',
  rejected: 'Ditolak',
};

/** Tone keys of lib/status-theme.ts TONES. */
export const SALES_RETURN_STATUS_TONE = {
  pending: 'warning',
  needs_fix: 'sick',
  verified: 'success',
  rejected: 'danger',
} as const satisfies Record<SalesReturnStatus, string>;

export const SALES_RETURN_ACTIONS = ['verify', 'needs_fix', 'reject'] as const;
export type SalesReturnAction = (typeof SALES_RETURN_ACTIONS)[number];

export function isSalesReturnAction(v: unknown): v is SalesReturnAction {
  return typeof v === 'string' && (SALES_RETURN_ACTIONS as readonly string[]).includes(v);
}

export const SALES_RETURN_ACTION_TARGET: Record<SalesReturnAction, SalesReturnStatus> = {
  verify: 'verified',
  needs_fix: 'needs_fix',
  reject: 'rejected',
};

export const SALES_RETURN_ACTION_LABEL: Record<SalesReturnAction, string> = {
  verify: 'Verifikasi',
  needs_fix: 'Perlu Perbaikan',
  reject: 'Tolak',
};

/** What the history shows for each recorded step (the four actions incl. the store's fix). */
export const SALES_RETURN_HISTORY_LABEL: Record<SalesReturnAction | 'resubmit', string> = {
  verify: 'Diverifikasi Finance',
  needs_fix: 'Perlu Perbaikan',
  reject: 'Ditolak Finance',
  resubmit: 'Diperbaiki toko & dikirim ulang',
};

export const SALES_RETURN_COMMENT_MIN = 5;
export const SALES_RETURN_COMMENT_MAX = 500;

export function commentRequired(action: SalesReturnAction): boolean {
  return action !== 'verify';
}

/**
 * Why Finance can't take `action` on a return in `current` state with this note,
 * or null when it may. The note is trimmed by the caller.
 */
export function reviewProblem(current: SalesReturnStatus, action: SalesReturnAction, comment: string): string | null {
  if (SALES_RETURN_ACTION_TARGET[action] === current) {
    return `Retur ini sudah berstatus ${SALES_RETURN_STATUS_LABEL[current]}.`;
  }
  if (comment.length > SALES_RETURN_COMMENT_MAX) return `Catatan maksimal ${SALES_RETURN_COMMENT_MAX} karakter.`;
  if (commentRequired(action) && comment.length < SALES_RETURN_COMMENT_MIN) {
    return action === 'needs_fix'
      ? `Tulis apa yang harus diperbaiki toko (minimal ${SALES_RETURN_COMMENT_MIN} karakter).`
      : `Tulis alasan penolakan (minimal ${SALES_RETURN_COMMENT_MIN} karakter).`;
  }
  return null;
}

/** The store may only change a return Finance sent back. */
export function storeCanFix(status: SalesReturnStatus): boolean {
  return status === 'needs_fix';
}

/**
 * The transaction date of a fix: the usual rule, except an UNCHANGED date stays
 * valid even if it is now more than TRANSACTION_DATE_MAX_DAYS_BACK days old.
 */
export function validateFixTransactionDate(raw: string, original: string | null, today = todayJakarta()):
  | { ok: true; value: string }
  | { ok: false; error: string } {
  const value = raw.trim();
  if (original && value === original) return { ok: true, value };
  return validateTransactionDate(value, today);
}

/**
 * Photos of a fix: each role at most one, and required only where the return
 * has no photo of that role yet (legacy rows: both). Same size limits as filing.
 */
export function validateSalesReturnFixPhotos(form: FormData, has: { old: boolean; new: boolean }):
  | { ok: true; files: { old: File | null; new: File | null } }
  | { ok: false; error: string; status: 400 | 413 } {
  const out: { old: File | null; new: File | null } = { old: null, new: null };
  for (const [field, key, label] of [
    ['oldReceiptPhoto', 'old', 'Foto struk lama'],
    ['newReceiptPhoto', 'new', 'Foto struk baru'],
  ] as const) {
    const entries = form.getAll(field);
    if (entries.length > 1) return { ok: false, error: `${label} maksimal 1 foto.`, status: 400 };
    const entry = entries[0];
    if (entry !== undefined && (typeof entry === 'string' || entry.size === 0)) {
      return { ok: false, error: `${label} tidak terbaca. Ambil ulang fotonya.`, status: 400 };
    }
    if (!entry && !has[key]) return { ok: false, error: `${label} wajib diunggah.`, status: 400 };
    out[key] = entry ?? null;
  }
  const files = [out.old, out.new].filter((f): f is File => f !== null);
  if (files.some((f) => f.size > SALES_RETURN_MAX_PHOTO_BYTES)) {
    return { ok: false, error: `Ukuran satu foto maksimal ${SALES_RETURN_MAX_PHOTO_BYTES / 1024 / 1024} MB.`, status: 413 };
  }
  if (files.reduce((sum, f) => sum + f.size, 0) > SALES_RETURN_MAX_TOTAL_BYTES) {
    return { ok: false, error: 'Total ukuran foto terlalu besar. Ambil ulang dengan ukuran lebih kecil.', status: 413 };
  }
  return { ok: true, files: out };
}

/** Finance's current decision, as every list carries it. */
export interface SalesReturnReviewState {
  financeStatus: SalesReturnStatus;
  /** Finance's note on its current decision; null while pending. */
  financeComment: string | null;
  financeReviewedBy: string | null;
  /** ISO instant of Finance's current decision. */
  financeReviewedAt: string | null;
  /** Times the store fixed it after Perlu Perbaikan. */
  fixCount: number;
  resubmittedAt: string | null;
}

export interface SalesReturnHistoryEntry {
  id: number;
  action: SalesReturnAction | 'resubmit';
  comment: string | null;
  by: string;
  role: string;
  /** ISO instant. */
  at: string;
  /** resubmit only: what the fix replaced (old photos are kept in storage). */
  before: {
    oldReceiptNumber: string | null;
    newReceiptNumber: string | null;
    transactionDate: string | null;
    replacedPhotos: { kind: 'old' | 'new'; url: string }[];
  } | null;
}

// ─── Staff app ───────────────────────────────────────────────────────────────

export interface EmployeeSalesReturn extends SalesReturnReceipts, SalesReturnReviewState {
  id: number;
  /** YYYY-MM-DD the return was done (typed); null on rows filed before it was asked. */
  transactionDate: string | null;
  uploadedByName: string;
  /** Filed by the signed-in employee. */
  mine: boolean;
  /** Finance sent it back and this employee's store may fix it. */
  canFix: boolean;
  /** ISO instant of the upload. */
  createdAt: string;
}

// ─── Ops / Finance list ──────────────────────────────────────────────────────

export interface SalesReturnRow extends SalesReturnReceipts, SalesReturnReviewState {
  id: number;
  storeId: number;
  storeNo: string;
  storeName: string;
  areaName: string;
  uploadedBy: string;
  /** YYYY-MM-DD the return was done (typed by the employee); null on older rows. */
  transactionDate: string | null;
  /** ISO instant of the upload. */
  createdAt: string;
}

export interface SalesReturnStoreOption {
  id: number;
  areaId: number;
  storeNo: string;
  name: string;
}

export interface SalesReturnAreaOption {
  id: number;
  name: string;
}

/** Numbers for the chosen filters (search, store, area, period). */
export interface SalesReturnSummary {
  count: number;
  stores: number;
  employees: number;
  /** Filed today (Jakarta) — within the same filters, so 0 when the period ends earlier. */
  today: number;
  /** The store with the most returns in the filters; null when there are none. */
  topStore: { storeNo: string; count: number } | null;
  /**
   * Per Finance state, within the other filters (search, store, area). Pending and
   * needs_fix are open work, so they count across EVERY period; verified / rejected
   * count returns filed in the period.
   */
  statusCounts: Record<SalesReturnStatus, number>;
}

export interface SalesReturnsPage {
  from: string;
  to: string;
  rows: SalesReturnRow[];
  summary: SalesReturnSummary;
  stores: SalesReturnStoreOption[];
  /** Only the areas an Ops HO / IT user may pick from; one entry for an Area Ops. */
  areas: SalesReturnAreaOption[];
  matching: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/** What both lists accept (query string → validated values). */
export interface SalesReturnQuery {
  from: string;
  to: string;
  storeId: number | null;
  areaId: number | null;
  /** Receipt number, uploader, store name or code. */
  q: string;
  /**
   * Finance state; null = all. `pending` / `needs_fix` ignore the period (open work
   * shows whenever it was filed) — `from`/`to` still bound verified / rejected / all.
   */
  status: SalesReturnStatus | null;
  page: number;
  sort: SalesReturnSortKey;
  dir: 'asc' | 'desc';
}

export const SALES_RETURN_SEARCH_MAX = 60;

export const SALES_RETURN_SORT_LABELS = {
  date: 'Tanggal dibuat',
  transaction: 'Tanggal transaksi',
  store: 'Nama toko',
  newReceipt: 'Nomor struk baru',
  oldReceipt: 'Nomor struk lama',
  uploader: 'Diunggah oleh',
} as const;
export type SalesReturnSortKey = keyof typeof SALES_RETURN_SORT_LABELS;

/** ?from&to[&storeId][&areaId][&q][&status][&page] — from/to default to this month so far. */
/** Open work (waiting on Finance or on the store) is listed whatever the period. */
export function statusIgnoresPeriod(status: SalesReturnStatus | null): boolean {
  return status === 'pending' || status === 'needs_fix';
}

export function parseSalesReturnQuery(
  params: URLSearchParams,
): ({ ok: true } & SalesReturnQuery) | { ok: false; error: string } {
  const today = todayJakarta();
  const from = params.get('from') ?? `${today.slice(0, 8)}01`;
  const to = params.get('to') ?? today;

  if (!isIsoDay(from) || !isIsoDay(to)) return { ok: false, error: 'Invalid date. Use YYYY-MM-DD.' };
  if (from > to) return { ok: false, error: '"from" must not be after "to".' };

  const id = (name: string): number | null | undefined => {
    const raw = params.get(name);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  const storeId = id('storeId');
  const areaId = id('areaId');
  if (storeId === undefined) return { ok: false, error: 'Invalid storeId.' };
  if (areaId === undefined) return { ok: false, error: 'Invalid areaId.' };

  const statusRaw = params.get('status');
  if (statusRaw && !isSalesReturnStatus(statusRaw)) return { ok: false, error: 'Invalid status.' };

  const sort = params.get('sort') ?? 'date';
  const dir = params.get('dir') ?? 'desc';
  if (!Object.hasOwn(SALES_RETURN_SORT_LABELS, sort)) return { ok: false, error: 'Invalid sort.' };
  if (dir !== 'asc' && dir !== 'desc') return { ok: false, error: 'Invalid sort direction.' };

  return {
    ok: true,
    from,
    to,
    storeId,
    areaId,
    q: (params.get('q') ?? '').trim().slice(0, SALES_RETURN_SEARCH_MAX),
    status: isSalesReturnStatus(statusRaw) ? statusRaw : null,
    page: Math.max(1, Math.floor(Number(params.get('page'))) || 1),
    sort: sort as SalesReturnSortKey,
    dir,
  };
}

/** First and last day of a YYYY-MM month — the from/to Ops' month picker sends. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const nextMonth = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  return { from: `${month}-01`, to: shiftDate(nextMonth, -1) };
}

// ─── Display ─────────────────────────────────────────────────────────────────

/** "09 Okt 2026, 14.30" in Jakarta time. */
export function fmtSalesReturnWhen(iso: string): string {
  return new Date(iso).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

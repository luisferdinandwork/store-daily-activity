// lib/store-closing-correction.ts
// ─────────────────────────────────────────────────────────────────────────────
// Koreksi Store Closing — rules + shapes shared by the Finance / IT page, its
// APIs and the Store Closing review (client-safe, no DB imports). DB side:
// lib/db/utils/store-closing-correction.ts.
//
// Finance or IT may change any money figure of a submitted Store Closing — every
// bank × method cell of the EDC summary, OP/ME/VOUCHER and Sales Cash — with a
// written reason and, optionally, proof files (Berita Acara, a bank statement…).
// The closing is overwritten in place (so the Report, Daily Report All Store and
// Ops task detail all read the corrected figures); each correction keeps a
// before / after snapshot, so the store's own numbers are never lost and every
// edit can be shown as a diff.
// ─────────────────────────────────────────────────────────────────────────────

import {
  EDC_BANKS,
  EDC_METHOD_LABELS,
  OP_ME_VOUCHER_LABEL,
  closingSalesTotal,
  edcCellKey,
  isSingleAmountBank,
  parseEdcAmount,
  parseEdcEntries,
  summariseEdc,
  type EdcMethod,
} from '@/lib/store-closing-edc';

// ─── Limits ──────────────────────────────────────────────────────────────────

export const CORRECTION_REASON_MIN = 10;
export const CORRECTION_REASON_MAX = 1000;
export const CORRECTION_MAX_ATTACHMENTS = 5;
/** Per file. A phone photo / scanned PDF is far below this. */
export const CORRECTION_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
/** The list covers at most this many days at a time. */
export const CORRECTION_LIST_MAX_DAYS = 93;

export type CorrectionRole = 'finance' | 'it';
export const CORRECTION_ROLE_LABEL: Record<CorrectionRole, string> = { finance: 'Finance', it: 'IT' };

// ─── Snapshot ────────────────────────────────────────────────────────────────

/** The figures a correction can change — what is stored as `before` / `after`. */
export interface ClosingSnapshot {
  /** Filled cells only (a blank cell has no entry). */
  entries: { bank: string; method: string; amount: number }[];
  /** OP/ME/VOUCHER; null = not filled in. */
  opMeVoucher: number | null;
  /** Sales Cash; null = not filled in. */
  salesCash: number | null;
}

export interface CorrectionAttachment {
  url: string;
  name: string;
  kind: 'image' | 'pdf';
}

/** One editable figure. `key` is `bank:method`, `opMeVoucher` or `salesCash`. */
export interface CorrectionField {
  key: string;
  label: string;
  /** Group heading on the form: the bank's name, or "Lainnya". */
  group: string;
}

export const OP_ME_VOUCHER_KEY = 'opMeVoucher';
export const SALES_CASH_KEY = 'salesCash';

/** Every figure in the order the form and the diff show them. */
export const CORRECTION_FIELDS: CorrectionField[] = [
  ...EDC_BANKS.flatMap((bank) =>
    (bank.methods as readonly EdcMethod[]).map((method) => ({
      key: edcCellKey(bank.code, method),
      label: isSingleAmountBank(bank) ? bank.label : `${bank.label} · ${EDC_METHOD_LABELS[method]}`,
      group: bank.label,
    })),
  ),
  { key: OP_ME_VOUCHER_KEY, label: OP_ME_VOUCHER_LABEL, group: 'Lainnya' },
  { key: SALES_CASH_KEY, label: 'Sales Cash', group: 'Lainnya' },
];

const FIELD_ORDER = new Map(CORRECTION_FIELDS.map((f, i) => [f.key, i]));

/** A snapshot's value for one field; null = blank. */
export function snapshotValue(snap: ClosingSnapshot, key: string): number | null {
  if (key === OP_ME_VOUCHER_KEY) return snap.opMeVoucher;
  if (key === SALES_CASH_KEY) return snap.salesCash;
  const cell = snap.entries.find((e) => edcCellKey(e.bank, e.method) === key);
  return cell ? cell.amount : null;
}

/** Field key → value, for the form (blank = null). */
export function snapshotToValues(snap: ClosingSnapshot): Record<string, number | null> {
  return Object.fromEntries(CORRECTION_FIELDS.map((f) => [f.key, snapshotValue(snap, f.key)]));
}

/** Configured cells only, in display order — so two snapshots of the same figures compare equal. */
export function normalizeSnapshot(snap: ClosingSnapshot): ClosingSnapshot {
  const entries = snap.entries
    .filter((e) => FIELD_ORDER.has(edcCellKey(e.bank, e.method)) && Number.isFinite(Number(e.amount)))
    .map((e) => ({ bank: e.bank, method: e.method, amount: Number(e.amount) }))
    .sort((a, b) => FIELD_ORDER.get(edcCellKey(a.bank, a.method))! - FIELD_ORDER.get(edcCellKey(b.bank, b.method))!);
  const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return { entries, opMeVoucher: num(snap.opMeVoucher), salesCash: num(snap.salesCash) };
}

export interface CorrectionChange {
  key: string;
  label: string;
  before: number | null;
  after: number | null;
}

/** The fields that differ between two snapshots, in display order. */
export function diffSnapshots(before: ClosingSnapshot, after: ClosingSnapshot): CorrectionChange[] {
  return CORRECTION_FIELDS.flatMap((f) => {
    const a = snapshotValue(before, f.key);
    const b = snapshotValue(after, f.key);
    return a === b ? [] : [{ key: f.key, label: f.label, before: a, after: b }];
  });
}

/** Total EDC (banks + OP/ME/VOUCHER) and Total Sales (+ Sales Cash) of a snapshot. */
export function snapshotTotals(snap: ClosingSnapshot): { edc: number; sales: number; hasData: boolean } {
  const edc = summariseEdc(snap.entries, snap.opMeVoucher);
  const sales = closingSalesTotal(edc, snap.salesCash);
  return { edc: edc.total, sales: sales.total, hasData: sales.hasData };
}

// ─── Request parsing ─────────────────────────────────────────────────────────

export type Parse<T> = { ok: true; value: T } | { ok: false; error: string };

/** `values` = field key → amount (null / '' = blank). Unknown keys are refused. */
export function parseCorrectionValues(raw: unknown): Parse<ClosingSnapshot> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Data koreksi tidak valid.' };
  const values = raw as Record<string, unknown>;
  for (const key of Object.keys(values)) {
    if (!FIELD_ORDER.has(key)) return { ok: false, error: `Kolom "${key}" tidak dikenal.` };
  }

  const cells = CORRECTION_FIELDS
    .filter((f) => f.key !== OP_ME_VOUCHER_KEY && f.key !== SALES_CASH_KEY)
    .map((f) => {
      const [bank, method] = f.key.split(':');
      return { bank, method, amount: values[f.key] ?? null };
    });
  const parsed = parseEdcEntries(cells);
  if (!parsed.ok) return parsed;

  const op = parseEdcAmount(values[OP_ME_VOUCHER_KEY]);
  if (!op.ok) return { ok: false, error: `${OP_ME_VOUCHER_LABEL}: ${op.error}` };
  const cash = parseEdcAmount(values[SALES_CASH_KEY]);
  if (!cash.ok) return { ok: false, error: `Sales Cash: ${cash.error}` };

  return {
    ok: true,
    value: normalizeSnapshot({
      entries: parsed.value.filter((e) => e.amount !== null).map((e) => ({ bank: e.bank, method: e.method, amount: e.amount! })),
      opMeVoucher: op.value,
      salesCash: cash.value,
    }),
  };
}

export function reasonProblem(reason: string): string | null {
  const text = reason.trim();
  if (text.length < CORRECTION_REASON_MIN) return `Alasan koreksi minimal ${CORRECTION_REASON_MIN} karakter.`;
  if (text.length > CORRECTION_REASON_MAX) return `Alasan koreksi maksimal ${CORRECTION_REASON_MAX} karakter.`;
  return null;
}

/** Attachments as sent by the page; `isAllowedUrl` is the server's storage-URL check. */
export function parseAttachments(raw: unknown, isAllowedUrl: (url: string) => boolean): Parse<CorrectionAttachment[]> {
  if (raw == null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: 'Lampiran tidak valid.' };
  if (raw.length > CORRECTION_MAX_ATTACHMENTS) {
    return { ok: false, error: `Lampiran maksimal ${CORRECTION_MAX_ATTACHMENTS} file.` };
  }
  const out: CorrectionAttachment[] = [];
  for (const item of raw) {
    const a = (item ?? {}) as Record<string, unknown>;
    const url = typeof a.url === 'string' ? a.url : '';
    const kind = a.kind === 'pdf' ? 'pdf' : a.kind === 'image' ? 'image' : null;
    if (!url || !kind || !isAllowedUrl(url)) return { ok: false, error: 'Lampiran tidak valid — unggah ulang filenya.' };
    const name = (typeof a.name === 'string' ? a.name : '').trim().slice(0, 120) || (kind === 'pdf' ? 'Dokumen.pdf' : 'Foto');
    out.push({ url, name, kind });
  }
  return { ok: true, value: out };
}

// ─── API shapes ──────────────────────────────────────────────────────────────

export interface CorrectionByLine {
  at: string;
  byName: string;
  role: CorrectionRole;
}

/** One closing in the list. */
export interface CorrectableClosing {
  taskId: number;
  /** YYYY-MM-DD (Jakarta) the closing belongs to. */
  date: string;
  storeId: number;
  storeNo: string;
  storeName: string;
  areaName: string;
  /** 'posted' | 'on_hold' — only submitted closings can be corrected. */
  statement: 'posted' | 'on_hold';
  submittedBy: string | null;
  current: ClosingSnapshot;
  correctionCount: number;
  lastCorrection: CorrectionByLine | null;
}

export interface CorrectionRecord {
  id: number;
  reason: string;
  before: ClosingSnapshot;
  after: ClosingSnapshot;
  changes: CorrectionChange[];
  attachments: CorrectionAttachment[];
  at: string;
  byName: string;
  role: CorrectionRole;
}

export interface ClosingCorrectionDetail extends CorrectableClosing {
  /** Guards against two people correcting at once — sent back with the POST. */
  version: string;
  zReportPhoto: string | null;
  indodanaPhoto: string | null;
  /** What the store submitted: the first correction's `before`, else the current figures. */
  original: ClosingSnapshot;
  /** Newest first. */
  corrections: CorrectionRecord[];
}

/** One correction in the "Riwayat Koreksi" list. */
export interface CorrectionHistoryRow extends CorrectionRecord {
  taskId: number;
  date: string;
  storeId: number;
  storeNo: string;
  storeName: string;
  areaName: string;
}

export interface CorrectionStoreOption {
  id: number;
  storeNo: string;
  name: string;
}

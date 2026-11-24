// lib/bin-check-detail.ts
// ─────────────────────────────────────────────────────────────────────────────
// Cek Bin · what Business Central answered for ONE store-day (ppBinContentCheckHeaders + ppBinContentCheckLines),
// one row per item line with the API's own column names. Pure, client-safe. Used by the bin-result modal of the
// Ops / Audit "Progres Cek Bin" store page (components/bin-check/BinResultModal.tsx, via binDayLines()).
//
// What is added on top of the raw rows: the verdict of the line (`judgeStatus` — the same rule the round and the staff
// app use), and a per-bin summary. A bin is WRONG as soon as one of its lines is wrong. Any field BC sends on a line
// that is not one of the known ones (a price BC adds later, for instance) is kept in `extra` and shown as an extra
// column — the modal never needs a code change to show it.
// ─────────────────────────────────────────────────────────────────────────────

import { BIN_CHECK_REASON_META, decodeODataText, isBcBinCheckHeader, judgeStatus, type BinCheckReason } from '@/lib/bin-check';

/** Columns the table always has, in the API's order and under the API's names. */
export const BIN_DETAIL_COLUMNS = [
  'binCode',
  'itemNo',
  'variantCode',
  'unitOfMeasureCode',
  'actualBinCodes',
  'scanQuantity',
  'binQuantity',
  'binContentCheckStatus',
] as const;

const KNOWN_LINE_KEYS = new Set<string>(['date', 'location', 'binCode', 'itemNo', 'variantCode', 'unitOfMeasureCode', 'actualBinCodes', 'scanQuantity', 'binQuantity', 'binContentCheckStatus']);

export type ExtraValue = string | number | boolean | null;

export interface BinDetailLine {
  /** Row number in the answer, 1-based (header order, then line order). */
  no: number;
  /** The bin that was being checked (the header's binCode). */
  binCode: string;
  /** False = a bin BC listed that nobody scanned. */
  checked: boolean;
  itemNo: string;
  variantCode: string;
  unitOfMeasureCode: string;
  /** Where the item belongs, as BC sends it (`A|B` = several bins). */
  actualBinCodes: string;
  scanQuantity: number | null;
  binQuantity: number | null;
  /** BC's `binContentCheckStatus`, OData escapes decoded ("" = a right line). */
  status: string;
  wrong: boolean;
  reason: BinCheckReason | null;
  /** Every other scalar field of the line. */
  extra: Record<string, ExtraValue>;
}

export interface BinDetailBin {
  binCode: string;
  checked: boolean;
  /** Position of the bin's first header in BC's answer (0-based) — "Urutan BC". */
  order: number;
  /** Item lines in the bin. */
  lines: number;
  /** Right item lines. */
  correct: number;
  /** Wrong item lines — the bin is wrong when this is > 0. */
  wrong: number;
  scanQty: number;
  binQty: number;
  /** Wrong lines per reason (only reasons that occur). */
  reasons: Partial<Record<BinCheckReason, number>>;
}

export interface BinDetail {
  lines: BinDetailLine[];
  bins: BinDetailBin[];
  /** Union of the `extra` keys of all lines, sorted — the extra columns of the table. */
  extraColumns: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

const toQty = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const text = (v: unknown): string => (typeof v === 'string' ? decodeODataText(v).trim() : v == null ? '' : String(v));

/** The raw BC headers (with their expanded lines) of one store-day → the detail table. */
export function buildBinDetail(headers: readonly unknown[]): BinDetail {
  const lines: BinDetailLine[] = [];
  const bins = new Map<string, BinDetailBin>();
  const extraKeys = new Set<string>();

  for (const raw of headers) {
    if (!isBcBinCheckHeader(raw)) continue;
    const binCode = raw.binCode.trim();
    const checked = raw.checked !== false;
    const bin: BinDetailBin = bins.get(binCode) ?? { binCode, checked, order: bins.size, lines: 0, correct: 0, wrong: 0, scanQty: 0, binQty: 0, reasons: {} };
    bin.checked = bin.checked || checked;
    bins.set(binCode, bin);

    const rawLines = Array.isArray(raw.ppBinContentCheckLines) ? raw.ppBinContentCheckLines : [];
    for (const rawLine of rawLines) {
      if (!isRecord(rawLine)) continue;
      const scanQuantity = toQty(rawLine.scanQuantity);
      const binQuantity = toQty(rawLine.binQuantity);
      const status = text(rawLine.binContentCheckStatus);
      const verdict = judgeStatus(typeof rawLine.binContentCheckStatus === 'string' ? rawLine.binContentCheckStatus : '', scanQuantity, binQuantity);

      const extra: Record<string, ExtraValue> = {};
      for (const [key, value] of Object.entries(rawLine)) {
        if (KNOWN_LINE_KEYS.has(key) || key.startsWith('@')) continue;
        if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          extra[key] = typeof value === 'string' ? decodeODataText(value) : (value ?? null);
          extraKeys.add(key);
        }
      }

      lines.push({
        no: lines.length + 1,
        binCode,
        checked,
        itemNo: text(rawLine.itemNo),
        variantCode: text(rawLine.variantCode),
        unitOfMeasureCode: text(rawLine.unitOfMeasureCode),
        actualBinCodes: text(rawLine.actualBinCodes),
        scanQuantity,
        binQuantity,
        status,
        wrong: verdict.wrong,
        reason: verdict.wrong ? verdict.reason : null,
        extra,
      });
      bin.lines += 1;
      if (verdict.wrong) {
        bin.wrong += 1;
        bin.reasons[verdict.reason] = (bin.reasons[verdict.reason] ?? 0) + 1;
      } else bin.correct += 1;
      bin.scanQty += scanQuantity ?? 0;
      bin.binQty += binQuantity ?? 0;
    }
  }

  return {
    lines,
    bins: [...bins.values()].sort((a, b) => a.binCode.localeCompare(b.binCode, 'en', { numeric: true })),
    extraColumns: [...extraKeys].sort(),
  };
}

/** Wrong lines per reason over a set of bins, in the order the reasons are shown (only reasons that occur). */
export function reasonCounts(bins: readonly Pick<BinDetailBin, 'reasons'>[]): Array<{ reason: BinCheckReason; count: number }> {
  const sum = new Map<BinCheckReason, number>();
  for (const b of bins) for (const [r, n] of Object.entries(b.reasons) as [BinCheckReason, number][]) sum.set(r, (sum.get(r) ?? 0) + n);
  return [...sum.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => BIN_CHECK_REASON_META[a.reason].order - BIN_CHECK_REASON_META[b.reason].order);
}

/** What the page's totals say — over the bins that were scanned (`checked`), counted per BIN like the report. */
export function binDetailTotals(detail: Pick<BinDetail, 'lines' | 'bins'>) {
  const scannedBins = detail.bins.filter((b) => b.checked);
  const wrongBins = scannedBins.filter((b) => b.wrong > 0).length;
  const correctBins = scannedBins.length - wrongBins;
  const scanned = detail.lines.filter((l) => l.checked);
  const wrongLines = scanned.filter((l) => l.wrong).length;
  return {
    bins: scannedBins.length,
    unscannedBins: detail.bins.length - scannedBins.length,
    correctBins,
    wrongBins,
    /** Right bins ÷ scanned bins. */
    accuracy: scannedBins.length > 0 ? (correctBins / scannedBins.length) * 100 : null,
    lines: scanned.length,
    correctLines: scanned.length - wrongLines,
    wrongLines,
    reasons: reasonCounts(scannedBins),
    scanQty: scanned.reduce((s, l) => s + (l.scanQuantity ?? 0), 0),
    binQty: scanned.reduce((s, l) => s + (l.binQuantity ?? 0), 0),
  };
}

/** The SKU as the staff app writes it: `itemNo-variant`. */
export const detailSku = (l: Pick<BinDetailLine, 'itemNo' | 'variantCode'>) => (l.variantCode ? `${l.itemNo}-${l.variantCode}` : l.itemNo);

/** The bins BC says the item belongs in (`A|B` → ['A', 'B']). */
export const actualBins = (l: Pick<BinDetailLine, 'actualBinCodes'>) => l.actualBinCodes.split('|').map((b) => b.trim()).filter(Boolean);

/**
 * Which cells of a WRONG line show the mistake, so the page can mark them: the scanned quantity when it differs from
 * the bin's, and the "belongs in" bins when the item is not in a bin it belongs in (Misplaced).
 */
export function lineHighlights(l: Pick<BinDetailLine, 'wrong' | 'reason' | 'binCode' | 'actualBinCodes' | 'scanQuantity' | 'binQuantity'>) {
  if (!l.wrong) return { scanQuantity: false, actualBinCodes: false };
  const qtyDiffers = l.scanQuantity != null && l.binQuantity != null && l.scanQuantity !== l.binQuantity;
  const bins = actualBins(l).map((b) => b.toUpperCase());
  const elsewhere = l.reason === 'misplaced' || (bins.length > 0 && !bins.includes(l.binCode.trim().toUpperCase()));
  return { scanQuantity: qtyDiffers || l.reason === 'not_scanned' || l.reason === 'not_found', actualBinCodes: elsewhere };
}

// ─── One bin of the day (the bin-result modal) ───────────────────────────────

export interface BinDayLines {
  binCode: string;
  /** BC has a scan of the bin that day (a header with `checked` not false). */
  scanned: boolean;
  /** The bin's summary for the day; null = BC lists nothing for it. */
  bin: BinDetailBin | null;
  /** Wrong lines first (BC order), then the right ones (BC order). */
  wrongLines: BinDetailLine[];
  rightLines: BinDetailLine[];
  extraColumns: string[];
}

/** One bin's lines out of a store-day answer (bin code compared upper-case, trimmed). */
export function binDayLines(headers: readonly unknown[], binCode: string): BinDayLines {
  const code = binCode.trim().toUpperCase();
  // Several headers of the bin (any spelling) are one bin.
  const own = headers.filter((h) => isBcBinCheckHeader(h) && h.binCode.trim().toUpperCase() === code).map((h) => ({ ...(h as object), binCode: code }));
  const detail = buildBinDetail(own);
  const bin = detail.bins[0] ?? null;
  const lines = detail.lines.filter((l) => l.checked);
  return {
    binCode: code,
    scanned: !!bin?.checked,
    bin,
    wrongLines: lines.filter((l) => l.wrong),
    rightLines: lines.filter((l) => !l.wrong),
    extraColumns: detail.extraColumns,
  };
}

/** What GET …/[storeId]/result answers. */
export interface BinDayResult extends BinDayLines {
  state: 'ok' | 'not_configured' | 'unavailable';
  day: string;
  fetchedAt: string | null;
}

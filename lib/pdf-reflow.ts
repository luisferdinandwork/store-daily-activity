// lib/pdf-reflow.ts
//
// Turns the text layer pdf.js extracts from a PDF into blocks a phone can read:
// headings, numbered / bulleted items, paragraphs, tables and figures. Used by the
// "Teks" view of the in-app PDF viewer (components/manuals/PdfReader.tsx) so an A4
// SOP isn't a tiny picture of a page on a 375 px screen. Pure and client-safe (no
// pdf.js import) — the viewer extracts the items, this file only does geometry:
//
//  1. items → lines (same baseline) → cells (a wide gap = a table column)
//  2. lines repeated on most pages (the SOP header box, "Halaman 2 dari 8") are dropped
//  3. lines with 2+ cells in a row → a table; the rest → paragraphs / list items,
//     continuing a block while the line spacing and indent say it's the same one
//  4. a page that has a picture of its own gets "figure" blocks for the empty-of-text
//     bands where the picture sits, so the viewer can draw that slice of the page
//
// PDF coordinates: y grows UPWARD (0 = bottom of the page).

export type PdfTextItem = {
  str: string;
  /** Left of the item, PDF points. */
  x: number;
  /** Baseline, PDF points from the bottom. */
  y: number;
  w: number;
  /** Font height in points. */
  h: number;
};

export type PdfPageText = {
  width: number;
  height: number;
  items: PdfTextItem[];
  /** The page draws a picture of its own (not the logo every page repeats). */
  hasFigure: boolean;
};

export type ReflowBlock =
  | { kind: 'heading'; page: number; y: number; marker: string | null; text: string; level: number }
  | { kind: 'paragraph'; page: number; y: number; text: string }
  | { kind: 'item'; page: number; y: number; marker: string; text: string; level: number }
  | { kind: 'table'; page: number; y: number; rows: string[][] }
  /** A slice of page `page` between `top` and `bottom` (PDF y, top > bottom) to draw as an image. */
  | { kind: 'figure'; page: number; y: number; top: number; bottom: number };

export type ReflowResult = {
  blocks: ReflowBlock[];
  /** Characters of body text found — near 0 means a scanned PDF (pictures only). */
  textChars: number;
};

type Token = { x: number; end: number; str: string; h: number };
type Cell = { x: number; end: number; text: string };
type Line = { page: number; y: number; x: number; h: number; tokens: Token[]; cells: Cell[]; text: string };

// "1." "1.1." "2.1.1." "6.1" · "1)" "(1)" · "a." "a)" "(a)" · bullets
const MARKER = /^((?:\d{1,2}\.){1,4}\d{0,2}\.?|\d{1,2}\)|\(\d{1,2}\)|[a-zA-Z][.)]|\([a-zA-Z]\)|[•●▪◦■□➢►○◆\-–*])\s+(\S.*)$/;
const NUMERIC_MARKER = /^(?:\d{1,2}\.){1,4}\d{0,2}\.?$/;
const PAGE_NUMBER = /^(?:(?:halaman|hal\.?|page)\s*)?#+(?:\s*(?:dari|of|\/)\s*#+)?$/;

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Text with every number turned into "#", for spotting the same line on every page. */
const lineKey = (text: string) => squash(text.toLowerCase().replace(/\d+/g, '#'));

function isUpperish(text: string): boolean {
  const letters = text.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (letters.length < 3) return false;
  const upper = letters.replace(/[^A-ZÀ-Þ]/g, '').length;
  return upper / letters.length >= 0.85;
}

// ─── 1. lines ────────────────────────────────────────────────────────────────

function buildLines(page: PdfPageText, pageIndex: number): Line[] {
  const items = page.items
    .filter((it) => it.str.trim().length > 0)
    .map((it) => ({ ...it, h: it.h > 0 ? it.h : 10 }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const groups: { y: number; h: number; items: PdfTextItem[] }[] = [];
  for (const it of items) {
    const g = groups.find((gr) => Math.abs(gr.y - it.y) <= Math.max(2, 0.4 * Math.min(gr.h, it.h)));
    if (g) { g.items.push(it); g.h = Math.max(g.h, it.h); }
    else groups.push({ y: it.y, h: it.h, items: [it] });
  }

  return groups
    .map((g) => {
      const sorted = [...g.items].sort((a, b) => a.x - b.x);
      const tokens: Token[] = sorted.map((it) => ({ x: it.x, end: it.x + it.w, str: it.str, h: it.h }));
      const cells: Cell[] = [];
      let cur: Cell | null = null;
      let prev: Token | null = null;
      for (const t of tokens) {
        const gap = prev ? t.x - prev.end : 0;
        if (!cur || gap > Math.max(18, 1.6 * t.h)) {
          cur = { x: t.x, end: t.end, text: t.str };
          cells.push(cur);
        } else {
          const needsSpace =
            gap > 0.08 * t.h ||
            (cur.text.trim().length > 0 && NUMERIC_MARKER.test(cur.text.trim()) && cells.length === 1 && cur === cells[0]);
          cur.text += needsSpace && !/\s$/.test(cur.text) && !/^\s/.test(t.str) ? ` ${t.str}` : t.str;
          cur.end = Math.max(cur.end, t.end);
        }
        prev = t;
      }
      for (const c of cells) c.text = squash(c.text);
      const kept = cells.filter((c) => c.text.length > 0);
      return {
        page: pageIndex,
        y: g.y,
        x: kept[0]?.x ?? 0,
        h: g.h,
        tokens,
        cells: kept,
        text: kept.map((c) => c.text).join(' '),
      };
    })
    .filter((l) => l.cells.length > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
}

// ─── 2. running headers / footers ────────────────────────────────────────────

function isRunningLine(line: Line, page: PdfPageText, repeated: Set<string>): boolean {
  const key = lineKey(line.text);
  if (repeated.has(key)) return true;
  const nearEdge = line.y > page.height * 0.88 || line.y < page.height * 0.1;
  return nearEdge && PAGE_NUMBER.test(key);
}

// ─── 3. blocks ───────────────────────────────────────────────────────────────

function markerLevel(marker: string, numericLevel: number): number {
  if (NUMERIC_MARKER.test(marker)) return marker.replace(/\.$/, '').split('.').filter(Boolean).length;
  return Math.min(numericLevel + 1, 4);
}

/** x where the text after the marker starts on this line. */
function textStartX(line: Line, marker: string): number {
  const first = line.tokens.find((t) => t.str.trim().length > 0);
  if (first && first.str.trim() === marker) {
    const next = line.tokens.find((t) => t.x > first.x && t.str.trim().length > 0);
    if (next) return next.x;
  }
  return line.x + marker.length * line.h * 0.5 + line.h * 0.4;
}

/** `wrapped` lines are a cell's text running onto the next line: they join the row above. */
function tableRows(lines: Line[], wrapped: Set<Line>): string[][] {
  // Columns = horizontal ranges where cells of different rows overlap, so left-,
  // right- and centre-aligned columns all line up. Two cells of the same row are
  // never the same column.
  const cols: { x: number; end: number; rows: Set<Line> }[] = [];
  const overlap = (a: { x: number; end: number }, b: { x: number; end: number }) =>
    Math.min(a.end, b.end) - Math.max(a.x, b.x);
  for (const l of lines) {
    if (wrapped.has(l)) continue;
    for (const c of l.cells) {
      const span = { x: c.x, end: Math.max(c.end, c.x + 1) };
      let best = -1;
      let bestOverlap = -4;
      cols.forEach((col, i) => {
        if (col.rows.has(l)) return;
        const o = overlap(col, span);
        if (o > bestOverlap) { best = i; bestOverlap = o; }
      });
      if (best >= 0) {
        cols[best].x = Math.min(cols[best].x, span.x);
        cols[best].end = Math.max(cols[best].end, span.end);
        cols[best].rows.add(l);
      } else cols.push({ ...span, rows: new Set([l]) });
    }
  }
  cols.sort((a, b) => a.x - b.x);
  const anchors = cols.map((c) => c.x);
  const column = (c: Cell, l: Line) => {
    const own = cols.findIndex((col) => col.rows.has(l) && c.x >= col.x - 0.5 && c.x <= col.end);
    if (own >= 0 && !wrapped.has(l)) return own;
    const mid = (c.x + c.end) / 2;
    const hit = cols.findIndex((col) => mid >= col.x - 4 && mid <= col.end + 4);
    if (hit >= 0) return hit;
    let idx = 0;
    anchors.forEach((a, i) => { if (a <= c.x + 8) idx = i; });
    return idx;
  };
  const rows: string[][] = [];
  for (const l of lines) {
    const row = wrapped.has(l) && rows.length ? rows[rows.length - 1] : anchors.map(() => '');
    for (const c of l.cells) {
      const idx = column(c, l);
      row[idx] = row[idx] ? joinText(row[idx], c.text) : c.text;
    }
    if (!(wrapped.has(l) && rows.length)) rows.push(row);
  }
  const used = anchors.map((_, i) => rows.some((r) => r[i]));
  return rows.map((r) => r.filter((_, i) => used[i]));
}

type Open =
  | { kind: 'paragraph'; page: number; y: number; text: string; textX: number; lastY: number; lastPage: number; h: number }
  | { kind: 'item'; page: number; y: number; marker: string; text: string; level: number; textX: number; lastY: number; lastPage: number; h: number };

function joinText(a: string, b: string): string {
  // A word broken at a hyphen across lines ("E-" / "Receipt") is one word again.
  if (/[A-Za-zÀ-ÿ][-‐]$/.test(a) && /^[A-Za-zÀ-ÿ]/.test(b)) return a + b;
  return `${a} ${b}`;
}

export function reflowPdf(pages: PdfPageText[]): ReflowResult {
  const pageLines = pages.map((p, i) => buildLines(p, i));

  // Lines (with numbers masked) that recur on most pages are the running header/footer.
  const repeated = new Set<string>();
  if (pages.length >= 2) {
    const counts = new Map<string, number>();
    for (const lines of pageLines) {
      for (const key of new Set(lines.map((l) => lineKey(l.text)))) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const need = pages.length === 2 ? 2 : Math.max(2, Math.ceil(pages.length * 0.6));
    for (const [key, n] of counts) if (n >= need) repeated.add(key);
  }

  const bodyLines: Line[][] = [];
  const contentBand: { top: number; bottom: number }[] = [];
  pageLines.forEach((lines, i) => {
    const page = pages[i];
    const running = lines.filter((l) => isRunningLine(l, page, repeated));
    const topRunning = running.filter((l) => l.y > page.height / 2);
    const bottomRunning = running.filter((l) => l.y <= page.height / 2);
    contentBand.push({
      top: topRunning.length ? Math.min(...topRunning.map((l) => l.y)) - 6 : page.height - 24,
      bottom: bottomRunning.length ? Math.max(...bottomRunning.map((l) => l.y + l.h)) + 6 : 24,
    });
    bodyLines.push(lines.filter((l) => !running.includes(l)));
  });

  const allBody = bodyLines.flat();
  const bodyH = median(allBody.map((l) => l.h)) || 11;
  const deltas: number[] = [];
  for (const lines of bodyLines) {
    for (let i = 1; i < lines.length; i++) {
      const d = lines[i - 1].y - lines[i].y;
      if (d > 0 && d < bodyH * 3) deltas.push(Math.round(d * 2) / 2);
    }
  }
  // The most common spacing is "next line of the same paragraph".
  const freq = new Map<number, number>();
  for (const d of deltas) freq.set(d, (freq.get(d) ?? 0) + 1);
  const lineGap = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? bodyH * 1.5;

  const blocks: ReflowBlock[] = [];
  let open: Open | null = null;
  let numericLevel = 1;
  const flush = () => {
    if (!open) return;
    if (open.kind === 'paragraph') blocks.push({ kind: 'paragraph', page: open.page, y: open.y, text: open.text });
    else {
      const isHeading = open.level === 1 && isUpperish(open.text) && open.text.length <= 90;
      blocks.push(
        isHeading
          ? { kind: 'heading', page: open.page, y: open.y, marker: open.marker, text: open.text, level: 1 }
          : { kind: 'item', page: open.page, y: open.y, marker: open.marker, text: open.text, level: open.level },
      );
    }
    open = null;
  };

  for (let p = 0; p < bodyLines.length; p++) {
    const lines = bodyLines[p];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Table: a run of 2+-cell lines. A lone 2-cell line is more likely a loosely
      // justified sentence than a table, so it is read as text.
      if (line.cells.length >= 2) {
        const run = [line];
        const wrapped = new Set<Line>();
        const start = i;
        while (i + 1 < lines.length) {
          const next = lines[i + 1];
          const last = run[run.length - 1];
          const gap = last.y - next.y;
          if (next.cells.length >= 2 && gap < bodyH * 4) {
            run.push(next);
            i++;
          } else if (
            next.cells.length === 1 &&
            gap < bodyH * 1.7 &&
            last.cells.some((c) => Math.abs(c.x - next.x) <= 8) &&
            !MARKER.test(next.text)
          ) {
            wrapped.add(next);
            run.push(next);
            i++;
          } else break;
        }
        if (run.length >= 2 || line.cells.length >= 3) {
          flush();
          blocks.push({ kind: 'table', page: p, y: line.y, rows: tableRows(run, wrapped) });
          continue;
        }
        i = start;
      }

      const m = MARKER.exec(line.text);
      const bigger = line.h > bodyH * 1.2;

      if (!m && open) {
        const samePage = open.lastPage === p;
        const delta = samePage ? open.lastY - line.y : Infinity;
        const closeEnough = samePage ? delta <= lineGap * 1.35 : !/[.:;!?]$/.test(open.text);
        const aligned = line.x >= open.textX - 14 && line.x <= open.textX + 40;
        if (closeEnough && aligned && !bigger && Math.abs(line.h - open.h) < bodyH * 0.25) {
          open.text = joinText(open.text, line.text);
          open.lastY = line.y;
          open.lastPage = p;
          continue;
        }
      }

      flush();
      if (m) {
        const marker = m[1];
        const level = markerLevel(marker, numericLevel);
        if (NUMERIC_MARKER.test(marker)) numericLevel = level;
        open = {
          kind: 'item', page: p, y: line.y, marker, text: m[2], level,
          textX: textStartX(line, marker), lastY: line.y, lastPage: p, h: line.h,
        };
      } else if (bigger || (isUpperish(line.text) && line.text.length <= 70)) {
        blocks.push({ kind: 'heading', page: p, y: line.y, marker: null, text: line.text, level: bigger ? 1 : 2 });
      } else {
        open = { kind: 'paragraph', page: p, y: line.y, text: line.text, textX: line.x, lastY: line.y, lastPage: p, h: line.h };
      }
    }
  }
  flush();

  // A short line right above a table is the table's title ("Version History").
  for (let i = 0; i + 1 < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === 'paragraph' && blocks[i + 1].kind === 'table' && b.text.length <= 48 && !/[.:;,]$/.test(b.text)) {
      blocks[i] = { kind: 'heading', page: b.page, y: b.y, marker: null, text: b.text, level: 2 };
    }
  }

  // ─── 4. figures: text-free bands of pages that draw a picture ───────────────
  const withFigures: ReflowBlock[] = [];
  for (let p = 0; p < pages.length; p++) {
    const own = blocks.filter((b) => b.page === p);
    if (!pages[p].hasFigure) { withFigures.push(...own); continue; }

    const band = contentBand[p];
    const height = band.top - band.bottom;
    const spans = bodyLines[p]
      .filter((l) => l.y < band.top && l.y > band.bottom)
      .map((l) => ({ top: l.y + l.h, bottom: l.y - l.h * 0.3 }))
      .sort((a, b) => b.top - a.top);
    const figures: ReflowBlock[] = [];
    let cursor = band.top;
    for (const s of [...spans, { top: band.bottom, bottom: band.bottom }]) {
      const gap = cursor - s.top;
      if (gap > Math.max(60, height * 0.12)) {
        figures.push({ kind: 'figure', page: p, y: cursor, top: cursor, bottom: s.top });
      }
      cursor = Math.min(cursor, s.bottom);
    }
    if (!figures.length) figures.push({ kind: 'figure', page: p, y: band.bottom, top: band.top, bottom: band.bottom });

    // Blocks that started on an earlier page stay first; the rest go by position.
    withFigures.push(...[...own, ...figures].sort((a, b) => b.y - a.y));
  }

  return { blocks: withFigures, textChars: allBody.reduce((n, l) => n + l.text.length, 0) };
}

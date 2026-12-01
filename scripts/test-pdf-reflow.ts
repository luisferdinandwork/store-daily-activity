// scripts/test-pdf-reflow.ts
// Pure checks for the PDF "Teks" view (lib/pdf-reflow.ts) — no pdf.js, no browser.
//   npm run test:pdf-reflow
//
// Synthetic pages laid out like the store SOPs (A4, a header box repeated on every
// page, "Halaman n dari m", numbered items 1. / 1.1. / 1.1.1. with wrapped lines, a
// table, a page with a flowchart) plus a few edge cases.

import assert from 'node:assert/strict';

import { reflowPdf, type PdfPageText, type PdfTextItem, type ReflowBlock } from '../lib/pdf-reflow';

let checks = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
};

const W = 595;
const H = 842;
const t = (str: string, x: number, y: number, h = 12): PdfTextItem => ({ str, x, y, w: str.length * h * 0.5, h });

/** The SOP header box + footer every page repeats. */
const chrome = (n: number, of: number): PdfTextItem[] => [
  t('STANDAR OPERASIONAL PROSEDUR', 239, 769),
  t('RETAIL OPERATIONS', 173, 732),
  t('Dok.#', 331, 743), t('SOP/ICT/05', 433, 743),
  t('PENGELOLAAN STRUK DIGITAL (E-RECEIPT)', 59, 689),
  t('Halaman', 331, 678), t(`Halaman ${n} dari ${of}`, 436, 678),
  t(`Halaman ${n} dari ${of}`, 268, 46),
];

const page = (items: PdfTextItem[], hasFigure = false): PdfPageText => ({ width: W, height: H, items, hasFigure });

const pages: PdfPageText[] = [
  page([
    ...chrome(1, 3),
    t('Version History', 72, 559),
    t('Version No.', 37, 531), t('Issue Date', 191, 531), t('Reason For Issue', 303, 531), t('Name', 425, 531),
    t('1.0', 37, 503), t('New Document', 303, 503), t('Diceu Suhartono', 425, 503),
  ]),
  page([
    ...chrome(2, 3),
    t('1.', 72, 609), t('TUJUAN', 90, 609),
    t('1.1.', 90, 581), t('SOP ini bertujuan untuk mengatur proses pengiriman struk', 111.6, 581),
    t('pelanggan secara digital melalui email', 111.6, 559),
    t('2.', 72, 510), t('RUANG LINGKUP', 90, 510),
    t('2.1.', 90, 482), t('Ruang Lingkup', 111.6, 482),
    t('2.1.1.', 112.6, 454), t('Kasir menawarkan opsi E-', 153, 454),
    t('Receipt kepada pelanggan', 153, 432.3),
    t('a.', 153, 404), t('pelanggan setuju', 170, 404),
    t('Paragraf biasa tanpa nomor yang', 72, 360),
    t('berlanjut ke baris kedua.', 72, 338.3),
  ]),
  page([
    ...chrome(3, 3),
    t('6.', 72, 609), t('DIAGRAM ALIR', 90, 609),
    t('6.1. Member', 90, 581),
    // a flowchart fills 560 → 120, no text there
    t('Catatan di bawah diagram.', 72, 100),
  ], true),
];

const { blocks, textChars } = reflowPdf(pages);
const texts = blocks.map((b) => ('text' in b ? `${'marker' in b && b.marker ? `${b.marker} ` : ''}${b.text}` : b.kind));
const find = (pred: (b: ReflowBlock) => boolean) => blocks.find(pred);

console.log('pdf-reflow');

ok('the header box and "Halaman n dari m" repeated on every page are dropped', () => {
  for (const s of ['STANDAR OPERASIONAL', 'RETAIL OPERATIONS', 'SOP/ICT', 'Halaman']) {
    assert.ok(!texts.some((x) => x.includes(s)), `${s} should be gone: ${JSON.stringify(texts)}`);
  }
});

ok('a wide gap makes table columns; the short line above becomes its title', () => {
  const table = find((b) => b.kind === 'table');
  assert.ok(table && table.kind === 'table');
  assert.deepEqual(table.rows[0], ['Version No.', 'Issue Date', 'Reason For Issue', 'Name']);
  assert.deepEqual(table.rows[1], ['1.0', '', 'New Document', 'Diceu Suhartono']);
  const title = blocks[blocks.indexOf(table) - 1];
  assert.equal(title.kind, 'heading');
});

ok('"1. TUJUAN" (upper-case, level 1) is a heading with its number', () => {
  const h = find((b) => b.kind === 'heading' && b.text === 'TUJUAN');
  assert.ok(h && h.kind === 'heading');
  assert.equal(h.marker, '1.');
});

ok('numbered items get their level and keep wrapped lines in one item', () => {
  const it = find((b) => b.kind === 'item' && b.marker === '1.1.');
  assert.ok(it && it.kind === 'item');
  assert.equal(it.level, 2);
  assert.equal(it.text, 'SOP ini bertujuan untuk mengatur proses pengiriman struk pelanggan secara digital melalui email');
  const deep = find((b) => b.kind === 'item' && b.marker === '2.1.1.');
  assert.ok(deep && deep.kind === 'item');
  assert.equal(deep.level, 3);
});

ok('a word split at a hyphen across lines is joined ("E-" + "Receipt")', () => {
  const deep = find((b) => b.kind === 'item' && b.marker === '2.1.1.');
  assert.ok(deep && 'text' in deep && deep.text.includes('E-Receipt kepada'));
});

ok('a lettered sub-item sits one level below the number above it', () => {
  const a = find((b) => b.kind === 'item' && b.marker === 'a.');
  assert.ok(a && a.kind === 'item');
  assert.equal(a.level, 4);
});

ok('a plain paragraph continues onto its next line', () => {
  assert.ok(texts.includes('Paragraf biasa tanpa nomor yang berlanjut ke baris kedua.'));
});

ok('a page with its own picture gets a figure for the text-free band, in reading order', () => {
  const fig = find((b) => b.kind === 'figure');
  assert.ok(fig && fig.kind === 'figure');
  assert.equal(fig.page, 2);
  assert.ok(fig.top <= 581 && fig.top > 500, `top ${fig.top}`);
  assert.ok(fig.bottom >= 100 && fig.bottom < 130, `bottom ${fig.bottom}`);
  const order = blocks.filter((b) => b.page === 2).map((b) => b.kind);
  assert.deepEqual(order, ['heading', 'item', 'figure', 'paragraph']);
});

ok('counts body characters (not the running header)', () => {
  assert.ok(textChars > 200 && textChars < 600, String(textChars));
});

ok('a scanned PDF (no text) gives no blocks and 0 characters', () => {
  const r = reflowPdf([page([]), page([])]);
  assert.equal(r.textChars, 0);
  assert.equal(r.blocks.length, 0);
});

ok('a figure on a page with no text fills the page', () => {
  const r = reflowPdf([page([], true)]);
  assert.equal(r.blocks.length, 1);
  assert.equal(r.blocks[0].kind, 'figure');
});

ok('a one-page document keeps its page number line out but its text in', () => {
  const r = reflowPdf([page([t('Memo', 72, 760, 18), t('Isi memo.', 72, 700), t('1', 297, 30)])]);
  const out = r.blocks.map((b) => ('text' in b ? b.text : b.kind));
  assert.deepEqual(out, ['Memo', 'Isi memo.']);
});

console.log(`\n${checks} checks passed`);

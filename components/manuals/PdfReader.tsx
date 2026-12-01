'use client';
// components/manuals/PdfReader.tsx
//
// The phone-friendly side of the in-app PDF viewer (PdfViewerOverlay in
// ManualPreviewOverlay.tsx). pdf.js (pdfjs-dist, already used for the page view)
// extracts every page's text with its position; lib/pdf-reflow.ts turns that into
// headings / numbered items / tables / paragraphs, drawn here as normal text that
// wraps to the screen at a readable size. Diagrams are cut out of their page as
// images (tap = full-screen zoom), and "Halaman n" lines open the original page.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImageIcon, Loader2, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

import { cn } from '@/lib/utils';
import type { PdfPageText, ReflowBlock } from '@/lib/pdf-reflow';
import { ZoomableImage } from '@/components/shared/ZoomableImage';

export type PdfRegion = { top: number; bottom: number };

// ─── Extraction (pdf.js → lib/pdf-reflow input) ──────────────────────────────

/**
 * Text items + "has a picture of its own" per page. The picture count is compared
 * with the page that has the fewest — a logo every page repeats is not a figure.
 */
export async function extractPdfText(doc: PDFDocumentProxy): Promise<PdfPageText[]> {
  const pages: PdfPageText[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    pages.push({
      width: viewport.width,
      height: viewport.height,
      hasFigure: false,
      items: content.items.flatMap((it) =>
        'str' in it
          ? [{
              str: it.str,
              x: it.transform[4],
              y: it.transform[5],
              w: it.width,
              h: it.height || Math.hypot(it.transform[2], it.transform[3]),
            }]
          : [],
      ),
    });
  }

  // A scan has no text to reflow — don't spend time looking for its pictures.
  const chars = pages.reduce((n, p) => n + p.items.reduce((m, it) => m + it.str.trim().length, 0), 0);
  if (chars < 40 * Math.min(doc.numPages, 5)) return pages;

  const { OPS } = await import('pdfjs-dist');
  const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  const imageCounts: number[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const ops = await page.getOperatorList();
    imageCounts.push(ops.fnArray.filter((f) => imageOps.has(f)).length);
    page.cleanup();
  }
  const baseline = doc.numPages >= 3 ? Math.min(...imageCounts) : 0;
  pages.forEach((p, i) => { p.hasFigure = imageCounts[i] > baseline; });
  return pages;
}

/** Bounds of the non-white pixels (null = the canvas is blank). */
function inkBounds(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

/**
 * Renders a page (or a band of it, PDF y top → bottom) to a JPEG object URL
 * `widthPx` wide. `trim` cuts the white margin around a figure and answers null
 * when the band is blank.
 */
export async function renderPdfRegion(
  doc: PDFDocumentProxy,
  pageIndex: number,
  region: PdfRegion | null,
  widthPx: number,
  trim = false,
): Promise<string | null> {
  const page = await doc.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const scale = widthPx / base.width;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;

  const top = region ? Math.max(0, Math.floor((base.height - region.top) * scale)) : 0;
  const bottom = region ? Math.min(canvas.height, Math.ceil((base.height - region.bottom) * scale)) : canvas.height;
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = Math.max(1, bottom - top);
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, top, canvas.width, out.height, 0, 0, out.width, out.height);
  }
  canvas.width = 0; // let the big canvas go
  page.cleanup();

  let final = out;
  if (trim && ctx) {
    const box = inkBounds(ctx, out.width, out.height);
    if (!box) { out.width = 0; return null; }
    const pad = Math.round(out.width * 0.02);
    const x = Math.max(0, box.minX - pad);
    const y = Math.max(0, box.minY - pad);
    const w = Math.min(out.width, box.maxX + pad) - x;
    const h = Math.min(out.height, box.maxY + pad) - y;
    // A speck (a stray line, a page-edge rule) is not a figure.
    if (w < out.width * 0.08 || h < 12) { out.width = 0; return null; }
    final = document.createElement('canvas');
    final.width = w;
    final.height = h;
    final.getContext('2d')?.drawImage(out, x, y, w, h, 0, 0, w, h);
    out.width = 0;
  }

  const blob = await new Promise<Blob | null>((resolve) => final.toBlob(resolve, 'image/jpeg', 0.9));
  final.width = 0;
  if (!blob) throw new Error('Gagal menampilkan halaman.');
  return URL.createObjectURL(blob);
}

const deviceWidth = (cssWidth: number, factor: number, max: number) =>
  Math.min(max, Math.round(cssWidth * Math.min(window.devicePixelRatio || 1, 2) * factor));

// ─── Full-screen zoom of a page / figure ─────────────────────────────────────

export function PdfZoomViewer({
  doc, page, region, title, onClose,
}: {
  doc: PDFDocumentProxy;
  page: number;
  region: PdfRegion | null;
  title: string;
  onClose: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    renderPdfRegion(doc, page, region, deviceWidth(window.innerWidth, 3, 2600), region !== null)
      .then((u) => {
        if (!u) { if (!cancelled) setError('Bagian ini kosong.'); return; }
        if (cancelled) URL.revokeObjectURL(u); else { url = u; setSrc(u); }
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Gagal menampilkan halaman.'); });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [doc, page, region]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[110] flex flex-col bg-slate-900" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className="flex items-center gap-3 px-3 pb-2 text-white"
        style={{ paddingTop: 'calc(0.5rem + env(safe-area-inset-top, 0px))' }}
      >
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10"
          aria-label="Tutup"
          autoFocus
        >
          <X className="h-5 w-5" />
        </button>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</p>
      </div>
      {error ? (
        <p className="py-16 text-center text-sm text-rose-300">{error}</p>
      ) : src ? (
        <ZoomableImage src={src} alt={title} className="flex-1" />
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-white/60" />
        </div>
      )}
    </div>,
    document.body,
  );
}

// ─── Figure (a band of a page, drawn when it scrolls near) ───────────────────

function PdfFigure({
  doc, block, onOpen,
}: {
  doc: PDFDocumentProxy;
  block: Extract<ReflowBlock, { kind: 'figure' }>;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [blank, setBlank] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let url: string | null = null;
    let cancelled = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        renderPdfRegion(doc, block.page, { top: block.top, bottom: block.bottom }, deviceWidth(el.clientWidth || 360, 2.5, 2400), true)
          .then((u) => {
            if (!u) { if (!cancelled) setBlank(true); return; }
            if (cancelled) URL.revokeObjectURL(u); else { url = u; setSrc(u); }
          })
          .catch(() => { if (!cancelled) setFailed(true); });
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); if (url) URL.revokeObjectURL(url); };
  }, [doc, block.page, block.top, block.bottom]);

  if (blank) return null;
  return (
    <figure className="my-1">
      <button
        ref={ref}
        type="button"
        onClick={onOpen}
        className="block w-full overflow-hidden rounded-xl border border-border bg-white active:opacity-90"
        aria-label={`Perbesar gambar halaman ${block.page + 1}`}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- object URL of a rendered PDF slice
          <img src={src} alt={`Gambar halaman ${block.page + 1}`} className="block h-auto w-full" />
        ) : (
          <span className="flex h-48 items-center justify-center text-muted-foreground">
            {failed ? <ImageIcon className="h-6 w-6" /> : <Loader2 className="h-5 w-5 animate-spin" />}
          </span>
        )}
      </button>
      <figcaption className="mt-1.5 text-center text-[0.75em] text-muted-foreground">
        Gambar · halaman {block.page + 1} · ketuk untuk perbesar
      </figcaption>
    </figure>
  );
}

// ─── Reader ──────────────────────────────────────────────────────────────────

export const READER_FONT_SIZES = [15, 17, 19, 22] as const;

function Indent({ level, children }: { level: number; children: React.ReactNode }) {
  return <div style={{ paddingLeft: `${Math.min(Math.max(level - 1, 0), 3) * 0.6}em` }}>{children}</div>;
}

export default function PdfReader({
  doc, blocks, fontSize, title,
}: {
  doc: PDFDocumentProxy;
  blocks: ReflowBlock[];
  fontSize: number;
  title: string;
}) {
  const [zoom, setZoom] = useState<{ page: number; region: PdfRegion | null; title: string } | null>(null);

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-16 pt-4 text-foreground" style={{ fontSize }}>
      <div className="space-y-3 break-words leading-relaxed">
        {blocks.map((b, i) => {
          const prev = blocks[i - 1];
          const pageBreak = prev && b.page > prev.page && (
            <button
              key={`p${i}`}
              type="button"
              onClick={() => setZoom({ page: b.page, region: null, title: `${title} · halaman ${b.page + 1}` })}
              className="flex w-full items-center gap-3 py-1 text-[0.7em] font-medium text-muted-foreground"
              aria-label={`Lihat halaman ${b.page + 1} asli`}
            >
              <span className="h-px flex-1 bg-border" />
              Halaman {b.page + 1}
              <span className="h-px flex-1 bg-border" />
            </button>
          );

          let body: React.ReactNode;
          switch (b.kind) {
            case 'heading':
              body = b.level === 1 ? (
                <h2 className="flex gap-2 border-b border-border pb-1.5 pt-3 text-[1.15em] font-bold leading-snug">
                  {b.marker && <span className="shrink-0 text-primary">{b.marker}</span>}
                  <span>{b.text}</span>
                </h2>
              ) : (
                <h3 className="pt-2 text-[1em] font-bold leading-snug text-primary">
                  {b.marker && <span className="mr-1.5">{b.marker}</span>}
                  {b.text}
                </h3>
              );
              break;
            case 'item':
              body = (
                <Indent level={b.level}>
                  <div className="flex gap-2">
                    <span className={cn('shrink-0 font-semibold tabular-nums', b.level <= 2 ? 'text-primary' : 'text-muted-foreground')}>
                      {b.marker}
                    </span>
                    <span className="min-w-0 flex-1">{b.text}</span>
                  </div>
                </Indent>
              );
              break;
            case 'paragraph':
              body = <p>{b.text}</p>;
              break;
            case 'table':
              body = (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full border-collapse text-left text-[0.82em] leading-snug">
                    <tbody>
                      {b.rows.map((row, r) => (
                        <tr key={r} className={cn('border-b border-border last:border-0', r === 0 && 'bg-secondary font-semibold')}>
                          {row.map((cell, c) => (
                            <td key={c} className="min-w-[5.5em] px-2.5 py-2 align-top">{cell || '–'}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
              break;
            case 'figure':
              body = (
                <PdfFigure
                  doc={doc}
                  block={b}
                  onOpen={() => setZoom({ page: b.page, region: { top: b.top, bottom: b.bottom }, title: `${title} · gambar halaman ${b.page + 1}` })}
                />
              );
              break;
          }

          return (
            <div key={i}>
              {pageBreak}
              {body}
            </div>
          );
        })}
      </div>

      {zoom && <PdfZoomViewer doc={doc} page={zoom.page} region={zoom.region} title={zoom.title} onClose={() => setZoom(null)} />}
    </div>
  );
}

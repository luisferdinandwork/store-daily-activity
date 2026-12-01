'use client';
// components/manuals/ManualPreviewOverlay.tsx
//
// Shared in-app preview overlays for Knowledge Base manuals and Product
// Knowledge attachments, used by the employee pages and the OPS admin pages so both
// surfaces render Excel/PDF files the same way instead of drifting apart.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlignLeft, ChevronLeft, Download, FileText, Loader2 } from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

import { cn } from '@/lib/utils';
import { reflowPdf, type ReflowResult } from '@/lib/pdf-reflow';
import PdfReader, { extractPdfText, PdfZoomViewer, READER_FONT_SIZES } from '@/components/manuals/PdfReader';

export type PreviewableManual = {
  title: string;
  fileUrl: string;
};

type SheetTable = { name: string; rows: string[][] };

export const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp']);
export const SHEET_EXTS = new Set(['xls', 'xlsx']);
export const PDF_EXTS = new Set(['pdf']);

/**
 * The viewers read files through our own origin (GET /api/files/document): the
 * storage bucket sends no CORS headers, so fetch()ing its URL straight from the
 * browser fails. The header's download link keeps the original URL.
 */
function viewerUrl(fileUrl: string): string {
  return /^https?:\/\//.test(fileUrl) ? `/api/files/document?url=${encodeURIComponent(fileUrl)}` : fileUrl;
}

// Excel manuals are parsed and rendered as plain HTML tables so they're
// readable in-app instead of the browser trying (and mostly failing) to
// open/preview a raw .xlsx file.
export function ExcelViewerOverlay({
  manual, onClose, label = 'Knowledge Base',
}: {
  manual: PreviewableManual;
  onClose: () => void;
  /** Small line above the title, e.g. "Product Knowledge". */
  label?: string;
}) {
  const [sheets, setSheets] = useState<SheetTable[] | null>(null);
  const [activeSheet, setActiveSheet] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const [{ read, utils }, res] = await Promise.all([
          import('xlsx'),
          fetch(viewerUrl(manual.fileUrl)),
        ]);
        if (!res.ok) throw new Error('Failed to download file');

        const buf = await res.arrayBuffer();
        const wb = read(buf, { type: 'array' });
        const parsed = wb.SheetNames.map((name) => ({
          name,
          rows: utils.sheet_to_json<unknown[]>(wb.Sheets[name], {
            header: 1,
            blankrows: false,
            defval: '',
          }).map((row) => row.map((cell) => (cell == null ? '' : String(cell)))),
        }));

        if (!cancelled) setSheets(parsed);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to open this file.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [manual.fileUrl]);

  const rows = sheets?.[activeSheet]?.rows ?? [];
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const [headerRow, ...bodyRows] = rows;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-background">
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-card/90 px-4 py-3.5 backdrop-blur">
        <button
          onClick={onClose}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-muted-foreground">{label}</p>
          <p className="truncate text-sm font-bold leading-none text-foreground">{manual.title}</p>
        </div>

        <a
          href={manual.fileUrl}
          download
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground"
        >
          <Download className="h-4 w-4" />
        </a>
      </div>

      {sheets && sheets.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto border-b border-border bg-card px-3 py-2">
          {sheets.map((s, i) => (
            <button
              key={s.name}
              onClick={() => setActiveSheet(i)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
                i === activeSheet
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-muted-foreground'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-auto p-3">
        {error ? (
          <p className="py-16 text-center text-sm font-medium text-rose-500">{error}</p>
        ) : !sheets ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : rows.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">This sheet is empty.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full border-collapse text-xs">
              {headerRow && (
                <thead className="sticky top-0 bg-secondary">
                  <tr>
                    {Array.from({ length: colCount }, (_, i) => (
                      <th
                        key={i}
                        className="whitespace-nowrap border-b border-border px-2.5 py-2 text-left font-semibold text-foreground"
                      >
                        {headerRow[i] ?? ''}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {bodyRows.map((row, ri) => (
                  <tr key={ri} className="odd:bg-card even:bg-secondary/30">
                    {Array.from({ length: colCount }, (_, ci) => (
                      <td
                        key={ci}
                        className="whitespace-nowrap border-b border-border px-2.5 py-1.5 text-foreground/90"
                      >
                        {row[ci] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// PDFs open in-app with pdf.js, two ways:
//  · "Teks" (default when the PDF has a text layer): the text rebuilt for a phone —
//    headings, numbered items, tables, paragraphs at a readable, adjustable size,
//    diagrams cut out of their page (components/manuals/PdfReader.tsx +
//    lib/pdf-reflow.ts). A scanned PDF (pictures only) has no text and skips it.
//  · "Halaman asli": every page as an image, tap one = full-screen pinch zoom.
type PdfMode = 'text' | 'pages';

const FONT_KEY = 'pdf-reader-font';

function readFontStep(): number {
  try {
    const saved = window.localStorage.getItem(FONT_KEY);
    if (saved === null) return 1;
    const n = Number(saved);
    return Number.isInteger(n) && n >= 0 && n < READER_FONT_SIZES.length ? n : 1;
  } catch {
    return 1;
  }
}

/** Every page as a fit-to-width canvas; tapping one opens it zoomable. */
function PdfPages({ doc, title, onReady }: { doc: PDFDocumentProxy; title: string; onReady: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoomPage, setZoomPage] = useState<number | null>(null);

  // Only pages near the screen hold a canvas (a 60-page scan drawn all at once is
  // ~200 MB on a phone); the rest are empty boxes of the right height.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let io: IntersectionObserver | null = null;
    const tasks = new Map<number, RenderTask>();
    container.innerHTML = '';

    (async () => {
      const width = container.clientWidth || 360;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const boxes: HTMLDivElement[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const box = document.createElement('div');
        box.className = 'relative mx-auto mb-2.5 cursor-zoom-in overflow-hidden rounded-lg bg-white shadow-sm';
        box.style.width = `${width}px`;
        box.style.height = `${(width * base.height) / base.width}px`;
        box.dataset.index = String(i - 1);
        box.setAttribute('role', 'button');
        box.setAttribute('aria-label', `Perbesar halaman ${i}`);
        box.addEventListener('click', () => setZoomPage(i - 1));
        container.appendChild(box);
        boxes.push(box);
      }
      onReady();

      const draw = async (box: HTMLDivElement) => {
        const index = Number(box.dataset.index);
        if (tasks.has(index) || box.firstChild) return;
        const page = await doc.getPage(index + 1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (width / base.width) * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.className = 'block';
        box.appendChild(canvas);
        const task = page.render({ canvas, viewport });
        tasks.set(index, task);
        try { await task.promise; } catch { /* cancelled when scrolled away */ } finally { tasks.delete(index); }
      };
      const release = (box: HTMLDivElement) => {
        const index = Number(box.dataset.index);
        tasks.get(index)?.cancel();
        const canvas = box.querySelector('canvas');
        if (canvas) { canvas.width = 0; canvas.remove(); }
      };

      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const box = e.target as HTMLDivElement;
            if (e.isIntersecting) void draw(box);
            else release(box);
          }
        },
        { root: container.closest('.overflow-auto'), rootMargin: '1500px 0px' },
      );
      boxes.forEach((b) => io?.observe(b));
    })().catch(() => { /* the overlay shows load errors; a page that fails just stays blank */ });

    return () => {
      cancelled = true;
      io?.disconnect();
      tasks.forEach((t) => t.cancel());
    };
  }, [doc, onReady]);

  return (
    <>
      <p className="mb-2 text-center text-[11px] text-muted-foreground">Ketuk halaman untuk memperbesar</p>
      <div ref={containerRef} />
      {zoomPage !== null && (
        <PdfZoomViewer
          doc={doc}
          page={zoomPage}
          region={null}
          title={`${title} · halaman ${zoomPage + 1}`}
          onClose={() => setZoomPage(null)}
        />
      )}
    </>
  );
}

export function PdfViewerOverlay({
  manual, onClose, label = 'Knowledge Base',
}: {
  manual: PreviewableManual;
  onClose: () => void;
  /** Small line above the title, e.g. "Product Knowledge". */
  label?: string;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [reflow, setReflow] = useState<ReflowResult | null>(null);
  const [mode, setMode] = useState<PdfMode>('text');
  const [pagesOpened, setPagesOpened] = useState(false);
  const [pagesReady, setPagesReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fontStep, setFontStep] = useState(1);

  useEffect(() => { setFontStep(readFontStep()); }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();

        loadingTask = pdfjs.getDocument({ url: viewerUrl(manual.fileUrl) });
        const pdfDoc: PDFDocumentProxy = await loadingTask.promise;
        if (cancelled) return;
        setDoc(pdfDoc);

        const result = reflowPdf(await extractPdfText(pdfDoc));
        if (cancelled) return;
        setReflow(result);
        // Scanned / picture-only PDF: nothing to reflow, show the pages.
        if (result.textChars < 40 * Math.min(pdfDoc.numPages, 5) || result.blocks.length === 0) {
          setMode('pages');
          setPagesOpened(true);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Gagal membuka PDF ini.');
      }
    })();

    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [manual.fileUrl]);

  const hasText = !!reflow && reflow.blocks.length > 0 && reflow.textChars >= 40 * Math.min(doc?.numPages ?? 1, 5);
  const onPagesReady = useCallback(() => setPagesReady(true), []);

  function changeMode(next: PdfMode) {
    setMode(next);
    if (next === 'pages') setPagesOpened(true);
  }

  function changeFont(delta: number) {
    setFontStep((cur) => {
      const next = Math.min(READER_FONT_SIZES.length - 1, Math.max(0, cur + delta));
      try { window.localStorage.setItem(FONT_KEY, String(next)); } catch { /* private mode */ }
      return next;
    });
  }

  const numPages = doc?.numPages ?? null;
  const loadingText = !error && mode === 'text' && (!doc || !reflow);

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-background">
      <div
        className="sticky top-0 z-10 border-b border-border bg-card/95 px-4 pb-2.5 backdrop-blur"
        style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
      >
        <div className="flex items-center gap-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground"
            aria-label="Kembali"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-muted-foreground">
              {label}{numPages ? ` · ${numPages} halaman` : ''}
            </p>
            <p className="truncate text-sm font-bold leading-tight text-foreground">{manual.title}</p>
          </div>

          <a
            href={manual.fileUrl}
            download
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground"
            aria-label="Unduh PDF"
          >
            <Download className="h-4 w-4" />
          </a>
        </div>

        {hasText && (
          <div className="mt-2.5 flex items-center gap-2">
            <div className="flex flex-1 gap-1 rounded-xl bg-secondary p-1" role="tablist">
              {([['text', 'Teks', AlignLeft], ['pages', 'Halaman asli', FileText]] as const).map(([value, text, Icon]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={mode === value}
                  onClick={() => changeMode(value)}
                  className={cn(
                    'flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-all',
                    mode === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {text}
                </button>
              ))}
            </div>
            {mode === 'text' && (
              <div className="flex shrink-0 items-center rounded-xl bg-secondary p-1">
                <button
                  type="button"
                  onClick={() => changeFont(-1)}
                  disabled={fontStep === 0}
                  className="flex h-7 w-8 items-center justify-center rounded-lg text-xs font-bold text-muted-foreground disabled:opacity-30"
                  aria-label="Perkecil tulisan"
                >
                  A−
                </button>
                <button
                  type="button"
                  onClick={() => changeFont(1)}
                  disabled={fontStep === READER_FONT_SIZES.length - 1}
                  className="flex h-7 w-8 items-center justify-center rounded-lg text-sm font-bold text-muted-foreground disabled:opacity-30"
                  aria-label="Perbesar tulisan"
                >
                  A+
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="relative flex-1 overflow-auto">
        {error ? (
          <p className="px-6 py-16 text-center text-sm font-medium text-rose-500">{error}</p>
        ) : (
          <>
            {loadingText && (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
                Menyiapkan tampilan teks…
              </div>
            )}

            {mode === 'text' && doc && reflow && hasText && (
              <PdfReader doc={doc} blocks={reflow.blocks} fontSize={READER_FONT_SIZES[fontStep]} title={manual.title} />
            )}

            {doc && pagesOpened && (
              <div className={cn('bg-secondary/40 p-3 pb-16', mode !== 'pages' && 'hidden')}>
                {reflow && !hasText && (
                  <p className="mb-2 rounded-xl bg-card px-3 py-2 text-center text-[11px] text-muted-foreground">
                    PDF ini berupa gambar (hasil scan), jadi tampil sebagai halaman.
                  </p>
                )}
                {!pagesReady && (
                  <div className="flex items-center justify-center py-16">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  </div>
                )}
                <PdfPages doc={doc} title={manual.title} onReady={onPagesReady} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

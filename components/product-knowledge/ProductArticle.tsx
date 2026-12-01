'use client';
// components/product-knowledge/ProductArticle.tsx
//
// One Product Knowledge article as the staff app shows it — phone first: a
// swipeable photo gallery (tap = full-screen viewer with zoom), title + brand /
// category chips, the text (blank lines = paragraphs, "-" lines = a list, "#"
// lines = a heading — never HTML), and the attachments (PDF / Excel open in the
// in-app viewers, other files in a new tab). Used by /employee/product-knowledge/[id]
// AND by the Ops editor's phone preview, so Ops sees exactly what staff will see.

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft, ChevronRight, ExternalLink, FileSpreadsheet, FileText, Image as ImageIcon,
  ImageOff, Paperclip, X,
} from 'lucide-react';

import { cn } from '@/lib/utils';
import {
  descriptionBlocks, isNewArticle, type PkAttachment, type ProductKnowledgeItem,
} from '@/lib/product-knowledge';
import {
  ExcelViewerOverlay, IMAGE_EXTS, PDF_EXTS, PdfViewerOverlay, SHEET_EXTS,
} from '@/components/manuals/ManualPreviewOverlay';
import { ZoomableImage } from '@/components/shared/ZoomableImage';

export type ArticleData = Pick<
  ProductKnowledgeItem,
  'title' | 'brand' | 'category' | 'description' | 'images' | 'attachments' | 'createdAt' | 'updatedAt'
>;

const LABEL = 'Product Knowledge';

export function fmtArticleDate(iso: string) {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' })
    : '';
}

export function attachmentLook(fileType: string) {
  const ext = fileType.toLowerCase();
  if (IMAGE_EXTS.has(ext)) return { Icon: ImageIcon, color: 'text-sky-600', bg: 'bg-sky-50' };
  if (SHEET_EXTS.has(ext)) return { Icon: FileSpreadsheet, color: 'text-emerald-600', bg: 'bg-emerald-50' };
  return { Icon: FileText, color: 'text-rose-600', bg: 'bg-rose-50' };
}

// ─── Gallery ──────────────────────────────────────────────────────────────────

function Gallery({ images, title, onOpen }: { images: string[]; title: string; onOpen: (i: number) => void }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [broken, setBroken] = useState<Set<string>>(() => new Set());

  const onScroll = () => {
    const el = trackRef.current;
    if (!el || !el.clientWidth) return;
    setIndex(Math.min(images.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth))));
  };

  const goTo = (i: number) => {
    const el = trackRef.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-white">
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {images.map((url, i) => (
          <button
            key={url}
            type="button"
            onClick={() => onOpen(i)}
            className="relative aspect-[4/3] w-full shrink-0 snap-center"
            aria-label={`Lihat foto ${i + 1} dari ${images.length}`}
          >
            {broken.has(url) ? (
              <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-secondary text-xs text-muted-foreground">
                <ImageOff className="h-6 w-6" /> Foto tidak bisa dimuat
              </span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- storage URLs, sizes unknown
              <img
                src={url}
                alt={`${title} — foto ${i + 1}`}
                loading={i === 0 ? 'eager' : 'lazy'}
                draggable={false}
                onError={() => setBroken((b) => new Set(b).add(url))}
                className="h-full w-full object-contain"
              />
            )}
          </button>
        ))}
      </div>

      {images.length > 1 && (
        <>
          <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
            {index + 1}/{images.length}
          </span>
          <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
            {images.map((url, i) => (
              <button
                key={url}
                type="button"
                onClick={() => goTo(i)}
                aria-label={`Foto ${i + 1}`}
                className={cn(
                  'h-1.5 rounded-full shadow-sm transition-all',
                  i === index ? 'w-4 bg-primary' : 'w-1.5 bg-black/25',
                )}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Full-screen viewer ───────────────────────────────────────────────────────

function PhotoViewer({
  images, index, onIndexChange, onClose, title,
}: {
  images: string[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
  title: string;
}) {
  const count = images.length;
  const go = useCallback(
    (dir: number) => { if (count > 1) onIndexChange((index + dir + count) % count); },
    [count, index, onIndexChange],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prev;
    };
  }, [go, onClose]);

  if (typeof document === 'undefined') return null;
  const url = images[index];

  return createPortal(
    <div className="fixed inset-0 z-[100] flex flex-col bg-black" role="dialog" aria-modal="true" aria-label={title}>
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
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          {count > 1 && <p className="text-xs tabular-nums text-white/60">{index + 1} / {count}</p>}
        </div>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10"
          aria-label="Buka foto asli"
        >
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <ZoomableImage key={url} src={url} alt={`${title} — foto ${index + 1}`} className="flex-1" />
        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(-1)}
              className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white"
              aria-label="Foto sebelumnya"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white"
              aria-label="Foto berikutnya"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}
      </div>

      {count > 1 && (
        <div
          className="flex gap-2 overflow-x-auto px-3 pt-2 [scrollbar-width:none]"
          style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }}
        >
          {images.map((u, i) => (
            <button
              key={u}
              type="button"
              onClick={() => onIndexChange(i)}
              className={cn(
                'h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 bg-white',
                i === index ? 'border-primary' : 'border-transparent opacity-60',
              )}
              aria-label={`Foto ${i + 1}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- thumbnails of storage URLs */}
              <img src={u} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}

// ─── Text ─────────────────────────────────────────────────────────────────────

export function ArticleText({ text }: { text: string }) {
  const blocks = descriptionBlocks(text);
  if (!blocks.length) return null;
  return (
    <div className="space-y-3 break-words text-[15px] leading-relaxed text-foreground">
      {blocks.map((b, i) =>
        b.kind === 'heading' ? (
          <h3 key={i} className="pt-1 text-sm font-bold uppercase tracking-wide text-primary">{b.text}</h3>
        ) : b.kind === 'list' ? (
          <ul key={i} className="space-y-1.5">
            {b.items.map((it, j) => (
              <li key={j} className="flex gap-2.5">
                <span className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                <span className="min-w-0 flex-1">{it}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p key={i} className="whitespace-pre-line">{b.text}</p>
        ),
      )}
    </div>
  );
}

// ─── Article ──────────────────────────────────────────────────────────────────

export default function ProductArticle({ item }: { item: ArticleData }) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [sheet, setSheet] = useState<PkAttachment | null>(null);
  const [pdf, setPdf] = useState<PkAttachment | null>(null);
  const [imageAttachment, setImageAttachment] = useState<PkAttachment | null>(null);

  function openAttachment(a: PkAttachment) {
    const ext = a.fileType.toLowerCase();
    if (PDF_EXTS.has(ext)) setPdf(a);
    else if (SHEET_EXTS.has(ext)) setSheet(a);
    else if (IMAGE_EXTS.has(ext)) setImageAttachment(a);
    else window.open(a.url, '_blank', 'noopener,noreferrer');
  }

  const isNew = isNewArticle(item.createdAt);
  const edited = fmtArticleDate(item.updatedAt);

  return (
    <article className="space-y-4">
      {item.images.length > 0 && (
        <Gallery images={item.images} title={item.title} onOpen={setViewerIndex} />
      )}

      <header className="space-y-2">
        {(item.brand || item.category || isNew) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {isNew && (
              <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-bold text-green-700">Baru</span>
            )}
            {item.brand && (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{item.brand}</span>
            )}
            {item.category && (
              <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{item.category}</span>
            )}
          </div>
        )}
        <h1 className="break-words text-xl font-bold leading-snug text-foreground">{item.title || 'Judul artikel'}</h1>
        {edited && <p className="text-xs text-muted-foreground">Diperbarui {edited}</p>}
      </header>

      <ArticleText text={item.description} />

      {item.attachments.length > 0 && (
        <section>
          <p className="mb-2 flex items-center gap-1.5 px-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            <Paperclip className="h-3.5 w-3.5" /> Lampiran
          </p>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {item.attachments.map((a) => {
              const { Icon, color, bg } = attachmentLook(a.fileType);
              return (
                <button
                  key={a.url}
                  type="button"
                  onClick={() => openAttachment(a)}
                  className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition active:bg-secondary"
                >
                  <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', bg)}>
                    <Icon className={cn('h-5 w-5', color)} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{a.name}</span>
                    <span className="block text-[11px] font-medium uppercase text-muted-foreground">{a.fileType}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {viewerIndex !== null && (
        <PhotoViewer
          images={item.images}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          title={item.title}
        />
      )}
      {imageAttachment && (
        <PhotoViewer
          images={[imageAttachment.url]}
          index={0}
          onIndexChange={() => {}}
          onClose={() => setImageAttachment(null)}
          title={imageAttachment.name}
        />
      )}
      {sheet && (
        <ExcelViewerOverlay manual={{ title: sheet.name, fileUrl: sheet.url }} label={LABEL} onClose={() => setSheet(null)} />
      )}
      {pdf && (
        <PdfViewerOverlay manual={{ title: pdf.name, fileUrl: pdf.url }} label={LABEL} onClose={() => setPdf(null)} />
      )}
    </article>
  );
}

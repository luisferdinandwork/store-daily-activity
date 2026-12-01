// lib/product-knowledge.ts
//
// Product Knowledge — product articles Ops (HO + Area) / IT write in
// /ops/product-knowledge and every employee reads in the staff app
// (/employee/product-knowledge). Client-safe: limits, shapes, validation and the
// pure view helpers shared by the Ops editor, its phone preview and the staff app.
// DB side: lib/db/utils/product-knowledge.ts. Table: product_knowledge (migration 0054).

export const PK_TITLE_MAX = 120;
export const PK_BRAND_MAX = 60;
export const PK_CATEGORY_MAX = 60;
export const PK_DESCRIPTION_MAX = 5000;
export const PK_IMAGE_MAX = 10;
export const PK_ATTACHMENT_MAX = 5;
export const PK_ATTACHMENT_NAME_MAX = 120;
/** Upload limits (the browser shrinks photos first, see lib/image-compress.ts). */
export const PK_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const PK_FILE_MAX_BYTES = 15 * 1024 * 1024;
/** An article stays "Baru" for the staff this many days after it was published. */
export const PK_NEW_DAYS = 7;

export type PkAttachment = {
  url: string;
  /** What the staff app shows, e.g. "Size chart.pdf". */
  name: string;
  /** Extension: pdf / xlsx / docx / jpg … */
  fileType: string;
};

/** One article as the APIs send it. */
export type ProductKnowledgeItem = {
  id: number;
  title: string;
  brand: string | null;
  category: string | null;
  description: string;
  /** The first one is the cover. */
  images: string[];
  attachments: PkAttachment[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
  updatedByName: string | null;
};

export type ProductKnowledgeInput = {
  title: string;
  brand: string | null;
  category: string | null;
  description: string;
  images: string[];
  attachments: PkAttachment[];
  isActive: boolean;
};

const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max + 1) : '';

/** Collapses runs of spaces in one-line fields so "Nike   Running" groups with "Nike Running". */
const oneLine = (v: unknown, max: number): string => clean(v, max).replace(/\s+/g, ' ');

/**
 * Validates what the Ops editor sends. `isAllowedUrl` is the server's
 * `isStorageUrl` — only files uploaded to our own bucket may be referenced.
 */
export function validateProductKnowledgeInput(
  raw: unknown,
  isAllowedUrl: (url: string) => boolean,
): { ok: true; value: ProductKnowledgeInput } | { ok: false; error: string } {
  const body = (raw ?? {}) as Record<string, unknown>;

  const title = oneLine(body.title, PK_TITLE_MAX);
  if (title.length < 2) return { ok: false, error: 'Judul wajib diisi (min. 2 karakter).' };
  if (title.length > PK_TITLE_MAX) return { ok: false, error: `Judul maksimal ${PK_TITLE_MAX} karakter.` };

  const brand = oneLine(body.brand, PK_BRAND_MAX);
  if (brand.length > PK_BRAND_MAX) return { ok: false, error: `Brand maksimal ${PK_BRAND_MAX} karakter.` };

  const category = oneLine(body.category, PK_CATEGORY_MAX);
  if (category.length > PK_CATEGORY_MAX) return { ok: false, error: `Kategori maksimal ${PK_CATEGORY_MAX} karakter.` };

  const description = clean(body.description, PK_DESCRIPTION_MAX);
  if (description.length > PK_DESCRIPTION_MAX) {
    return { ok: false, error: `Isi artikel maksimal ${PK_DESCRIPTION_MAX} karakter.` };
  }

  const rawImages = Array.isArray(body.images) ? body.images : [];
  const images = [...new Set(rawImages.filter((u): u is string => typeof u === 'string' && u.length > 0))];
  if (images.length > PK_IMAGE_MAX) return { ok: false, error: `Maksimal ${PK_IMAGE_MAX} foto.` };
  if (images.some((u) => !isAllowedUrl(u))) return { ok: false, error: 'Foto tidak valid — unggah ulang fotonya.' };

  const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
  const attachments: PkAttachment[] = [];
  for (const a of rawAttachments) {
    const item = (a ?? {}) as Record<string, unknown>;
    const url = typeof item.url === 'string' ? item.url : '';
    const fileType = typeof item.fileType === 'string' ? item.fileType.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) : '';
    if (!url || !fileType || !isAllowedUrl(url)) return { ok: false, error: 'Lampiran tidak valid — unggah ulang filenya.' };
    const name = oneLine(item.name, PK_ATTACHMENT_NAME_MAX).slice(0, PK_ATTACHMENT_NAME_MAX) || `Lampiran.${fileType}`;
    if (!attachments.some((x) => x.url === url)) attachments.push({ url, name, fileType });
  }
  if (attachments.length > PK_ATTACHMENT_MAX) return { ok: false, error: `Maksimal ${PK_ATTACHMENT_MAX} lampiran.` };

  if (!description && images.length === 0 && attachments.length === 0) {
    return { ok: false, error: 'Isi artikel, foto, atau lampiran — minimal salah satu.' };
  }

  return {
    ok: true,
    value: {
      title,
      brand: brand || null,
      category: category || null,
      description,
      images,
      attachments,
      isActive: body.isActive !== false,
    },
  };
}

// ─── View helpers (Ops list, phone preview, staff app) ───────────────────────

export function isNewArticle(createdAt: string, now: Date = new Date()): boolean {
  const t = new Date(createdAt).getTime();
  return Number.isFinite(t) && now.getTime() - t < PK_NEW_DAYS * 24 * 60 * 60 * 1000;
}

/** Case-insensitive search over title, brand, category, text and file names. */
export function matchesProductSearch(item: Pick<ProductKnowledgeItem, 'title' | 'brand' | 'category' | 'description' | 'attachments'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [item.title, item.brand ?? '', item.category ?? '', item.description, ...item.attachments.map((a) => a.name)]
    .join('\n')
    .toLowerCase();
  return q.split(/\s+/).every((word) => hay.includes(word));
}

/** Distinct categories in the order of first appearance, for the filter chips. */
export function categoriesOf(items: Pick<ProductKnowledgeItem, 'category'>[]): string[] {
  const seen = new Map<string, string>();
  for (const it of items) {
    const c = it.category?.trim();
    if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'id'));
}

export type DescriptionBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'heading'; text: string };

const BULLET = /^\s*(?:[-•*]|\d+[.)])\s+/;
const HEADING = /^\s*#{1,3}\s+/;

/**
 * Plain text → blocks for the article view: blank lines split paragraphs, lines
 * starting with "-", "•", "*" or "1." become a list, a line starting with "#"
 * becomes a small heading. Nothing else is interpreted (no HTML), so whatever
 * Ops types shows up as text.
 */
export function descriptionBlocks(text: string): DescriptionBlock[] {
  const blocks: DescriptionBlock[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flushPara = () => { if (para.length) { blocks.push({ kind: 'paragraph', text: para.join('\n') }); para = []; } };
  const flushList = () => { if (list.length) { blocks.push({ kind: 'list', items: list }); list = []; } };

  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (HEADING.test(line)) { flushPara(); flushList(); blocks.push({ kind: 'heading', text: line.replace(HEADING, '').trim() }); continue; }
    if (BULLET.test(line)) { flushPara(); list.push(line.replace(BULLET, '').trim()); continue; }
    flushList();
    para.push(line.trim());
  }
  flushPara();
  flushList();
  return blocks;
}

/** "Nike · Sepatu Lari" — the small line under a title. */
export function productMetaLine(item: Pick<ProductKnowledgeItem, 'brand' | 'category'>): string {
  return [item.brand, item.category].filter(Boolean).join(' · ');
}

'use client';
// app/ops/product-knowledge/[id]/page.tsx — every Ops user (HO and Area) + IT.
//
// Product Knowledge editor (`new` or an article id): the form on the left, and on
// the right a phone-sized preview drawn with the SAME component the staff app uses
// (components/product-knowledge/ProductArticle.tsx), so Ops sees exactly what staff
// will read. Below `lg` the two are tabs. Photos are shrunk in the browser
// (lib/image-compress.ts) and uploaded one by one to /api/ops/product-knowledge/upload;
// the article only references them once Simpan is pressed.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, ArrowRight, ChevronLeft, Eye, EyeOff, ImagePlus, Loader2, PackageSearch,
  Paperclip, Save, Star, Trash2, X,
} from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/lib/utils';
import { compressImageFile } from '@/lib/image-compress';
import {
  PK_ATTACHMENT_MAX, PK_BRAND_MAX, PK_CATEGORY_MAX, PK_DESCRIPTION_MAX, PK_IMAGE_MAX, PK_TITLE_MAX,
  type PkAttachment, type ProductKnowledgeItem,
} from '@/lib/product-knowledge';
import OpsPageHeader from '@/components/ops/layout/OpsPageHeader';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { Switch } from '@/components/ui/switch';
import ProductArticle, { attachmentLook, fmtArticleDate } from '@/components/product-knowledge/ProductArticle';

type Form = {
  title: string;
  brand: string;
  category: string;
  description: string;
  images: string[];
  attachments: PkAttachment[];
  isActive: boolean;
};

const EMPTY: Form = { title: '', brand: '', category: '', description: '', images: [], attachments: [], isActive: true };

const fieldClass =
  'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-base md:text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100';

function toForm(it: ProductKnowledgeItem): Form {
  return {
    title: it.title,
    brand: it.brand ?? '',
    category: it.category ?? '',
    description: it.description,
    images: it.images,
    attachments: it.attachments,
    isActive: it.isActive,
  };
}

function Label({ children, meta }: { children: React.ReactNode; meta?: React.ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <span className="text-xs font-bold text-slate-700">{children}</span>
      {meta != null && <span className="text-[11px] tabular-nums text-slate-400">{meta}</span>}
    </div>
  );
}

function Card({ title, meta, children }: { title: string; meta?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">{title}</h2>
        {meta != null && <span className="text-[11px] text-slate-400">{meta}</span>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

async function uploadOne(file: File, kind: 'image' | 'file') {
  const form = new FormData();
  form.append('file', file);
  form.append('kind', kind);
  const res = await fetch('/api/ops/product-knowledge/upload', { method: 'POST', body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.success) throw new Error(json.error ?? `Gagal mengunggah ${file.name}`);
  return json as { url: string; fileType: string; name: string };
}

// ─── Phone preview ────────────────────────────────────────────────────────────

function PhonePreview({ form, createdAt, updatedAt }: { form: Form; createdAt: string; updatedAt: string }) {
  const empty = !form.title.trim() && !form.description.trim() && form.images.length === 0 && form.attachments.length === 0;
  return (
    <div className="mx-auto w-full max-w-[390px]">
      <div className="overflow-hidden rounded-[2.25rem] border-[10px] border-slate-900 bg-slate-900 shadow-xl">
        {/* App bar, as EmployeeAppBar draws it for a sub-page */}
        <div className="flex items-center gap-2 bg-primary px-3 py-3 text-primary-foreground">
          <ChevronLeft className="h-5 w-5 shrink-0" />
          <p className="truncate text-sm font-bold">Product Knowledge</p>
        </div>
        <div className="h-[640px] overflow-y-auto bg-background px-4 pb-8 pt-4">
          {empty ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground">
              <PackageSearch className="h-8 w-8 text-primary/50" />
              Isi formulir untuk melihat tampilannya di HP karyawan.
            </div>
          ) : (
            <ProductArticle
              item={{
                title: form.title.trim(),
                brand: form.brand.trim() || null,
                category: form.category.trim() || null,
                description: form.description,
                images: form.images,
                attachments: form.attachments,
                createdAt,
                updatedAt,
              }}
            />
          )}
        </div>
      </div>
      <p className="mt-2 text-center text-[11px] text-slate-400">Pratinjau — seperti yang dilihat karyawan di HP</p>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ProductKnowledgeEditorPage() {
  const { id: rawId } = useParams<{ id: string }>();
  const router = useRouter();
  const isNew = rawId === 'new';
  const articleId = isNew ? null : Number(rawId);

  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [all, setAll] = useState<ProductKnowledgeItem[]>([]);
  const [original, setOriginal] = useState<ProductKnowledgeItem | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saved, setSaved] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploadingImages, setUploadingImages] = useState(0);
  const [uploadingFiles, setUploadingFiles] = useState(0);
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const imageInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [now] = useState(() => new Date().toISOString());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ops/product-knowledge', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Gagal memuat');
      const items = json.items as ProductKnowledgeItem[];
      setAll(items);
      if (articleId !== null) {
        const found = items.find((it) => it.id === articleId) ?? null;
        setOriginal(found);
        setMissing(!found);
        if (found) { setForm(toForm(found)); setSaved(toForm(found)); }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal memuat');
    } finally {
      setLoading(false);
    }
  }, [articleId]);

  useEffect(() => { void load(); }, [load]);

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const uploading = uploadingImages + uploadingFiles > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const suggestions = useMemo(() => {
    const uniq = (vals: (string | null)[]) =>
      [...new Map(vals.filter((v): v is string => !!v?.trim()).map((v) => [v.toLowerCase(), v])).values()].sort((a, b) => a.localeCompare(b, 'id'));
    return { brands: uniq(all.map((it) => it.brand)), categories: uniq(all.map((it) => it.category)) };
  }, [all]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function addImages(files: FileList | null) {
    if (!files?.length) return;
    const room = PK_IMAGE_MAX - form.images.length - uploadingImages;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > list.length) toast.warning(`Maksimal ${PK_IMAGE_MAX} foto per artikel.`);
    for (const file of list) {
      setUploadingImages((n) => n + 1);
      try {
        const small = await compressImageFile(file);
        const { url } = await uploadOne(small, 'image');
        setForm((f) => ({ ...f, images: [...f.images, url] }));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Gagal mengunggah foto');
      } finally {
        setUploadingImages((n) => n - 1);
      }
    }
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const room = PK_ATTACHMENT_MAX - form.attachments.length - uploadingFiles;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > list.length) toast.warning(`Maksimal ${PK_ATTACHMENT_MAX} lampiran per artikel.`);
    for (const file of list) {
      setUploadingFiles((n) => n + 1);
      try {
        const up = await uploadOne(file, 'file');
        const name = file.name.replace(/\.[^.]+$/, '') || up.name;
        setForm((f) => ({ ...f, attachments: [...f.attachments, { url: up.url, fileType: up.fileType, name }] }));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Gagal mengunggah lampiran');
      } finally {
        setUploadingFiles((n) => n - 1);
      }
    }
  }

  function moveImage(from: number, to: number) {
    setForm((f) => {
      if (to < 0 || to >= f.images.length) return f;
      const images = [...f.images];
      const [x] = images.splice(from, 1);
      images.splice(to, 0, x);
      return { ...f, images };
    });
  }

  async function save() {
    if (form.title.trim().length < 2) { toast.error('Judul wajib diisi.'); setTab('edit'); return; }
    if (!form.description.trim() && !form.images.length && !form.attachments.length) {
      toast.error('Isi artikel, foto, atau lampiran — minimal salah satu.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(isNew ? '/api/ops/product-knowledge' : `/api/ops/product-knowledge/${articleId}`, {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Gagal menyimpan');
      const item = json.item as ProductKnowledgeItem;
      setOriginal(item);
      setForm(toForm(item));
      setSaved(toForm(item));
      toast.success(isNew ? 'Artikel dibuat' : 'Artikel disimpan');
      if (isNew) router.replace(`/ops/product-knowledge/${item.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menyimpan');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!articleId) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/ops/product-knowledge/${articleId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Gagal menghapus');
      toast.success('Artikel dihapus');
      setSaved(form); // nothing left to warn about
      router.push('/ops/product-knowledge');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal menghapus');
      setDeleting(false);
    }
  }

  function back() {
    if (dirty && !confirm('Perubahan belum disimpan. Tinggalkan halaman ini?')) return;
    router.push('/ops/product-knowledge');
  }

  if (!loading && missing) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-3 bg-slate-50 p-8 text-center">
        <PackageSearch className="h-10 w-10 text-slate-300" />
        <p className="text-sm font-bold text-slate-800">Artikel tidak ditemukan</p>
        <button type="button" onClick={() => router.push('/ops/product-knowledge')} className="text-sm font-semibold text-indigo-600">
          Kembali ke Product Knowledge
        </button>
      </div>
    );
  }

  const saveButton = (
    <button
      type="button"
      onClick={() => void save()}
      disabled={saving || uploading || loading || (!dirty && !isNew)}
      className="flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
    >
      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
      {isNew ? 'Simpan artikel' : dirty ? 'Simpan perubahan' : 'Tersimpan'}
    </button>
  );

  return (
    <div className="min-h-full bg-slate-50">
      <OpsPageHeader
        scope="OPS · Product Knowledge"
        title={isNew ? 'Artikel baru' : original?.title ?? 'Artikel'}
        subtitle={
          isNew
            ? 'Tulis info produk untuk karyawan toko'
            : original
              ? `Diperbarui ${fmtArticleDate(original.updatedAt)} oleh ${original.updatedByName ?? original.createdByName ?? '—'}`
              : undefined
        }
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={back}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              <ChevronLeft className="h-4 w-4" /> Daftar
            </button>
            {saveButton}
          </div>
        }
      />

      <div className="p-3 sm:p-6 lg:p-8">
        {/* Phone / tablet: form and preview as tabs */}
        <div className="mb-3 flex gap-1 rounded-xl bg-slate-200/60 p-1 lg:hidden">
          {(['edit', 'preview'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                'flex-1 rounded-lg py-2 text-xs font-bold transition',
                tab === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500',
              )}
            >
              {t === 'edit' ? 'Edit' : 'Pratinjau HP'}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
            <div className="space-y-4">
              {[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-slate-200/60" />)}
            </div>
            <div className="hidden h-[700px] animate-pulse rounded-[2.25rem] bg-slate-200/60 lg:block" />
          </div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
            <div className={cn('space-y-4', tab === 'preview' && 'hidden lg:block')}>
              <Card title="Info produk">
                <div>
                  <Label meta={`${form.title.length}/${PK_TITLE_MAX}`}>Judul *</Label>
                  <input
                    value={form.title}
                    maxLength={PK_TITLE_MAX}
                    onChange={(e) => set('title', e.target.value)}
                    placeholder="mis. Nike Pegasus 41 — sepatu lari harian"
                    className={fieldClass}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label>Brand</Label>
                    <input
                      value={form.brand}
                      maxLength={PK_BRAND_MAX}
                      list="pk-brands"
                      onChange={(e) => set('brand', e.target.value)}
                      placeholder="mis. Nike"
                      className={fieldClass}
                    />
                    <datalist id="pk-brands">{suggestions.brands.map((b) => <option key={b} value={b} />)}</datalist>
                  </div>
                  <div>
                    <Label>Kategori</Label>
                    <input
                      value={form.category}
                      maxLength={PK_CATEGORY_MAX}
                      list="pk-categories"
                      onChange={(e) => set('category', e.target.value)}
                      placeholder="mis. Sepatu Lari"
                      className={fieldClass}
                    />
                    <datalist id="pk-categories">{suggestions.categories.map((c) => <option key={c} value={c} />)}</datalist>
                  </div>
                </div>
                <p className="-mt-2 text-[11px] text-slate-400">
                  Kategori jadi filter di aplikasi karyawan — pakai nama yang sama untuk produk sejenis.
                </p>
              </Card>

              <Card title="Isi artikel" meta={`${form.description.length.toLocaleString('id-ID')}/${PK_DESCRIPTION_MAX.toLocaleString('id-ID')}`}>
                <textarea
                  value={form.description}
                  maxLength={PK_DESCRIPTION_MAX}
                  onChange={(e) => set('description', e.target.value)}
                  rows={14}
                  placeholder={'Tulis keunggulan, bahan, cara merawat, tips menjual…\n\n# Keunggulan\n- Bantalan ReactX lebih empuk\n- Upper mesh ringan dan adem\n\n# Tips menjual\nTawarkan ke pelanggan yang lari 5–10 km per minggu.'}
                  className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-base leading-relaxed md:text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />
                <div className="-mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                  <span>Baris kosong = paragraf baru</span>
                  <span><code className="rounded bg-slate-100 px-1 font-bold">-</code> di awal baris = daftar</span>
                  <span><code className="rounded bg-slate-100 px-1 font-bold">#</code> di awal baris = subjudul</span>
                </div>
              </Card>

              <Card title="Foto produk" meta={`${form.images.length}/${PK_IMAGE_MAX} · foto pertama = sampul`}>
                <input
                  ref={imageInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => { void addImages(e.target.files); e.target.value = ''; }}
                />
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-5">
                  {form.images.map((url, i) => (
                    <div key={url} className="group relative aspect-square overflow-hidden rounded-xl border border-slate-200 bg-white">
                      {/* eslint-disable-next-line @next/next/no-img-element -- storage URLs */}
                      <img src={url} alt={`Foto ${i + 1}`} className="h-full w-full object-contain" />
                      {i === 0 && (
                        <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          <Star className="h-2.5 w-2.5" /> Sampul
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => set('images', form.images.filter((u) => u !== url))}
                        className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
                        aria-label="Hapus foto"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                      {form.images.length > 1 && (
                        <div className="absolute inset-x-1.5 bottom-1.5 flex justify-between">
                          <button
                            type="button"
                            disabled={i === 0}
                            onClick={() => moveImage(i, i - 1)}
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white disabled:opacity-0"
                            aria-label="Geser ke kiri"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                          </button>
                          {i !== 0 && (
                            <button
                              type="button"
                              onClick={() => moveImage(i, 0)}
                              className="h-7 rounded-full bg-black/60 px-2 text-[10px] font-bold text-white"
                            >
                              Jadikan sampul
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={i === form.images.length - 1}
                            onClick={() => moveImage(i, i + 1)}
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white disabled:opacity-0"
                            aria-label="Geser ke kanan"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {Array.from({ length: uploadingImages }, (_, i) => (
                    <div key={`up-${i}`} className="flex aspect-square items-center justify-center rounded-xl border border-dashed border-indigo-200 bg-indigo-50/50">
                      <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
                    </div>
                  ))}
                  {form.images.length + uploadingImages < PK_IMAGE_MAX && (
                    <button
                      type="button"
                      onClick={() => imageInput.current?.click()}
                      className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-200 text-xs font-bold text-slate-500 transition hover:border-indigo-300 hover:bg-indigo-50/40 hover:text-indigo-600"
                    >
                      <ImagePlus className="h-5 w-5" /> Tambah foto
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-400">JPG / PNG / WebP. Foto besar otomatis diperkecil sebelum diunggah.</p>
              </Card>

              <Card title="Lampiran" meta={`${form.attachments.length}/${PK_ATTACHMENT_MAX} · PDF, Excel, Word, gambar`}>
                <input
                  ref={fileInput}
                  type="file"
                  accept="application/pdf,.doc,.docx,.xls,.xlsx,image/jpeg,image/png,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }}
                />
                {form.attachments.length > 0 && (
                  <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                    {form.attachments.map((a, i) => {
                      const { Icon, color, bg } = attachmentLook(a.fileType);
                      return (
                        <li key={a.url} className="flex items-center gap-3 bg-white px-3 py-2.5">
                          <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', bg)}>
                            <Icon className={cn('h-4 w-4', color)} />
                          </span>
                          <input
                            value={a.name}
                            maxLength={120}
                            onChange={(e) => set('attachments', form.attachments.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                            aria-label="Nama lampiran"
                            className="h-9 min-w-0 flex-1 rounded-lg border border-transparent px-2 text-base font-semibold text-slate-800 hover:border-slate-200 focus:border-indigo-400 focus:outline-none md:text-sm"
                          />
                          <span className="shrink-0 text-[10px] font-bold uppercase text-slate-400">{a.fileType}</span>
                          <a href={a.url} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs font-semibold text-indigo-600 hover:underline">
                            Buka
                          </a>
                          <button
                            type="button"
                            onClick={() => set('attachments', form.attachments.filter((_, j) => j !== i))}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-500"
                            aria-label="Hapus lampiran"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {uploadingFiles > 0 && (
                  <p className="flex items-center gap-2 text-xs text-indigo-600">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Mengunggah {uploadingFiles} file…
                  </p>
                )}
                {form.attachments.length + uploadingFiles < PK_ATTACHMENT_MAX && (
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-200 py-3 text-xs font-bold text-slate-500 transition hover:border-indigo-300 hover:bg-indigo-50/40 hover:text-indigo-600"
                  >
                    <Paperclip className="h-4 w-4" /> Tambah lampiran (mis. size chart, katalog)
                  </button>
                )}
                <p className="text-[11px] text-slate-400">Maks. 15 MB per file. PDF dan Excel dibuka langsung di aplikasi karyawan.</p>
              </Card>

              <Card title="Tampilan">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="flex items-center gap-2.5">
                    {form.isActive ? <Eye className="h-4 w-4 text-emerald-600" /> : <EyeOff className="h-4 w-4 text-slate-400" />}
                    <span>
                      <span className="block text-sm font-semibold text-slate-800">
                        {form.isActive ? 'Tampil untuk semua karyawan' : 'Disembunyikan dari karyawan'}
                      </span>
                      <span className="block text-xs text-slate-500">Matikan untuk menyimpan sebagai draft.</span>
                    </span>
                  </span>
                  <Switch checked={form.isActive} onCheckedChange={(v) => set('isActive', v)} />
                </label>
              </Card>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {!isNew ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" /> Hapus artikel
                  </button>
                ) : <span />}
                <div className="flex items-center gap-2">
                  {uploading && <span className="text-xs text-slate-400">Tunggu unggahan selesai…</span>}
                  {saveButton}
                </div>
              </div>
            </div>

            <div className={cn('lg:sticky lg:top-6', tab === 'edit' && 'hidden lg:block')}>
              <PhonePreview form={form} createdAt={original?.createdAt ?? now} updatedAt={original?.updatedAt ?? now} />
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Hapus artikel ini?"
        description="Karyawan tidak akan melihatnya lagi, dan foto serta lampirannya ikut dihapus. Tidak bisa dibatalkan — pilih Sembunyikan jika hanya ingin menariknya sementara."
        confirmLabel="Hapus"
        tone="danger"
        icon={Trash2}
        busy={deleting}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

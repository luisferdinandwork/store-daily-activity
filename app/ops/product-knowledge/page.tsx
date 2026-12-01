'use client';
// app/ops/product-knowledge/page.tsx — every Ops user (HO and Area) + IT.
//
// Product Knowledge admin: the product articles staff read in the employee app's
// "More" menu (Knowledge ▸ Product Knowledge). One list row per article; a row opens
// the editor (/ops/product-knowledge/<id>) with a phone preview beside the form.
// The eye button shows / hides an article for staff without opening it.
// API: /api/ops/product-knowledge*. Rules: lib/product-knowledge.ts.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Images, Loader2, PackageSearch, Paperclip, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/lib/utils';
import {
  categoriesOf, isNewArticle, matchesProductSearch, productMetaLine, type ProductKnowledgeItem,
} from '@/lib/product-knowledge';
import OpsPageHeader from '@/components/ops/layout/OpsPageHeader';
import { OpsList, OpsListRow, OpsListSkeleton } from '@/components/ops/layout/OpsList';
import { OpsChipTabs, OpsFilterSelect, OpsSearchInput } from '@/components/ops/layout/OpsToolbar';
import { fmtArticleDate } from '@/components/product-knowledge/ProductArticle';

type Visibility = 'all' | 'visible' | 'hidden';

function Thumb({ url }: { url?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white">
      {url && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- storage URLs
        <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} className="h-full w-full object-contain" />
      ) : (
        <PackageSearch className="h-5 w-5 text-indigo-300" />
      )}
    </div>
  );
}

export default function OpsProductKnowledgePage() {
  const router = useRouter();
  const [items, setItems] = useState<ProductKnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [visibility, setVisibility] = useState<Visibility>('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ops/product-knowledge', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Gagal memuat Product Knowledge');
      setItems(json.items);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal memuat Product Knowledge');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const categories = useMemo(() => categoriesOf(items), [items]);
  const searched = useMemo(
    () => items.filter((it) =>
      matchesProductSearch(it, query)
      && (category === 'all' || (it.category ?? '').toLowerCase() === category.toLowerCase())),
    [items, query, category],
  );
  const shown = searched.filter((it) =>
    visibility === 'all' ? true : visibility === 'visible' ? it.isActive : !it.isActive);

  async function toggleActive(item: ProductKnowledgeItem) {
    const isActive = !item.isActive;
    setBusy((b) => new Set(b).add(item.id));
    setItems((cur) => cur.map((it) => (it.id === item.id ? { ...it, isActive } : it)));
    try {
      const res = await fetch(`/api/ops/product-knowledge/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Gagal mengubah');
      toast.success(isActive ? 'Artikel tampil untuk karyawan' : 'Artikel disembunyikan dari karyawan');
    } catch (e) {
      setItems((cur) => cur.map((it) => (it.id === item.id ? { ...it, isActive: !isActive } : it)));
      toast.error(e instanceof Error ? e.message : 'Gagal mengubah visibilitas');
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(item.id); return n; });
    }
  }

  const visibleCount = items.filter((it) => it.isActive).length;

  return (
    <div className="min-h-full bg-slate-50">
      <OpsPageHeader
        scope="OPS · Knowledge"
        title="Product Knowledge"
        subtitle={`${items.length} artikel · ${visibleCount} tampil untuk karyawan`}
        onRefresh={() => void load()}
        refreshing={loading}
        actions={
          <button
            type="button"
            onClick={() => router.push('/ops/product-knowledge/new')}
            className="flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-bold text-white shadow-sm hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" /> Artikel baru
          </button>
        }
      />

      <div className="space-y-3 p-3 sm:p-6 lg:p-8">
        <div className="flex flex-wrap items-center gap-2">
          <OpsSearchInput value={query} onChange={setQuery} placeholder="Cari judul, brand, kategori, isi…" />
          {categories.length > 0 && (
            <OpsFilterSelect label="Kategori" value={category} onChange={setCategory}>
              <option value="all">Semua kategori</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </OpsFilterSelect>
          )}
        </div>

        <OpsChipTabs<Visibility>
          value={visibility}
          onChange={setVisibility}
          items={[
            { key: 'all', label: 'Semua', count: searched.length },
            { key: 'visible', label: 'Tampil', count: searched.filter((it) => it.isActive).length, tone: 'emerald' },
            { key: 'hidden', label: 'Disembunyikan', count: searched.filter((it) => !it.isActive).length, tone: 'slate' },
          ]}
        />

        {loading && items.length === 0 ? (
          <OpsListSkeleton rows={5} />
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
            <PackageSearch className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-700">Belum ada Product Knowledge</p>
            <p className="mt-1 text-xs text-slate-400">Buat artikel pertama — foto produk, keunggulan, size chart — untuk dibaca semua karyawan toko.</p>
            <button
              type="button"
              onClick={() => router.push('/ops/product-knowledge/new')}
              className="mx-auto mt-4 flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" /> Artikel baru
            </button>
          </div>
        ) : shown.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Tidak ada artikel yang cocok dengan filter.
          </div>
        ) : (
          <div className="@container">
            <OpsList>
              {shown.map((it) => {
                const meta = productMetaLine(it);
                return (
                  <OpsListRow
                    key={it.id}
                    onClick={() => router.push(`/ops/product-knowledge/${it.id}`)}
                    ariaLabel={`Buka ${it.title}`}
                    trailing={
                      <button
                        type="button"
                        disabled={busy.has(it.id)}
                        onClick={() => void toggleActive(it)}
                        title={it.isActive ? 'Tampil untuk karyawan — klik untuk sembunyikan' : 'Disembunyikan — klik untuk tampilkan'}
                        className={cn(
                          'mr-3 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-50 sm:mr-4',
                          it.isActive ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100' : 'bg-slate-100 text-slate-400 hover:bg-slate-200',
                        )}
                      >
                        {busy.has(it.id) ? <Loader2 className="h-4 w-4 animate-spin" /> : it.isActive ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                      </button>
                    }
                  >
                    <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                      <Thumb url={it.images[0]} />
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5">
                          <span className={cn('truncate text-sm font-bold', it.isActive ? 'text-slate-900' : 'text-slate-400')}>{it.title}</span>
                          {isNewArticle(it.createdAt) && it.isActive && (
                            <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">Baru</span>
                          )}
                          {!it.isActive && (
                            <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">Disembunyikan</span>
                          )}
                        </p>
                        <p className="truncate text-xs text-slate-500">{meta || 'Tanpa brand / kategori'}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1" title="Foto"><Images className="h-3.5 w-3.5 text-slate-400" />{it.images.length}</span>
                      <span className="inline-flex items-center gap-1" title="Lampiran"><Paperclip className="h-3.5 w-3.5 text-slate-400" />{it.attachments.length}</span>
                    </div>
                    <div className="shrink-0 text-right text-[11px] leading-tight text-slate-400 md:w-40">
                      <p>Diperbarui {fmtArticleDate(it.updatedAt)}</p>
                      <p className="truncate">{it.updatedByName ?? it.createdByName ?? '—'}</p>
                    </div>
                  </OpsListRow>
                );
              })}
            </OpsList>
          </div>
        )}
      </div>
    </div>
  );
}

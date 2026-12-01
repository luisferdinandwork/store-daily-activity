'use client';
// app/employee/product-knowledge/page.tsx
//
// Product Knowledge — the product articles Ops publishes (/ops/product-knowledge),
// read-only for staff. Phone first: search, category chips, then a 2-column grid of
// article cards (cover photo, title, brand · category); a card opens
// /employee/product-knowledge/<id>. Reached from the floating "More" menu
// (group Knowledge). Rules: lib/product-knowledge.ts.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Images, Paperclip, PackageSearch, Search, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import {
  categoriesOf, isNewArticle, matchesProductSearch, productMetaLine, type ProductKnowledgeItem,
} from '@/lib/product-knowledge';
import { EmptyState, Notice, PageBody, SkeletonBlocks } from '@/components/employee/ui';

const ALL = '__all__';

function Cover({ item }: { item: ProductKnowledgeItem }) {
  const [broken, setBroken] = useState(false);
  const cover = item.images[0];
  if (!cover || broken) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-primary/5 text-primary/60">
        <PackageSearch className="h-8 w-8" />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- storage URLs, sizes unknown
    <img
      src={cover}
      alt=""
      loading="lazy"
      onError={() => setBroken(true)}
      className="h-full w-full object-contain"
    />
  );
}

function ArticleCard({ item }: { item: ProductKnowledgeItem }) {
  const meta = productMetaLine(item);
  return (
    <Link
      href={`/employee/product-knowledge/${item.id}`}
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition active:scale-[0.98]"
    >
      <div className="relative aspect-[4/3] w-full border-b border-border bg-white">
        <Cover item={item} />
        {isNewArticle(item.createdAt) && (
          <span className="absolute left-2 top-2 rounded-full bg-green-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-sm">
            Baru
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <p className="line-clamp-2 break-words text-[13px] font-semibold leading-snug text-foreground">{item.title}</p>
        {meta && <p className="truncate text-[11px] text-muted-foreground">{meta}</p>}
        {(item.images.length > 1 || item.attachments.length > 0) && (
          <p className="mt-auto flex items-center gap-2.5 pt-0.5 text-[11px] font-medium text-muted-foreground/80">
            {item.images.length > 1 && (
              <span className="inline-flex items-center gap-1"><Images className="h-3 w-3" />{item.images.length}</span>
            )}
            {item.attachments.length > 0 && (
              <span className="inline-flex items-center gap-1"><Paperclip className="h-3 w-3" />{item.attachments.length}</span>
            )}
          </p>
        )}
      </div>
    </Link>
  );
}

export default function EmployeeProductKnowledgePage() {
  const [items, setItems] = useState<ProductKnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>(ALL);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/employee/product-knowledge', { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error ?? 'Gagal memuat Product Knowledge');
        setItems(json.items);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Gagal memuat Product Knowledge');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const searched = useMemo(() => items.filter((it) => matchesProductSearch(it, query)), [items, query]);
  const categories = useMemo(() => categoriesOf(items), [items]);
  const countOf = (c: string) => searched.filter((it) => (it.category ?? '').toLowerCase() === c.toLowerCase()).length;
  const shown = category === ALL
    ? searched
    : searched.filter((it) => (it.category ?? '').toLowerCase() === category.toLowerCase());

  return (
    // pb-28: the last cards scroll clear of the floating More button.
    <PageBody className="space-y-3 pb-28">
      {loading ? (
        <>
          <div className="h-12 animate-pulse rounded-xl bg-secondary" />
          <div className="grid grid-cols-2 gap-3">
            <SkeletonBlocks count={2} className="h-48" />
            <SkeletonBlocks count={2} className="h-48" />
          </div>
        </>
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : items.length === 0 ? (
        <EmptyState
          icon={PackageSearch}
          title="Belum ada Product Knowledge"
          description="Info produk dari Ops akan tampil di sini."
        />
      ) : (
        <>
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari produk, brand, kategori…"
              className="h-12 w-full rounded-xl border border-border bg-card pl-10 pr-10 text-base outline-none placeholder:text-muted-foreground focus:border-primary"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground"
                aria-label="Hapus pencarian"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </label>

          {categories.length > 0 && (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {[{ key: ALL, label: 'Semua', count: searched.length }, ...categories.map((c) => ({ key: c, label: c, count: countOf(c) }))].map((c) => {
                const active = category === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setCategory(c.key)}
                    className={cn(
                      'flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition',
                      active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground',
                    )}
                  >
                    {c.label}
                    <span className={cn('tabular-nums', active ? 'text-primary-foreground/80' : 'text-muted-foreground/70')}>{c.count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {shown.length === 0 ? (
            <EmptyState
              icon={Search}
              title="Tidak ada yang cocok"
              description="Coba kata lain atau pilih kategori Semua."
            />
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {shown.map((it) => <ArticleCard key={it.id} item={it} />)}
            </div>
          )}
        </>
      )}
    </PageBody>
  );
}

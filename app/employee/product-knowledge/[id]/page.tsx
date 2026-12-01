'use client';
// app/employee/product-knowledge/[id]/page.tsx
//
// One Product Knowledge article for staff (back + title come from EmployeeHeader).
// The article itself is components/product-knowledge/ProductArticle.tsx — the same
// component Ops sees in the editor's phone preview.

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { PackageSearch } from 'lucide-react';

import type { ProductKnowledgeItem } from '@/lib/product-knowledge';
import ProductArticle from '@/components/product-knowledge/ProductArticle';
import { ActionButton, EmptyState, Notice, PageBody, SkeletonBlocks } from '@/components/employee/ui';

export default function EmployeeProductArticlePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [item, setItem] = useState<ProductKnowledgeItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/employee/product-knowledge/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok || !json.success) {
          setError({ message: json.error ?? 'Gagal memuat artikel', notFound: res.status === 404 });
          return;
        }
        setItem(json.item);
      } catch {
        setError({ message: 'Gagal memuat artikel. Periksa koneksi lalu coba lagi.', notFound: false });
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  return (
    // pb-28: the last attachment scrolls clear of the floating More button.
    <PageBody className="pb-28">
      {loading ? (
        <>
          <div className="aspect-[4/3] w-full animate-pulse rounded-2xl bg-secondary" />
          <SkeletonBlocks count={3} className="h-14" />
        </>
      ) : error?.notFound ? (
        <EmptyState
          icon={PackageSearch}
          title="Artikel tidak ditemukan"
          description="Artikel ini sudah dihapus atau disembunyikan oleh Ops."
          action={
            <ActionButton variant="soft" onClick={() => router.push('/employee/product-knowledge')}>
              Kembali ke Product Knowledge
            </ActionButton>
          }
        />
      ) : error ? (
        <Notice tone="error">{error.message}</Notice>
      ) : item ? (
        <ProductArticle item={item} />
      ) : null}
    </PageBody>
  );
}

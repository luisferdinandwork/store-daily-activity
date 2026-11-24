// app/audit/cek-bin/[[...rest]]/page.tsx — the old "Hasil Cek Bin" pages (removed 2026-11-24, replaced by the
// store page of Progres Cek Bin: tabs Semua bin / Harian + a bin-result modal). Old links and bookmarks land there:
//   /audit/cek-bin                    → /audit/bin-progress
//   /audit/cek-bin/<storeId>/<date>   → /audit/bin-progress/<storeId>?month=<YYYY-MM>&view=harian
import { redirect } from 'next/navigation';

export default async function OldCekBinPage({ params }: { params: Promise<{ rest?: string[] }> }) {
  const [storeId, date] = (await params).rest ?? [];
  const id = Number(storeId);
  if (Number.isInteger(id) && id > 0) {
    const month = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? `month=${date!.slice(0, 7)}&` : '';
    redirect(`/audit/bin-progress/${id}?${month}view=harian`);
  }
  redirect('/audit/bin-progress');
}

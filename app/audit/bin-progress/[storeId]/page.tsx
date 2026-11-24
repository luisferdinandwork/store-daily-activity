// app/audit/bin-progress/[storeId]/page.tsx — Audit "Progres Cek Bin" of one store: every bin of the month (right / wrong / not checked) or day by day (`?view=harian`).
import { notFound } from 'next/navigation';

import BinProgressDetail from '@/components/bin-check/BinProgressDetail';
import SoTabs from '@/components/audit/stock-opname/SoTabs';
import { isYearMonth } from '@/lib/bin-round';

export default async function AuditBinProgressStorePage({
  params,
  searchParams,
}: {
  params: Promise<{ storeId: string }>;
  searchParams: Promise<{ month?: string; view?: string }>;
}) {
  const [{ storeId }, { month, view }] = await Promise.all([params, searchParams]);
  const id = Number(storeId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return (
    <BinProgressDetail
      panel="audit"
      storeId={id}
      initialMonth={isYearMonth(month) ? month : undefined}
      initialView={view === 'harian' ? 'daily' : 'bins'}
      tabs={<SoTabs />}
    />
  );
}

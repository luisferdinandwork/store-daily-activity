'use client';
// app/finance/store-closing-correction/history/page.tsx — FINANCE · Riwayat Koreksi Store Closing.
// The page itself is shared by Finance and IT: components/store-closing-correction/StoreClosingCorrectionPage.tsx.

import { Suspense } from 'react';

import StoreClosingCorrectionPage from '@/components/store-closing-correction/StoreClosingCorrectionPage';

export default function Page() {
  return (
    <Suspense>
      <StoreClosingCorrectionPage panel="finance" view="history" />
    </Suspense>
  );
}

'use client';
// app/it/store-closing-correction/page.tsx — IT only · Koreksi Store Closing.
// The page itself is shared by Finance and IT: components/store-closing-correction/StoreClosingCorrectionPage.tsx.

import { Suspense } from 'react';

import StoreClosingCorrectionPage from '@/components/store-closing-correction/StoreClosingCorrectionPage';

export default function Page() {
  return (
    <Suspense>
      <StoreClosingCorrectionPage panel="it" view="list" />
    </Suspense>
  );
}

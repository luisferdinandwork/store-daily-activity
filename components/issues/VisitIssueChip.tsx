// components/issues/VisitIssueChip.tsx
//
// The "Dari visit" mark on an issue Ops raised during a Visit Toko
// (issues.store_visit_id) — the same look in the Ops / Finance / Audit / IT inboxes
// and in the staff app's issue list.

import { MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import { VISIT_ISSUE_LABEL } from '@/lib/issue-inbox';

export function VisitIssueChip({ by, className }: { by?: string | null; className?: string }) {
  return (
    <span
      title={by ? `Dicatat ${by} saat visit toko` : 'Dicatat Ops saat visit toko'}
      className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-px text-[10px] font-bold', TONES.info.chip, className)}
    >
      <MapPin className="h-2.5 w-2.5" aria-hidden />
      {VISIT_ISSUE_LABEL}
    </span>
  );
}

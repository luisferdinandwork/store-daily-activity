// app/api/ops/dashboard/performance/route.ts
//
// GET /api/ops/dashboard/performance[?month=YYYY-MM]
//
// The Ops Dashboard's Performance Target card: total sales vs target, how many stores and
// employees have reached their month target, sales per day, and the top 5 stores by sales.
// Same scope as the rest of the dashboard (OPS HO / IT every active store, OPS Area their own).
// Logic: lib/db/utils/ops-performance.ts; shapes: lib/ops-performance.ts.

import { NextRequest, NextResponse } from 'next/server';

import { jakartaTodayKey } from '@/lib/day-bucket';
import { resolveOpsScope } from '@/lib/performance/ops-scope';
import { getOpsPerformance } from '@/lib/db/utils/ops-performance';

export async function GET(req: NextRequest) {
  const scope = await resolveOpsScope();
  if (!scope.ok) {
    return NextResponse.json({ success: false, error: scope.error }, { status: scope.status });
  }

  const today = jakartaTodayKey();
  const month = req.nextUrl.searchParams.get('month') ?? today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return NextResponse.json({ success: false, error: 'month must be YYYY-MM.' }, { status: 400 });
  }

  try {
    const data = await getOpsPerformance({
      scope: scope.scope === 'area' ? { scope: 'area', areaId: scope.areaId } : { scope: 'all_areas' },
      month,
      today,
    });
    return NextResponse.json({ success: true, ...data });
  } catch (error) {
    console.error('[GET /api/ops/dashboard/performance]', error);
    return NextResponse.json({ success: false, error: 'Failed to load performance.' }, { status: 500 });
  }
}

// app/api/audit/bin-progress/[storeId]/result/route.ts — what BC answered for ONE bin of the store on one day
// (lib/bin-round-routes.ts → handleBinResult). The bin modal of the Audit "Progres Cek Bin" store page.
//   GET ?bin=CODE&date=YYYY-MM-DD[&refresh=1]
import { auditRoundScope, handleBinResult } from '@/lib/bin-round-routes';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ storeId: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handleBinResult(req, await auditRoundScope(), (await ctx.params).storeId);
}

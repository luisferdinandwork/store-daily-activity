// lib/product-knowledge-http.ts
//
// Shared route plumbing for the Product Knowledge APIs: who may manage articles
// (every Ops user — HO and Area — plus IT) and the JSON error shape.

import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';

export const pkFail = (error: string, status: number) =>
  NextResponse.json({ success: false, error }, { status });

/** The signed-in Ops / IT user, or a ready-made error response. */
export async function requireProductKnowledgeManager(): Promise<
  { ok: true; userId: string } | { ok: false; response: NextResponse }
> {
  const session = await getServerSession(authOptions);
  if (!session?.user) return { ok: false, response: pkFail('Unauthorized', 401) };
  const { role, id } = session.user;
  if (role !== 'ops' && role !== 'it') return { ok: false, response: pkFail('Forbidden', 403) };
  return { ok: true, userId: id };
}

/** `[id]` route param → positive integer, or null. */
export function parsePkId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

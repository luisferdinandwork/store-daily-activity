// app/api/ops/areas/route.ts
// ─────────────────────────────────────────────────────────────────────────────
// OPS HO only — the "Area Management" menu's data source.
//
// GET  → every area with its store roster and the one OPS Area user (if any)
//        responsible for it, plus the full OPS Area user roster (for the
//        assignment picker — including unassigned users and, for each, which
//        area they're already covering).
// POST → create a new area.
// ─────────────────────────────────────────────────────────────────────────────

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { areas, stores, users } from '@/lib/db/schema/core';
import { employeeTypes } from '@/lib/db/schema/lookups';
import { getOpsActor } from '@/app/api/ops/tasks/_helpers';
import { getHiddenStores, notHiddenArea, notHiddenStore } from '@/lib/db/utils/it-only-stores';

export const dynamic = 'force-dynamic';

export interface StorePic {
  name: string;
  nik: string;
}

export interface AreaStoreRow {
  id: number;
  name: string;
  storeNo: string;
  /** Active PIC 1 / PIC 2 whose home store this is (normally one each; PIC 1 duplicates are tolerated, see lib/store-pic1.ts). */
  pic1: StorePic[];
  pic2: StorePic[];
}

export interface AreaSettingsRow {
  id: number;
  name: string;
  storeCount: number;
  stores: AreaStoreRow[];
  opsUser: { id: string; name: string; nik: string } | null;
}

export interface OpsAreaUserRow {
  id: string;
  name: string;
  nik: string;
  areaId: number | null;
  areaName: string | null;
}

export async function GET() {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id as string | undefined;
  if (!userId) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const actor = await getOpsActor(userId);
  if (!actor?.isOpsHo) {
    return NextResponse.json({ success: false, error: 'OPS HO access only.' }, { status: 403 });
  }

  try {
    // IT-only test stores (DUMMY…), their area and its Ops Area accounts are hidden from non-IT.
    const hidden = await getHiddenStores();
    const [areaRows, storeRows, opsUserRows, picRows] = await Promise.all([
      db.select().from(areas).where(notHiddenArea(areas.id, hidden.areaIds)).orderBy(areas.name),
      db.select({ id: stores.id, name: stores.name, storeNo: stores.storeNo, areaId: stores.areaId }).from(stores).where(notHiddenStore(stores.id, hidden.storeIds)).orderBy(stores.name),
      db
        .select({ id: users.id, name: users.name, nik: users.nik, areaId: users.areaId })
        .from(users)
        .innerJoin(employeeTypes, eq(employeeTypes.id, users.employeeTypeId))
        .where(and(eq(employeeTypes.code, 'ops_area'), eq(users.isActive, true), isNull(users.deletedAt), notHiddenArea(users.areaId, hidden.areaIds)))
        .orderBy(users.name),
      db
        .select({ name: users.name, nik: users.nik, storeId: users.homeStoreId, type: employeeTypes.code })
        .from(users)
        .innerJoin(employeeTypes, eq(employeeTypes.id, users.employeeTypeId))
        .where(and(
          inArray(employeeTypes.code, ['pic_1', 'pic_2']),
          eq(users.isActive, true),
          isNull(users.deletedAt),
          isNotNull(users.homeStoreId),
        ))
        .orderBy(users.name),
    ]);

    const picsByStoreId = new Map<number, { pic1: StorePic[]; pic2: StorePic[] }>();
    for (const p of picRows) {
      if (p.storeId == null) continue;
      const entry = picsByStoreId.get(p.storeId) ?? { pic1: [], pic2: [] };
      (p.type === 'pic_1' ? entry.pic1 : entry.pic2).push({ name: p.name, nik: p.nik });
      picsByStoreId.set(p.storeId, entry);
    }

    const areaNameById = new Map(areaRows.map((a) => [a.id, a.name]));
    const opsUserByAreaId = new Map(opsUserRows.filter((u) => u.areaId != null).map((u) => [u.areaId as number, u]));
    const storesByAreaId = new Map<number, typeof storeRows>();
    for (const s of storeRows) {
      const list = storesByAreaId.get(s.areaId) ?? [];
      list.push(s);
      storesByAreaId.set(s.areaId, list);
    }

    const areasOut: AreaSettingsRow[] = areaRows.map((a) => {
      const areaStores = storesByAreaId.get(a.id) ?? [];
      const opsUser = opsUserByAreaId.get(a.id);
      return {
        id: a.id,
        name: a.name,
        storeCount: areaStores.length,
        stores: areaStores.map((s) => ({
          id: s.id,
          name: s.name,
          storeNo: s.storeNo,
          pic1: picsByStoreId.get(s.id)?.pic1 ?? [],
          pic2: picsByStoreId.get(s.id)?.pic2 ?? [],
        })),
        opsUser: opsUser ? { id: opsUser.id, name: opsUser.name, nik: opsUser.nik } : null,
      };
    });

    const opsUsersOut: OpsAreaUserRow[] = opsUserRows.map((u) => ({
      id: u.id,
      name: u.name,
      nik: u.nik,
      areaId: u.areaId,
      areaName: u.areaId != null ? (areaNameById.get(u.areaId) ?? null) : null,
    }));

    return NextResponse.json({ success: true, areas: areasOut, opsUsers: opsUsersOut });
  } catch (err) {
    console.error('GET /api/ops/areas failed:', err);
    return NextResponse.json({ success: false, error: 'Failed to load areas' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id as string | undefined;
  if (!userId) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const actor = await getOpsActor(userId);
  if (!actor?.isOpsHo) {
    return NextResponse.json({ success: false, error: 'OPS HO access only.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name) {
    return NextResponse.json({ success: false, error: 'Area name is required.' }, { status: 400 });
  }

  try {
    const [created] = await db.insert(areas).values({ name }).returning();
    return NextResponse.json({ success: true, area: created });
  } catch (err) {
    console.error('POST /api/ops/areas failed:', err);
    return NextResponse.json({ success: false, error: 'Failed to create area' }, { status: 500 });
  }
}

// app/api/employee/issues/route.ts
//
// GET  — list issues visible to the current employee's store.
//        Draft issues stay private to the reporter — except a Store Closing
//        On Hold draft, which the whole store sees (and can send).
//        Reported / in_review / resolved issues are visible to every employee
//        assigned to the same store — and any PIC 1 of that store can mark them
//        solved (flags from computeIssuePermissionFlags), whoever reported them.
// POST — create a new issue routed to one or more roles/departments.

import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, desc, eq, inArray, ne, or } from 'drizzle-orm';

import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { issues, users } from '@/lib/db/schema';
import {
  computeIssuePermissionFlags,
  createIssueWithRoles,
  getStoreClosingHoldIssueIdsForStore,
  isStorePic1,
  loadIssueAssignedRoles,
  notifyIssueEvent,
  serializeIssue,
  type IssueStatus,
} from '@/lib/db/utils/issues';

const ISSUE_STATUSES = new Set<IssueStatus>(['draft', 'reported', 'in_review', 'completed', 'solved']);
const EMPLOYEE_CREATABLE_STATUSES = new Set<IssueStatus>(['draft', 'reported']);

function cleanRoleIds(value: unknown, fallback?: unknown): number[] {
  const raw = Array.isArray(value) ? value : fallback == null ? [] : [fallback];

  return [
    ...new Set(
      raw
        .map((v) => Number(v))
        .filter((v) => Number.isInteger(v) && v > 0),
    ),
  ];
}

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userId = (session.user as { id: string }).id;
  const rawStatus = new URL(req.url).searchParams.get('status') as IssueStatus | null;
  const status = rawStatus && ISSUE_STATUSES.has(rawStatus) ? rawStatus : undefined;

  const [me] = await db
    .select({ id: users.id, homeStoreId: users.homeStoreId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me?.homeStoreId) {
    return NextResponse.json({ success: true, issues: [] });
  }

  const holdIssueIds = await getStoreClosingHoldIssueIdsForStore(me.homeStoreId);
  const holdIssueIdSet = new Set(holdIssueIds);

  const conditions = [
    eq(issues.storeId, me.homeStoreId),

    // Visibility rule:
    // - own issues are always visible, including draft
    // - other employee issues in the same store are visible only after draft
    // - a Store Closing On Hold draft is the whole store's
    or(
      eq(issues.userId, userId),
      ne(issues.status, 'draft'),
      ...(holdIssueIds.length ? [inArray(issues.id, holdIssueIds)] : []),
    )!,
  ];

  if (status) {
    conditions.push(eq(issues.status, status));
  }

  const rows = await db
    .select()
    .from(issues)
    .where(and(...conditions))
    .orderBy(desc(issues.createdAt));

  const roleMap = await loadIssueAssignedRoles(rows.map((row) => row.id));

  // Issues Ops raised on a Visit Toko say who wrote them (staff don't know the Ops account).
  const visitReporterIds = [...new Set(rows.filter((r) => r.storeVisitId).map((r) => r.userId))];
  const reporterNames = new Map(
    visitReporterIds.length
      ? (await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, visitReporterIds))).map((u) => [u.id, u.name])
      : [],
  );

  // A PIC 1 can mark ANY sent issue of their store solved (not just their own),
  // so the list below — every non-draft issue of the home store, whoever
  // reported it, removed or moved reporters included — is exactly what they need.
  const viewer = {
    employeeType: (session.user as { employeeType?: string | null }).employeeType ?? null,
    homeStoreId: me.homeStoreId,
  };

  const out = rows.map((row) => ({
    ...serializeIssue(row, roleMap.get(row.id) ?? []),
    reporterName: row.storeVisitId ? reporterNames.get(row.userId) ?? null : null,
    ...computeIssuePermissionFlags(row, userId, {
      isStoreClosingHold: holdIssueIdSet.has(row.id),
      sameStore: true,
      isStorePic1: isStorePic1(viewer, row.storeId),
    }),
  }));

  return NextResponse.json({ success: true, issues: out });
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userId = (session.user as { id: string }).id;
  const body = await req.json().catch(() => ({}));

  const title = String(body.title ?? '').trim();
  const description = String(body.description ?? '').trim();
  const attachmentUrls = Array.isArray(body.attachmentUrls) ? body.attachmentUrls : [];
  const assignedToRoleIds = cleanRoleIds(body.assignedToRoleIds, body.assignedToRoleId);
  const requestedStatus = String(body.status ?? 'reported') as IssueStatus;

  if (!EMPLOYEE_CREATABLE_STATUSES.has(requestedStatus)) {
    return NextResponse.json(
      { error: 'Employee issues can only be created as draft or reported.' },
      { status: 400 },
    );
  }

  if (title.length < 3) {
    return NextResponse.json(
      { error: 'Title must be at least 3 characters.' },
      { status: 400 },
    );
  }

  if (description.length < 10) {
    return NextResponse.json(
      { error: 'Please describe the issue in more detail.' },
      { status: 400 },
    );
  }

  if (!assignedToRoleIds.length) {
    return NextResponse.json(
      { error: 'Please choose who to send this to.' },
      { status: 400 },
    );
  }

  // Reporter's store comes from their profile — never trust storeId from client.
  const [me] = await db
    .select({ id: users.id, homeStoreId: users.homeStoreId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me?.homeStoreId) {
    return NextResponse.json(
      { error: 'Your account has no assigned store. Contact an admin.' },
      { status: 400 },
    );
  }

  try {
    const issue = await createIssueWithRoles({
      title,
      description,
      userId: me.id,
      storeId: me.homeStoreId,
      assignedToRoleIds,
      status: requestedStatus,
      attachmentUrls,
    });

    if (issue.status === 'reported') {
      await notifyIssueEvent({
        issueId: Number(issue.id),
        storeId: me.homeStoreId,
        assignedRoles: issue.assignedToRoles,
        type: 'issue_reported',
        title: `New issue: ${issue.title}`,
        body: `An issue was reported and routed to your team.`,
        excludeUserId: me.id,
      });
    }

    return NextResponse.json({ success: true, issue });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to submit issue.' },
      { status: 400 },
    );
  }
}

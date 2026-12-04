// app/api/ops/issues/[id]/route.ts
//
// PATCH — advance an Ops-assigned issue's status:
//   in_review — Ops starts working it (optional; can be set any time from
//               "reported").
//   completed — Ops gives final closure, but ONLY once the reporter has
//               already marked the issue "solved" (employee-only, see
//               /api/employee/issues/[id]) — never the other way around.
//               Exception: an issue Ops raised on a Visit Toko
//               (issues.store_visit_id) may also be closed straight from
//               in_review — Ops checked it on site; the store's PICs are told.
//
// Important:
// - Next.js 15/16 dynamic params are Promise-based.
// - Draft issues are employee-only and must not be handled by OPS yet.
// - Multi-role routing uses issue_role_assignments.
// - assignedToRoleId is kept only as backward-compatible fallback.

import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, eq } from 'drizzle-orm';

import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  issues,
  stores,
  users,
  userRoles,
  employeeTypes,
  issueRoleAssignments,
} from '@/lib/db/schema';
import {
  loadIssueAssignedRoles,
  notifyIssueEvent,
  serializeIssue,
  type IssueStatus,
} from '@/lib/db/utils/issues';
import { reopenStoreClosingHoldForIssue } from '@/lib/db/utils/store-closing';
import { isStoreHidden } from '@/lib/db/utils/it-only-stores';
import { announceVisitIssueCompleted } from '@/lib/db/utils/visit-issues';

const VALID_STATUSES: IssueStatus[] = ['in_review', 'completed'];

function isValidOpsStatus(value: string): value is IssueStatus {
  return VALID_STATUSES.includes(value as IssueStatus);
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const issueId = Number(id);
    if (!Number.isFinite(issueId) || issueId <= 0) {
      return NextResponse.json({ error: 'Bad id' }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const requestedStatus = String(body.status ?? '');

    if (!isValidOpsStatus(requestedStatus)) {
      return NextResponse.json(
        { error: 'Invalid status. OPS can only use in_review or completed.' },
        { status: 400 },
      );
    }

    const userId = (session.user as any).id as string;

    const [actor] = await db
      .select({
        id: users.id,
        areaId: users.areaId,
        roleCode: userRoles.code,
        empType: employeeTypes.code,
      })
      .from(users)
      .leftJoin(userRoles, eq(users.roleId, userRoles.id))
      .leftJoin(employeeTypes, eq(users.employeeTypeId, employeeTypes.id))
      .where(eq(users.id, userId))
      .limit(1);

    if (!actor || (actor.roleCode !== 'ops' && actor.roleCode !== 'it')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const isHO = actor.empType === 'ops_ho' || actor.roleCode === 'it';

    const [opsRole] = await db
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(eq(userRoles.code, 'ops'))
      .limit(1);

    if (!opsRole) {
      return NextResponse.json({ error: 'Ops role missing' }, { status: 500 });
    }

    const [target] = await db
      .select({
        id: issues.id,
        storeId: issues.storeId,
        status: issues.status,
        assignedToRoleId: issues.assignedToRoleId,
        reviewedAt: issues.reviewedAt,
        storeVisitId: issues.storeVisitId,
        storeAreaId: stores.areaId,
      })
      .from(issues)
      .innerJoin(stores, eq(issues.storeId, stores.id))
      .where(eq(issues.id, issueId))
      .limit(1);

    if (!target || await isStoreHidden(target.storeId)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    if (target.status === 'draft') {
      return NextResponse.json(
        { error: 'This issue is still a draft and has not been sent to OPS yet.' },
        { status: 403 },
      );
    }

    const fromVisit = target.storeVisitId != null;
    const canClose = target.status === 'solved' || (fromVisit && target.status === 'in_review');
    if (requestedStatus === 'completed' && !canClose) {
      return NextResponse.json(
        { error: 'This issue must be resolved by the reporter before it can be marked complete.' },
        { status: 409 },
      );
    }

    const [opsAssignment] = await db
      .select({ issueId: issueRoleAssignments.issueId })
      .from(issueRoleAssignments)
      .where(
        and(
          eq(issueRoleAssignments.issueId, issueId),
          eq(issueRoleAssignments.roleId, opsRole.id),
        ),
      )
      .limit(1);

    const routedToOps = !!opsAssignment || target.assignedToRoleId === opsRole.id;

    if (!routedToOps) {
      return NextResponse.json(
        { error: 'This issue is not routed to Ops.' },
        { status: 403 },
      );
    }

    if (!isHO && target.storeAreaId !== actor.areaId) {
      return NextResponse.json({ error: 'Out of your area' }, { status: 403 });
    }

    const patch: Record<string, unknown> = {
      status: requestedStatus,
      updatedAt: new Date(),
      reviewedBy: actor.id,
      reviewedAt: target.reviewedAt ?? new Date(),
    };

    const [updated] = await db
      .update(issues)
      .set(patch)
      .where(eq(issues.id, issueId))
      .returning();

    const assignedRoles = (await loadIssueAssignedRoles([issueId])).get(issueId) ?? [];

    if (requestedStatus === 'completed') {
      await reopenStoreClosingHoldForIssue(issueId);

      await notifyIssueEvent({
        issueId,
        storeId: target.storeId,
        assignedRoles,
        type: 'issue_completed',
        title: `Issue completed: ${updated.title}`,
        body: 'Ops confirmed the resolution. Issue closed.',
        excludeUserId: actor.id,
      });
      if (fromVisit) await announceVisitIssueCompleted({ id: issueId, title: updated.title, storeId: target.storeId }, actor.id);
    }

    return NextResponse.json({
      success: true,
      issue: serializeIssue(updated, assignedRoles),
    });
  } catch (err) {
    console.error('[PATCH /api/ops/issues/[id]]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

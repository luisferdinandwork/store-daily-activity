// lib/db/utils/visit-issues.ts
//
// Issues Ops raises during a Visit Toko (rules: lib/store-visit/issues.ts).
// - insertVisitIssues  : inside the visit's transaction — In Review from the start,
//                        reviewed by the reporter, linked by issues.store_visit_id.
// - announceVisitIssues: after commit — the routed roles (normal "issue reported"
//                        event, emailed like any reported issue, incl. the store
//                        mailbox) + the visited store's PIC 1 / PIC 2 (bell + push).
// - listVisitIssues    : one visit's issues (result sheet) or a store's open ones
//                        (shown on the next visit so Ops can check them on site).

import { and, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/lib/db';
import { employeeTypes, issueRoleAssignments, issues, storeVisits, userRoles, users } from '@/lib/db/schema';
import type { VisitIssueView } from '@/lib/store-visit/issues';
import { loadIssueAssignedRoles, notifyIssueEvent, parseAttachmentUrls, type IssueAssignedRole } from './issues';
import { createNotificationsForUsers } from './notifications';
import { onlyUsersWhoSeeStore } from './it-only-stores';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Where the staff app lists the store's issues. */
const STORE_ISSUES_PATH = '/employee/issues';

export interface NewVisitIssue {
  title: string;
  description: string;
  roles: IssueAssignedRole[];
  photoUrls: string[];
}

/** Saves a visit's issues with the visit (same transaction). Returns their ids in order. */
export async function insertVisitIssues(
  tx: Tx,
  input: { visitId: string; storeId: number; userId: string; at: Date; items: NewVisitIssue[] },
): Promise<number[]> {
  const ids: number[] = [];
  for (const item of input.items) {
    const [row] = await tx.insert(issues).values({
      title: item.title,
      description: item.description,
      userId: input.userId,
      storeId: input.storeId,
      assignedToRoleId: item.roles[0].id,
      // Ops found it on site — nothing to review, so the store's PIC 1 can mark it
      // Solved as soon as it is fixed (the button needs In Review).
      status: 'in_review',
      reviewedBy: input.userId,
      reviewedAt: input.at,
      attachmentUrls: item.photoUrls.length ? JSON.stringify(item.photoUrls) : null,
      storeVisitId: input.visitId,
      createdAt: input.at,
      updatedAt: input.at,
    }).returning({ id: issues.id });
    await tx.insert(issueRoleAssignments).values(item.roles.map((role) => ({ issueId: row.id, roleId: role.id })));
    ids.push(row.id);
  }
  return ids;
}

/**
 * The visit row and its issues in ONE transaction: both land or neither. A retry with
 * the same visit id finds the visit (onConflictDoNothing) and creates nothing —
 * `created` is null then.
 */
export async function saveVisitWithIssues(
  visit: typeof storeVisits.$inferInsert & { visitedAt: Date },
  items: NewVisitIssue[],
): Promise<{ created: { id: string } | null; issueIds: number[] }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(storeVisits).values(visit).onConflictDoNothing().returning({ id: storeVisits.id });
    if (!row) return { created: null, issueIds: [] };
    const issueIds = await insertVisitIssues(tx, { visitId: row.id, storeId: visit.storeId, userId: visit.visitedBy, at: visit.visitedAt, items });
    return { created: row, issueIds };
  });
}

/** Active PIC 1 / PIC 2 whose home store is `storeId` — who acts on a visit issue. */
export async function storePicUserIds(storeId: number): Promise<string[]> {
  const rows = await db.select({ id: users.id }).from(users)
    .innerJoin(employeeTypes, eq(employeeTypes.id, users.employeeTypeId))
    .where(and(eq(users.homeStoreId, storeId), eq(users.isActive, true), inArray(employeeTypes.code, ['pic_1', 'pic_2'])));
  return onlyUsersWhoSeeStore(rows.map((r) => r.id), storeId);
}

/** After the visit is committed: tell the routed roles and the store's PICs. Never throws. */
export async function announceVisitIssues(input: {
  issueIds: number[];
  storeId: number;
  reporterId: string;
  reporterName: string | null;
}): Promise<void> {
  if (!input.issueIds.length) return;
  try {
    const rows = await db.select({ id: issues.id, title: issues.title }).from(issues).where(inArray(issues.id, input.issueIds));
    const roleMap = await loadIssueAssignedRoles(input.issueIds);
    const who = input.reporterName || 'Ops';
    for (const row of rows) {
      await notifyIssueEvent({
        issueId: row.id,
        storeId: input.storeId,
        assignedRoles: roleMap.get(row.id) ?? [],
        type: 'issue_reported',
        title: `New issue: ${row.title}`,
        body: `Raised by ${who} during a store visit.`,
        excludeUserId: input.reporterId,
      });
    }
    const pics = (await storePicUserIds(input.storeId)).filter((id) => id !== input.reporterId);
    if (pics.length) {
      const one = rows.length === 1;
      await createNotificationsForUsers(pics, {
        type: 'issue_from_visit',
        title: one ? `Issue dari visit Ops: ${rows[0].title}` : `${rows.length} issue dari visit Ops`,
        body: `${who} mencatat ${one ? 'issue' : `${rows.length} issue`} saat visit toko. Perbaiki, lalu tandai Solved.`,
        link: STORE_ISSUES_PATH,
        relatedType: 'issue',
        relatedId: one ? rows[0].id : undefined,
      });
    }
  } catch (err) {
    console.error('[visit-issues] notification failed:', err);
  }
}

/** Tell the store's PICs that Ops closed a visit issue (Completed). Never throws. */
export async function announceVisitIssueCompleted(issue: { id: number; title: string; storeId: number }, actorId: string): Promise<void> {
  try {
    const pics = (await storePicUserIds(issue.storeId)).filter((id) => id !== actorId);
    await createNotificationsForUsers(pics, {
      type: 'issue_completed',
      title: `Issue ditutup Ops: ${issue.title}`,
      body: 'Ops sudah memeriksa dan menutup issue dari visit ini.',
      link: STORE_ISSUES_PATH,
      relatedType: 'issue',
      relatedId: issue.id,
    });
  } catch (err) {
    console.error('[visit-issues] completion notification failed:', err);
  }
}

const reporter = alias(users, 'visit_issue_reporter');
const solver = alias(users, 'visit_issue_solver');

/**
 * A visit's issues (`visitId`) or a store's open visit issues (`storeId`, not Completed),
 * newest first. `canComplete` is for an Ops / IT viewer: routed to Ops, In Review or Solved.
 */
export async function listVisitIssues(filter: { visitId: string } | { storeId: number }): Promise<VisitIssueView[]> {
  const where = 'visitId' in filter
    ? eq(issues.storeVisitId, filter.visitId)
    : and(eq(issues.storeId, filter.storeId), isNotNull(issues.storeVisitId), ne(issues.status, 'completed'));
  const rows = await db.select({
    id: issues.id, title: issues.title, description: issues.description, status: issues.status,
    attachmentUrls: issues.attachmentUrls, storeVisitId: issues.storeVisitId, createdAt: issues.createdAt,
    solvedAt: issues.solvedAt, reporterName: reporter.name, solvedByName: solver.name,
  }).from(issues)
    .leftJoin(reporter, eq(reporter.id, issues.userId))
    .leftJoin(solver, eq(solver.id, issues.solvedBy))
    .where(where)
    .orderBy(desc(issues.createdAt), desc(issues.id))
    .limit(100);
  if (!rows.length) return [];
  const roleMap = await loadIssueAssignedRoles(rows.map((r) => r.id));
  const [opsRole] = await db.select({ id: userRoles.id }).from(userRoles).where(eq(userRoles.code, 'ops')).limit(1);
  return rows.map((r) => {
    const roles = roleMap.get(r.id) ?? [];
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      status: r.status,
      photos: parseAttachmentUrls(r.attachmentUrls),
      roles,
      reporterName: r.reporterName,
      visitId: r.storeVisitId,
      createdAt: r.createdAt.toISOString(),
      solvedAt: r.solvedAt ? r.solvedAt.toISOString() : null,
      solvedByName: r.solvedByName,
      canComplete: (r.status === 'in_review' || r.status === 'solved') && roles.some((role) => role.id === opsRole?.id),
    };
  });
}

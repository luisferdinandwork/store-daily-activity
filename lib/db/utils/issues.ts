// lib/db/utils/issues.ts
// ─────────────────────────────────────────────────────────────────────────────
// Server-side helpers for Issue Reports.
//
// This supports:
// - issue.status = draft | reported | in_review | solved | completed
//     draft      → private to reporter, fully editable — EXCEPT a Store
//                  Closing On Hold issue (linked from store_closing_tasks.
//                  hold_issue_id): every employee of that store can see, edit,
//                  send and later mark it solved, so the held task can't get
//                  stuck behind one person's account. It can't be deleted.
//     reported   → sent to assigned roles
//     in_review  → optional: a manager (ops/finance/it/audit) started working it
//     solved     → the reporter — or any PIC 1 of the issue's store, so it never
//                  gets stuck when the reporter is removed or moved — resolves it
//                  (button locked until In Review; see computeIssuePermissionFlags)
//     completed  → ops gives final confirmation/closure (only reachable from solved)
//   A one-time Berita Acara (BA) photo upload is available to the reporter at
//   ANY status, including draft, independent of status (see setIssueBaAttachments).
// - multiple destination roles through issue_role_assignments
// - backward compatibility with issues.assignedToRoleId as the primary role
// - Operations visibility scoping:
//     ops_area users see operation-routed issues only for their area
//     ops_ho users see all operation-routed issues
// ─────────────────────────────────────────────────────────────────────────────

import { db } from '@/lib/db';
import { issuesPathFor } from '@/lib/auth/access';
import { appBaseUrl } from '@/lib/email/app-url';
import { sendMail } from '@/lib/email/graph-mail';
import { issueEmailVars, renderIssueEmail } from '@/lib/email/issue-emails';
import { getEmailTemplate } from '@/lib/db/utils/email-templates';
import {
  areas,
  employeeTypes,
  issueRoleAssignments,
  issues,
  storeClosingTasks,
  stores,
  userRoles,
  users,
  type Issue,
} from '@/lib/db/schema';
import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { createNotificationsForUsers, getOpsUserIdsForArea, getUserIdsForRole } from './notifications';
import { onlyUsersWhoSeeStore } from './it-only-stores';

export type IssueStatus = 'draft' | 'reported' | 'in_review' | 'completed' | 'solved';

export type IssueAssignedRole = {
  id: number;
  code: string;
  label: string;
};

export type SerializedIssue = {
  id: string;
  title: string;
  description: string;
  userId: string;
  storeId: string;
  status: IssueStatus;
  assignedTo: IssueAssignedRole | null;
  assignedToRoles: IssueAssignedRole[];
  reviewedBy: string | null;
  reviewedAt: Date | null;
  attachmentUrls: string[];
  baAttachmentUrls: string[];
  baUploadedBy: string | null;
  baUploadedAt: Date | null;
  solvedBy: string | null;
  solvedAt: Date | null;
  /** Raised by Ops during a Visit Toko (issues.store_visit_id). */
  storeVisitId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CreateIssueWithRolesInput = {
  title: string;
  description: string;
  userId: string;
  storeId: number;
  assignedToRoleIds: number[];
  status?: IssueStatus;
  attachmentUrls?: string[];
};

const OPS_ROLE_CODES = new Set(['ops', 'operation', 'operations']);

const ISSUE_SELECT = {
  id: issues.id,
  title: issues.title,
  description: issues.description,
  userId: issues.userId,
  storeId: issues.storeId,
  assignedToRoleId: issues.assignedToRoleId,
  status: issues.status,
  attachmentUrls: issues.attachmentUrls,
  baAttachmentUrls: issues.baAttachmentUrls,
  baUploadedBy: issues.baUploadedBy,
  baUploadedAt: issues.baUploadedAt,
  solvedBy: issues.solvedBy,
  solvedAt: issues.solvedAt,
  reviewedBy: issues.reviewedBy,
  reviewedAt: issues.reviewedAt,
  storeVisitId: issues.storeVisitId,
  createdAt: issues.createdAt,
  updatedAt: issues.updatedAt,
};

function uniqueNumbers(values: Array<number | string | null | undefined>): number[] {
  return [...new Set(
    values
      .map((v) => Number(v))
      .filter((v) => Number.isInteger(v) && v > 0),
  )];
}

export function parseAttachmentUrls(v: unknown): string[] {
  if (!v) return [];
  if (Array.isArray(v)) return v as string[];
  try {
    const parsed = JSON.parse(String(v));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function attachmentJson(urls: string[] | undefined): string | null {
  const clean = (urls ?? []).filter((url) => typeof url === 'string' && url.trim().length > 0);
  return clean.length ? JSON.stringify(clean) : null;
}

export async function getAssignableIssueRoles(): Promise<IssueAssignedRole[]> {
  return db
    .select({ id: userRoles.id, code: userRoles.code, label: userRoles.label })
    .from(userRoles)
    .where(and(eq(userRoles.canReceiveIssues, true), eq(userRoles.isActive, true)))
    .orderBy(asc(userRoles.sortOrder), asc(userRoles.id));
}

export async function validateAssignableRoleIds(roleIds: number[]): Promise<IssueAssignedRole[]> {
  const cleanIds = uniqueNumbers(roleIds);
  if (!cleanIds.length) return [];

  return db
    .select({ id: userRoles.id, code: userRoles.code, label: userRoles.label })
    .from(userRoles)
    .where(
      and(
        inArray(userRoles.id, cleanIds),
        eq(userRoles.canReceiveIssues, true),
        eq(userRoles.isActive, true),
      ),
    )
    .orderBy(asc(userRoles.sortOrder), asc(userRoles.id));
}

export async function getOperationIssueRoleIds(): Promise<number[]> {
  const rows = await getAssignableIssueRoles();
  const opsRows = rows.filter((role) => OPS_ROLE_CODES.has(role.code));
  if (opsRows.length) return opsRows.map((role) => role.id);

  // Safe fallback for older seeds where the operations role might be named
  // differently but is the first role allowed to receive issues.
  return rows.slice(0, 1).map((role) => role.id);
}

/**
 * Role ids for Ops + IT + Finance — where a Store Closing "On Hold" issue goes the
 * moment it is submitted. Roles that don't exist / can't receive issues are
 * skipped; Ops falls back like getOperationIssueRoleIds().
 */
export async function getStoreClosingHoldIssueRoleIds(): Promise<number[]> {
  const rows = await getAssignableIssueRoles();
  const ids = new Set(await getOperationIssueRoleIds());
  for (const role of rows) {
    if (role.code === 'it' || role.code === 'finance') ids.add(role.id);
  }
  return [...ids];
}

export async function replaceIssueRoleAssignments(issueId: number, roleIds: number[]): Promise<void> {
  const cleanIds = uniqueNumbers(roleIds);

  await db
    .delete(issueRoleAssignments)
    .where(eq(issueRoleAssignments.issueId, issueId));

  if (!cleanIds.length) return;

  await db.insert(issueRoleAssignments).values(
    cleanIds.map((roleId) => ({ issueId, roleId })),
  );
}

export async function loadIssueAssignedRoles(issueIds: number[]): Promise<Map<number, IssueAssignedRole[]>> {
  const cleanIds = uniqueNumbers(issueIds);
  const result = new Map<number, IssueAssignedRole[]>();
  if (!cleanIds.length) return result;

  const rows = await db
    .select({
      issueId: issueRoleAssignments.issueId,
      id: userRoles.id,
      code: userRoles.code,
      label: userRoles.label,
    })
    .from(issueRoleAssignments)
    .innerJoin(userRoles, eq(userRoles.id, issueRoleAssignments.roleId))
    .where(inArray(issueRoleAssignments.issueId, cleanIds))
    .orderBy(asc(userRoles.sortOrder), asc(userRoles.id));

  for (const row of rows) {
    const list = result.get(row.issueId) ?? [];
    list.push({ id: row.id, code: row.code, label: row.label });
    result.set(row.issueId, list);
  }

  return result;
}

export function serializeIssue(issue: Issue, assignedRoles: IssueAssignedRole[] = []): SerializedIssue {
  return {
    id: String(issue.id),
    title: issue.title,
    description: issue.description,
    userId: issue.userId,
    storeId: String(issue.storeId),
    status: issue.status as IssueStatus,
    assignedTo: assignedRoles[0] ?? null,
    assignedToRoles: assignedRoles,
    reviewedBy: issue.reviewedBy,
    reviewedAt: issue.reviewedAt,
    attachmentUrls: parseAttachmentUrls(issue.attachmentUrls),
    baAttachmentUrls: parseAttachmentUrls(issue.baAttachmentUrls),
    baUploadedBy: issue.baUploadedBy,
    baUploadedAt: issue.baUploadedAt,
    solvedBy: issue.solvedBy,
    solvedAt: issue.solvedAt,
    storeVisitId: issue.storeVisitId ?? null,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
  };
}

// ─── Store Closing On Hold issues ────────────────────────────────────────────
//
// Putting a Store Closing's Open Statement "On Hold" creates a draft issue
// (lib/db/utils/store-closing.ts) and the task stays held until that issue is
// completed. Such an issue belongs to the whole store, not just whoever
// submitted the closing — see computeIssuePermissionFlags.

/** Which of `issueIds` hold a Store Closing task On Hold. */
export async function getStoreClosingHoldIssueIds(issueIds: number[]): Promise<Set<number>> {
  const cleanIds = uniqueNumbers(issueIds);
  if (!cleanIds.length) return new Set();

  const rows = await db
    .select({ issueId: storeClosingTasks.holdIssueId })
    .from(storeClosingTasks)
    .where(inArray(storeClosingTasks.holdIssueId, cleanIds));

  return new Set(rows.map((r) => r.issueId).filter((id): id is number => id != null));
}

/** Every Store Closing On Hold issue of one store (any status). */
export async function getStoreClosingHoldIssueIdsForStore(storeId: number): Promise<number[]> {
  const rows = await db
    .select({ issueId: storeClosingTasks.holdIssueId })
    .from(storeClosingTasks)
    .where(and(eq(storeClosingTasks.storeId, storeId), isNotNull(storeClosingTasks.holdIssueId)));

  return uniqueNumbers(rows.map((r) => r.issueId));
}

/** `employee_types.code` of the store's petty-cash holder — the one who may also close a colleague's issue. */
export const ISSUE_SOLVER_EMPLOYEE_TYPE = 'pic_1';

/**
 * Is this signed-in user a PIC 1 of the issue's store (`employee_types.code = 'pic_1'`
 * and the same home store)? Any such PIC 1 can **Mark as Solved** a store issue
 * — not only the employee who reported it — so an issue never gets stuck because
 * its reporter was removed (hidden stub) or moved to another store. It is the
 * ONLY extra right: no editing, sending, deleting or Berita Acara.
 * Reads the session's fields (`employeeType`, `homeStoreId`).
 */
export function isStorePic1(
  user: { employeeType?: string | null; homeStoreId?: number | string | null },
  storeId: number,
): boolean {
  return (
    user.employeeType === ISSUE_SOLVER_EMPLOYEE_TYPE &&
    user.homeStoreId != null &&
    Number(user.homeStoreId) === storeId
  );
}

export interface IssuePermissionFlags {
  isOwner: boolean;
  /** A Store Closing On Hold issue — shared by the whole store. */
  isStoreClosingHold: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canSendToOps: boolean;
  /** The "Mark as Solved" button is pressable — only once the issue is In Review. */
  canMarkSolved: boolean;
  /** The button is shown at all (locked until In Review, and again after Solved / Completed). */
  showMarkSolved: boolean;
  canUploadBa: boolean;
}

/**
 * Computed employee-facing permission flags for a single issue row.
 *
 * The reporter can edit / send / delete a draft and later mark it solved. For a
 * Store Closing On Hold issue every employee of its store gets the same rights
 * (`sameStore`), except deleting — the held task points at it. The Berita Acara
 * stays the reporter's. A PIC 1 of the issue's store (`isStorePic1`) can mark a
 * sent issue solved too — and nothing else — so it doesn't depend on one account.
 */
export function computeIssuePermissionFlags(
  issue: Pick<Issue, 'userId' | 'status' | 'baAttachmentUrls'>,
  userId: string,
  opts: { isStoreClosingHold?: boolean; sameStore?: boolean; isStorePic1?: boolean } = {},
): IssuePermissionFlags {
  const isOwner = issue.userId === userId;
  const isDraft = issue.status === 'draft';
  const isStoreClosingHold = opts.isStoreClosingHold === true;
  const actsAsReporter = isOwner || (isStoreClosingHold && opts.sameStore === true);
  // Solving is the one right shared beyond the reporter. A draft is still private
  // (showMarkSolved needs !isDraft, and the list never shows others' drafts).
  const canSolveRole = actsAsReporter || opts.isStorePic1 === true;

  return {
    isOwner,
    isStoreClosingHold,
    canEdit: actsAsReporter && isDraft,
    canDelete: isOwner && isDraft && !isStoreClosingHold,
    canSendToOps: actsAsReporter && isDraft,
    canMarkSolved: canSolveRole && issue.status === 'in_review',
    showMarkSolved: canSolveRole && !isDraft,
    canUploadBa: isOwner && !parseAttachmentUrls(issue.baAttachmentUrls).length,
  };
}

export async function serializeIssues(rows: Issue[]): Promise<SerializedIssue[]> {
  const roleMap = await loadIssueAssignedRoles(rows.map((row) => row.id));
  return rows.map((row) => serializeIssue(row, roleMap.get(row.id) ?? []));
}

export async function createIssueWithRoles(input: CreateIssueWithRolesInput): Promise<SerializedIssue> {
  const roles = await validateAssignableRoleIds(input.assignedToRoleIds);
  if (!roles.length) throw new Error('Invalid destination.');

  const [issue] = await db
    .insert(issues)
    .values({
      title: input.title,
      description: input.description,
      userId: input.userId,
      storeId: input.storeId,
      assignedToRoleId: roles[0].id,
      status: input.status ?? 'reported',
      attachmentUrls: attachmentJson(input.attachmentUrls),
      // Explicit, not defaultNow(): the DB session runs in Asia/Jakarta, so a
      // defaultNow() timestamp reads back 7h off (see CLAUDE.md conventions).
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();

  await replaceIssueRoleAssignments(issue.id, roles.map((role) => role.id));

  return serializeIssue(issue, roles);
}

export async function getEmployeeIssues(input: {
  userId: string;
  status?: IssueStatus;
}): Promise<SerializedIssue[]> {
  const conditions = [eq(issues.userId, input.userId)];
  if (input.status) conditions.push(eq(issues.status, input.status));

  const rows = await db
    .select()
    .from(issues)
    .where(and(...conditions))
    .orderBy(desc(issues.createdAt));

  return serializeIssues(rows);
}

export async function updateIssueStatus(input: {
  issueId: number;
  status: IssueStatus;
  reviewedBy: string;
}): Promise<Issue | null> {
  const [updated] = await db
    .update(issues)
    .set({
      status: input.status,
      reviewedBy: input.reviewedBy,
      reviewedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(issues.id, input.issueId))
    .returning();

  return updated ?? null;
}

export async function markIssueSolved(input: {
  issueId: number;
  userId: string;
}): Promise<Issue | null> {
  const [updated] = await db
    .update(issues)
    .set({
      status: 'solved',
      solvedBy: input.userId,
      solvedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(issues.id, input.issueId))
    .returning();

  return updated ?? null;
}

export async function markIssueCompleted(input: {
  issueId: number;
  userId: string;
}): Promise<Issue | null> {
  const [updated] = await db
    .update(issues)
    .set({
      status: 'completed',
      reviewedBy: input.userId,
      reviewedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(issues.id, input.issueId))
    .returning();

  return updated ?? null;
}

export async function setIssueBaAttachments(input: {
  issueId: number;
  userId: string;
  urls: string[];
}): Promise<Issue | null> {
  const json = attachmentJson(input.urls);
  if (!json) return null;

  const [updated] = await db
    .update(issues)
    .set({
      baAttachmentUrls: json,
      baUploadedBy: input.userId,
      baUploadedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(issues.id, input.issueId))
    .returning();

  return updated ?? null;
}

// ─── Notifications ────────────────────────────────────────────────────────────
//
// Every role assigned to receive an issue gets notified through the existing
// generic in-app notifications table. Ops is area-scoped (via the store's
// area, reusing getOpsUserIdsForArea); every other receiving role (finance,
// it, audit, …) is notified as a whole — all its active users, no scoping.

export async function getIssueNotificationRecipients(
  assignedRoles: IssueAssignedRole[],
  storeId: number,
): Promise<string[]> {
  if (!assignedRoles.length) return [];

  const [store] = await db
    .select({ areaId: stores.areaId })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);

  const recipientSets = await Promise.all(
    assignedRoles.map((role) =>
      OPS_ROLE_CODES.has(role.code)
        ? getOpsUserIdsForArea(store?.areaId ?? null)
        : getUserIdsForRole(role.id),
    ),
  );

  // An IT-only test store (DUMMY…) only notifies IT + its own test accounts.
  return onlyUsersWhoSeeStore(recipientSets.flat(), storeId);
}

export async function notifyIssueEvent(input: {
  issueId: number;
  storeId: number;
  assignedRoles: IssueAssignedRole[];
  type: string;
  title: string;
  body?: string;
  excludeUserId?: string;
}): Promise<void> {
  const recipients = await getIssueNotificationRecipients(input.assignedRoles, input.storeId);
  const userIds = recipients.filter((id) => id !== input.excludeUserId);

  // Each role opens the issue inbox of its OWN panel — one /ops/issues link would
  // bounce Finance / Audit to their panel home (proxy.ts RBAC redirect).
  const recipientRows = userIds.length
    ? await db
        .select({ id: users.id, email: users.email, roleCode: userRoles.code })
        .from(users)
        .innerJoin(userRoles, eq(userRoles.id, users.roleId))
        .where(inArray(users.id, userIds))
    : [];

  const idsByPath = new Map<string, string[]>();
  for (const row of recipientRows) {
    const path = issuesPathFor(row.roleCode);
    idsByPath.set(path, [...(idsByPath.get(path) ?? []), row.id]);
  }
  await Promise.all(
    [...idsByPath].map(([link, ids]) =>
      createNotificationsForUsers(ids, { type: input.type, title: input.title, body: input.body, link }),
    ),
  );

  // Email goes out ONLY when an issue is reported (sent to its roles) — the later
  // stages (in review, completed, solved, Berita Acara) stay in-app only.
  if (input.type !== ISSUE_EMAIL_EVENT) return;

  // The email copy never holds up (or fails) the request that raised the event.
  void emailIssueRecipients(recipientRows, input.issueId, input.storeId, input.title, input.body).catch((err) =>
    console.error('[issues] email notification failed:', err),
  );
}

/** The one issue event that is also emailed (every other event is in-app only). */
const ISSUE_EMAIL_EVENT = 'issue_reported';

/** Where the store mailbox's copy links to — the staff app's issue list. */
const STORE_ISSUES_PATH = '/employee/issues';

/**
 * Mails the same recipients as the in-app notification — the ones who have an
 * email set (users.email, optional) — plus the store's own mailbox
 * (stores.email, IT-maintained). The recipients are already scoped: Ops Area
 * only for their own area's stores (Ops HO for all), Finance / IT / Audit as a
 * whole role. One mail per address, so a shared mailbox is not mailed twice. The
 * button opens the recipient's own issue page (signing in first if needed).
 */
async function emailIssueRecipients(
  recipients: { email: string | null; roleCode: string }[],
  issueId: number,
  storeId: number,
  title: string,
  body: string | undefined,
): Promise<void> {
  const [store] = await db
    .select({ storeNo: stores.storeNo, name: stores.name, email: stores.email, areaName: areas.name })
    .from(stores)
    .leftJoin(areas, eq(areas.id, stores.areaId))
    .where(eq(stores.id, storeId))
    .limit(1);

  // address → issues path of the (first) role that owns it
  const pathByAddress = new Map<string, string>();
  for (const r of recipients) {
    const address = r.email?.trim().toLowerCase();
    if (address && !pathByAddress.has(address)) pathByAddress.set(address, issuesPathFor(r.roleCode));
  }
  // The store's mailbox gets a copy too (unless it is already one of the recipients).
  const storeAddress = store?.email?.trim().toLowerCase();
  if (storeAddress && !pathByAddress.has(storeAddress)) pathByAddress.set(storeAddress, STORE_ISSUES_PATH);
  if (!pathByAddress.size) return;

  // The email carries the issue's whole description (the employee's own words / the On Hold reason).
  const [issueRow] = await db
    .select({ description: issues.description })
    .from(issues)
    .where(eq(issues.id, issueId))
    .limit(1);

  const base = appBaseUrl();
  // Subject + HTML are IT-editable (email_templates, /it/email-templates).
  const template = await getEmailTemplate('issue_notification');
  const at = new Date();
  const messageFor = (path: string) =>
    renderIssueEmail(
      template,
      issueEmailVars({
        title,
        body,
        description: issueRow?.description ?? null,
        storeLabel: store ? `${store.storeNo} · ${store.name}` : null,
        areaName: store?.areaName ?? null,
        at,
        link: base ? `${base}${path}` : null,
      }),
    );
  const messages = new Map<string, ReturnType<typeof messageFor>>();

  for (const [to, path] of pathByAddress) {
    let message = messages.get(path);
    if (!message) messages.set(path, (message = messageFor(path)));
    const result = await sendMail({ to, ...message });
    if (!result.success) console.error(`[issues] email to ${to} failed: ${result.error}`);
  }
}

export async function canRoleAccessIssueDestination(input: {
  issueId: number;
  roleIds: number[];
}): Promise<boolean> {
  const cleanRoleIds = uniqueNumbers(input.roleIds);
  if (!cleanRoleIds.length) return false;

  const [row] = await db
    .select({ id: issueRoleAssignments.id })
    .from(issueRoleAssignments)
    .where(
      and(
        eq(issueRoleAssignments.issueId, input.issueId),
        inArray(issueRoleAssignments.roleId, cleanRoleIds),
      ),
    )
    .limit(1);

  return !!row;
}

export async function getOpsVisibleIssues(input: {
  userId: string;
  status?: IssueStatus;
}): Promise<SerializedIssue[]> {
  const [actor] = await db
    .select({
      id: users.id,
      roleId: users.roleId,
      areaId: users.areaId,
      roleCode: userRoles.code,
      employeeTypeCode: employeeTypes.code,
    })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.id, users.roleId))
    .leftJoin(employeeTypes, eq(employeeTypes.id, users.employeeTypeId))
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!actor) return [];

  const statusClause = input.status ? eq(issues.status, input.status) : undefined;

  // Admin/finance/IT and other receiver roles: show issues assigned to their role.
  // Operations gets additional area scoping below.
  const isOpsDestination = OPS_ROLE_CODES.has(actor.roleCode);
  const isOpsHo = actor.employeeTypeCode === 'ops_ho';
  const isOpsArea = actor.employeeTypeCode === 'ops_area';

  const baseConditions = [eq(issueRoleAssignments.roleId, actor.roleId)];
  if (statusClause) baseConditions.push(statusClause);

  const query = db
    .select(ISSUE_SELECT)
    .from(issues)
    .innerJoin(issueRoleAssignments, eq(issueRoleAssignments.issueId, issues.id))
    .innerJoin(stores, eq(stores.id, issues.storeId));

  let rows: Issue[];

  if (isOpsDestination && isOpsArea) {
    rows = await query
      .where(
        and(
          ...baseConditions,
          actor.areaId ? eq(stores.areaId, actor.areaId) : eq(stores.areaId, -1),
        ),
      )
      .orderBy(desc(issues.createdAt)) as Issue[];
  } else if (isOpsDestination && isOpsHo) {
    rows = await query
      .where(and(...baseConditions))
      .orderBy(desc(issues.createdAt)) as Issue[];
  } else if (actor.roleCode === 'it') {
    rows = statusClause
      ? await query.where(statusClause).orderBy(desc(issues.createdAt)) as Issue[]
      : await query.orderBy(desc(issues.createdAt)) as Issue[];
  } else {
    rows = await query
      .where(and(...baseConditions))
      .orderBy(desc(issues.createdAt)) as Issue[];
  }

  // Inner joins can duplicate issues when one issue has multiple matching routes.
  const unique = new Map<number, Issue>();
  for (const issue of rows) unique.set(issue.id, issue);

  return serializeIssues([...unique.values()]);
}

// lib/db/utils/issue-deletion.ts
//
// IT's permanent delete of an issue — any status, whoever reported it, wherever
// it is routed (`DELETE /api/it/issues/[id]`). Nothing is kept:
//
//   • issue_role_assignments go with it (ON DELETE CASCADE).
//   • daily_reports.issue_id that point at it are set NULL (the report stays).
//   • A Store Closing task it holds On Hold is reopened first — exactly like
//     completing the issue would (`reopenStoreClosingHoldForIssue`) — so the
//     task is never left stuck On Hold with no issue to resolve; every
//     store_closing_tasks.hold_issue_id pointing at it is then cleared.
//   • Its photos / Berita Acara files are removed from NOS after the rows are
//     gone (best effort — a storage failure never undoes the delete).
//
// Notifications about issues carry no related id (they link to the role's
// inbox), so they are left as they are.

import { eq } from 'drizzle-orm';

import { db } from '@/lib/db';
import { dailyReports, issues, storeClosingTasks } from '@/lib/db/schema';
import { deleteFromStorage } from '@/lib/storage';
import { parseAttachmentUrls } from './issues';

export type DeleteIssueResult =
  | { success: true; data: { issueId: number; reopenedStoreClosingTaskIds: number[]; filesRemoved: number } }
  | { success: false; error: string; status: number };

export async function deleteIssuePermanently(issueId: number): Promise<DeleteIssueResult> {
  const [issue] = await db
    .select({
      id: issues.id,
      title: issues.title,
      storeId: issues.storeId,
      status: issues.status,
      attachmentUrls: issues.attachmentUrls,
      baAttachmentUrls: issues.baAttachmentUrls,
    })
    .from(issues)
    .where(eq(issues.id, issueId))
    .limit(1);

  if (!issue) return { success: false, error: 'Issue not found', status: 404 };

  const reopened = await db.transaction(async (tx) => {
    const held = await tx
      .select({
        id: storeClosingTasks.id,
        isOnHold: storeClosingTasks.isOnHold,
        status: storeClosingTasks.status,
      })
      .from(storeClosingTasks)
      .where(eq(storeClosingTasks.holdIssueId, issueId));

    const now = new Date();
    const reopenedIds: number[] = [];

    for (const task of held) {
      if (task.isOnHold && task.status === 'pending') {
        await tx
          .update(storeClosingTasks)
          .set({
            status: 'in_progress',
            isOnHold: false,
            openStatementDecision: null,
            holdResolvedAt: now,
            reopenedAt: now,
            holdIssueId: null,
            updatedAt: now,
          })
          .where(eq(storeClosingTasks.id, task.id));
        reopenedIds.push(task.id);
      } else {
        await tx
          .update(storeClosingTasks)
          .set({ holdIssueId: null, updatedAt: now })
          .where(eq(storeClosingTasks.id, task.id));
      }
    }

    await tx
      .update(dailyReports)
      .set({ issueId: null, updatedAt: now })
      .where(eq(dailyReports.issueId, issueId));

    // issue_role_assignments cascade.
    await tx.delete(issues).where(eq(issues.id, issueId));

    return reopenedIds;
  });

  const files = [
    ...parseAttachmentUrls(issue.attachmentUrls),
    ...parseAttachmentUrls(issue.baAttachmentUrls),
  ];
  if (files.length) {
    try {
      await deleteFromStorage(files);
    } catch (err) {
      console.warn(`[deleteIssuePermanently] issue ${issueId}: could not remove files`, err);
    }
  }

  console.warn(
    `[deleteIssuePermanently] issue ${issueId} (${issue.status}, store ${issue.storeId}) "${issue.title}" deleted` +
      (reopened.length ? `; Store Closing task(s) reopened: ${reopened.join(', ')}` : ''),
  );

  return {
    success: true,
    data: { issueId, reopenedStoreClosingTaskIds: reopened, filesRemoved: files.length },
  };
}

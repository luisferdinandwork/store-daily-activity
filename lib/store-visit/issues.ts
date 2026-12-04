// lib/store-visit/issues.ts
//
// Issues Ops raises during a Visit Toko (client-safe rules). An issue written on the
// visit form is sent in the SAME request as the visit and saved in the same
// transaction (`issues.store_visit_id`, migration 0058): it belongs to the VISITED
// store, starts In Review (Ops found it on site, nothing to review), the store's
// PIC 1 marks it Solved after fixing it, and Ops may close it (Completed) straight
// from In Review — e.g. after checking it on the next visit.
// Texts follow the staff "Report an Issue" form (title 3–120, description 10–2000).

import { ISSUE_DESCRIPTION_MAX, ISSUE_TITLE_MAX } from '@/lib/issue-templates';

/** Most issues one visit can raise. */
export const VISIT_ISSUE_MAX = 5;
/** Most photos per issue (camera only). */
export const VISIT_ISSUE_PHOTO_MAX = 3;
export const VISIT_ISSUE_TITLE_MIN = 3;
export const VISIT_ISSUE_DESCRIPTION_MIN = 10;
export { ISSUE_DESCRIPTION_MAX as VISIT_ISSUE_DESCRIPTION_MAX, ISSUE_TITLE_MAX as VISIT_ISSUE_TITLE_MAX };

/** The multipart field of photo `n` (0-based) of issue `i` (0-based). */
export const visitIssuePhotoField = (i: number, n: number) => `issue-${i}-${n}`;

/** One issue as the form sends it inside the visit's `data` JSON. */
export interface VisitIssueInput {
  title: string;
  description: string;
  roleIds: number[];
  /** How many photos follow as `issue-<i>-<n>` files. */
  photos: number;
}

/** First problem with one issue's texts / destinations, else null. */
export function visitIssueProblem(issue: { title: string; description: string; roleIds: number[] }): string | null {
  const title = issue.title.trim();
  const description = issue.description.trim();
  if (title.length < VISIT_ISSUE_TITLE_MIN) return `Judul issue minimal ${VISIT_ISSUE_TITLE_MIN} karakter.`;
  if (title.length > ISSUE_TITLE_MAX) return `Judul issue maksimal ${ISSUE_TITLE_MAX} karakter.`;
  if (description.length < VISIT_ISSUE_DESCRIPTION_MIN) return `Deskripsi issue minimal ${VISIT_ISSUE_DESCRIPTION_MIN} karakter.`;
  if (description.length > ISSUE_DESCRIPTION_MAX) return `Deskripsi issue maksimal ${ISSUE_DESCRIPTION_MAX.toLocaleString('id-ID')} karakter.`;
  if (!issue.roleIds.length) return 'Pilih tujuan issue.';
  return null;
}

/**
 * Reads the `issues` array of the visit's `data` JSON. Missing / empty = no issues.
 * Texts are trimmed; role ids de-duplicated (checked against the DB by the route).
 */
export function parseVisitIssues(raw: unknown): { issues: VisitIssueInput[] } | { error: string } {
  if (raw == null) return { issues: [] };
  if (!Array.isArray(raw)) return { error: 'Data issue tidak valid.' };
  if (raw.length > VISIT_ISSUE_MAX) return { error: `Maksimal ${VISIT_ISSUE_MAX} issue per visit.` };
  const out: VisitIssueInput[] = [];
  for (const [index, item] of raw.entries()) {
    if (!item || typeof item !== 'object') return { error: 'Data issue tidak valid.' };
    const it = item as Record<string, unknown>;
    if (typeof it.title !== 'string' || typeof it.description !== 'string') return { error: 'Data issue tidak valid.' };
    const roleIds = Array.isArray(it.roleIds)
      ? [...new Set(it.roleIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
      : [];
    const photos = Number(it.photos ?? 0);
    if (!Number.isInteger(photos) || photos < 0 || photos > VISIT_ISSUE_PHOTO_MAX) return { error: `Issue ${index + 1}: maksimal ${VISIT_ISSUE_PHOTO_MAX} foto.` };
    const issue = { title: it.title.trim(), description: it.description.trim(), roleIds, photos };
    const problem = visitIssueProblem(issue);
    if (problem) return { error: `Issue ${index + 1}: ${problem}` };
    out.push(issue);
  }
  return { issues: out };
}

/** An issue raised on a visit, as the result sheet and the next visit read it. */
export interface VisitIssueView {
  id: number;
  title: string;
  description: string;
  status: 'reported' | 'in_review' | 'solved' | 'completed' | 'draft';
  photos: string[];
  roles: { id: number; code: string; label: string }[];
  reporterName: string | null;
  visitId: string | null;
  createdAt: string;
  solvedAt: string | null;
  solvedByName: string | null;
  /** Ops may close it now (Completed) — In Review or Solved, routed to Ops. */
  canComplete: boolean;
}

/** Still waiting on the store or on Ops (not Completed). */
export const isOpenVisitIssue = (status: VisitIssueView['status']) => status !== 'completed';

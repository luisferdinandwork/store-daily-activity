// scripts/test-visit-issues.ts
//
// Issues Ops raises during a Visit Toko (lib/store-visit/issues.ts,
// lib/db/utils/visit-issues.ts, migration 0058). Pure rules first, then the DB side
// on STAGING with disposable rows on DUMMY-001 (a visit + issues titled "[VISIT-ISSUE-TEST]",
// removed again). Nothing is announced: no notification or e-mail is sent.
//
//   npm run test:visit-issues

import './lib/not-production';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';

import { db, pool } from '@/lib/db';
import { issueRoleAssignments, issues, stores, storeVisits, users } from '@/lib/db/schema';
import { computeIssuePermissionFlags, getOperationIssueRoleIds, serializeIssue, validateAssignableRoleIds } from '@/lib/db/utils/issues';
import { listVisitIssues, saveVisitWithIssues, storePicUserIds } from '@/lib/db/utils/visit-issues';
import { parseVisitIssues, visitIssueProblem, VISIT_ISSUE_MAX } from '@/lib/store-visit/issues';
import { applyScopeFilters, DEFAULT_FILTERS, visitCloseAllowed, type InboxIssue } from '@/lib/issue-inbox';
import { VISIT_FIELD_TASKS } from '@/lib/store-visit/fields';

const MARK = '[VISIT-ISSUE-TEST]';
let checks = 0;
const check = (label: string, value: unknown, expected: unknown) => {
  assert.deepEqual(value, expected, label);
  checks++;
  console.log(`PASS ${label}`);
};

function pure() {
  check('no issues field = no issues', parseVisitIssues(undefined), { issues: [] });
  check('not an array is refused', 'error' in parseVisitIssues({}), true);
  const ok = { title: '  Lampu rusak ', description: ' Lampu display depan mati sejak pagi ', roleIds: [2, 2, '3', -1], photos: 2 };
  check('texts trimmed, roles de-duplicated', parseVisitIssues([ok]), {
    issues: [{ title: 'Lampu rusak', description: 'Lampu display depan mati sejak pagi', roleIds: [2, 3], photos: 2 }],
  });
  check(`more than ${VISIT_ISSUE_MAX} refused`, 'error' in parseVisitIssues(Array(VISIT_ISSUE_MAX + 1).fill(ok)), true);
  check('4 photos refused', 'error' in parseVisitIssues([{ ...ok, photos: 4 }]), true);
  check('short title refused', visitIssueProblem({ title: 'ab', description: 'cukup panjang deskripsinya', roleIds: [1] }) !== null, true);
  check('short description refused', visitIssueProblem({ title: 'Judul', description: 'pendek', roleIds: [1] }) !== null, true);
  check('no destination refused', visitIssueProblem({ title: 'Judul', description: 'cukup panjang deskripsinya', roleIds: [] }) !== null, true);
  check('error names the issue number', (parseVisitIssues([ok, { ...ok, title: 'x' }]) as { error: string }).error.startsWith('Issue 2:'), true);

  check('Ops may close a visit issue from In Review', visitCloseAllowed({ status: 'in_review', storeVisitId: 'v' }, true), true);
  check('…not where the panel cannot close', visitCloseAllowed({ status: 'in_review', storeVisitId: 'v' }, false), false);
  check('…not a store issue', visitCloseAllowed({ status: 'in_review', storeVisitId: null }, true), false);
  check('…not once Completed', visitCloseAllowed({ status: 'completed', storeVisitId: 'v' }, true), false);

  const base: Omit<InboxIssue, 'id' | 'storeVisitId'> = { title: 't', description: 'd', status: 'in_review', attachmentUrls: [], baAttachmentUrls: [], baUploadedAt: null, solvedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), reviewedAt: null, reviewedBy: null, store: { id: '1', name: 'S', areaId: null, areaName: null }, reporter: { id: 'u', name: 'R', nik: 'N' } };
  const list: InboxIssue[] = [{ ...base, id: '1', storeVisitId: 'v1' }, { ...base, id: '2', storeVisitId: null }];
  check('source filter: visit', applyScopeFilters(list, { ...DEFAULT_FILTERS, source: 'visit' }).map((i) => i.id), ['1']);
  check('source filter: store', applyScopeFilters(list, { ...DEFAULT_FILTERS, source: 'store' }).map((i) => i.id), ['2']);
  check('search finds "dari visit"', applyScopeFilters(list, { ...DEFAULT_FILTERS, search: 'dari visit' }).map((i) => i.id), ['1']);
}

const visitIds: string[] = [];
async function cleanup() {
  await db.delete(issues).where(sql`${issues.title} like ${`${MARK}%`}`);
  if (visitIds.length) await db.delete(storeVisits).where(inArray(storeVisits.id, visitIds));
}

async function dbChecks() {
  const { rows } = await pool.query('select current_database() as db');
  assert.ok(String(rows[0].db).endsWith('-staging'), `refusing to write to ${rows[0].db} — staging only`);

  const [dummy] = await db.select().from(stores).where(eq(stores.storeNo, 'DUMMY-001')).limit(1);
  assert.ok(dummy, 'DUMMY-001 not found');
  const [ops] = await db.select().from(users).where(eq(users.nik, 'OPS-DUMMY-001')).limit(1);
  assert.ok(ops, 'OPS-DUMMY-001 not found');
  const roles = await validateAssignableRoleIds(await getOperationIssueRoleIds());
  assert.ok(roles.length, 'no Ops issue role');

  const at = new Date();
  const visitId = randomUUID();
  visitIds.push(visitId);
  const visit = {
    id: visitId, storeId: dummy.id, visitedBy: ops.id, visitedAt: at,
    photoUrl: 'https://example.invalid/visit-issue-test.jpg',
    photoGeo: { lat: 0, lng: 0, accuracy: 5, capturedAt: at.toISOString() },
    lat: '0', lng: '0', accuracy: '5', distanceM: 1, tasks: VISIT_FIELD_TASKS, answers: {}, notes: '',
  };
  const items = [
    { title: `${MARK} Lampu display mati`, description: 'Lampu display depan mati sejak pagi.', roles, photoUrls: ['https://example.invalid/a.jpg'] },
    { title: `${MARK} Rak sepatu goyang`, description: 'Rak sepatu dekat kasir goyang, perlu dikencangkan.', roles, photoUrls: [] },
  ];

  const saved = await saveVisitWithIssues(visit, items);
  check('visit saved', saved.created?.id, visitId);
  check('two issues created', saved.issueIds.length, 2);

  const rowsNow = await db.select().from(issues).where(inArray(issues.id, saved.issueIds));
  check('every issue In Review', rowsNow.map((r) => r.status), ['in_review', 'in_review']);
  check('reviewed by the reporter', rowsNow.every((r) => r.reviewedBy === ops.id && r.userId === ops.id), true);
  check('linked to the visit + visited store', rowsNow.every((r) => r.storeVisitId === visitId && r.storeId === dummy.id), true);
  check('photo kept', rowsNow.find((r) => r.title.includes('Lampu'))?.attachmentUrls, JSON.stringify(['https://example.invalid/a.jpg']));
  const routed = await db.select().from(issueRoleAssignments).where(inArray(issueRoleAssignments.issueId, saved.issueIds));
  check('routed to Ops', routed.length, saved.issueIds.length * roles.length);
  check('serializeIssue carries storeVisitId', serializeIssue(rowsNow[0]).storeVisitId, visitId);

  const retry = await saveVisitWithIssues(visit, items);
  check('retry with the same id creates nothing', retry, { created: null, issueIds: [] });
  check('still two issues for the visit', (await listVisitIssues({ visitId })).length, 2);

  const byVisit = await listVisitIssues({ visitId });
  check('Ops can close them', byVisit.every((i) => i.canComplete), true);
  check('reporter name shown', byVisit.every((i) => i.reporterName === ops.name), true);
  const open = await listVisitIssues({ storeId: dummy.id });
  check("store's open visit issues include both", saved.issueIds.every((id) => open.some((i) => i.id === id)), true);

  // The staff side: a PIC 1 of the store can mark it solved right away, nothing else.
  const flags = computeIssuePermissionFlags(rowsNow[0], 'some-pic-1', { sameStore: true, isStorePic1: true });
  check('PIC 1 can mark Solved at once', flags.canMarkSolved, true);
  check('PIC 1 cannot edit / delete', [flags.canEdit, flags.canDelete, flags.canSendToOps], [false, false, false]);
  const sa = computeIssuePermissionFlags(rowsNow[0], 'some-sa', { sameStore: true, isStorePic1: false });
  check('SA cannot mark Solved', sa.showMarkSolved, false);

  const pics = await storePicUserIds(dummy.id);
  const picRows = pics.length ? await db.select({ homeStoreId: users.homeStoreId }).from(users).where(inArray(users.id, pics)) : [];
  check('PIC recipients all belong to DUMMY-001', picRows.every((r) => r.homeStoreId === dummy.id), true);

  await db.update(issues).set({ status: 'completed' }).where(eq(issues.id, saved.issueIds[0]));
  const openAfter = await listVisitIssues({ storeId: dummy.id });
  check('a Completed one leaves the open list', openAfter.some((i) => i.id === saved.issueIds[0]), false);

  // Both land or neither: a bad role id rolls the visit back too.
  const badVisitId = randomUUID();
  visitIds.push(badVisitId);
  await assert.rejects(saveVisitWithIssues({ ...visit, id: badVisitId }, [{ ...items[0], roles: [{ id: 987654321, code: 'x', label: 'x' }] }]));
  const [ghost] = await db.select({ id: storeVisits.id }).from(storeVisits).where(eq(storeVisits.id, badVisitId));
  check('failed issue insert leaves no visit behind', ghost, undefined);

  // Deleting a visit keeps its issues (store_visit_id → NULL).
  await db.delete(storeVisits).where(eq(storeVisits.id, visitId));
  const orphan = await db.select({ v: issues.storeVisitId }).from(issues).where(inArray(issues.id, saved.issueIds));
  check('issues survive their visit, unlinked', orphan.map((r) => r.v), [null, null]);
}

async function main() {
  pure();
  try {
    await dbChecks();
  } finally {
    await cleanup();
    await pool.end();
  }
  console.log(`\n${checks} checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

// lib/store-closing-correction-http.ts
//
// Request handling behind "Koreksi Store Closing", shared by Finance's endpoint
// (/api/finance/store-closing-correction) and IT's (/api/ops/store-closing-correction).
// Each route does its own role check and passes the user + the role the
// correction is recorded as; everything else is identical.
//
// GET  ?from&to[&storeId]               → { closings, stores }  submitted closings of the period
// GET  ?taskId=                         → { detail }            one closing + every correction
// GET  ?view=history&from&to[&storeId]  → { history }           every correction made in the period
// POST { taskId, version, values, reason, attachments }         → { detail }
// POST …/upload  multipart { taskId, file }                     → { attachment }  (proof file, not saved yet)

import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/lib/db';
import { storeClosingTasks, stores } from '@/lib/db/schema';
import {
  applyClosingCorrection,
  getClosingCorrectionDetail,
  listCorrectableClosings,
  listCorrectionHistory,
  listCorrectionStores,
} from '@/lib/db/utils/store-closing-correction';
import { isStoreHidden } from '@/lib/db/utils/it-only-stores';
import { jakartaDateKey } from '@/lib/day-bucket';
import { isIsoDay, shiftDate, todayJakarta } from '@/lib/finance/dates';
import { isStorageUrl, uploadToStorage } from '@/lib/storage';
import { validateImageOrDocument } from '@/lib/upload-validation';
import {
  CORRECTION_ATTACHMENT_MAX_BYTES,
  CORRECTION_LIST_MAX_DAYS,
  parseAttachments,
  parseCorrectionValues,
  reasonProblem,
  type CorrectionRole,
} from '@/lib/store-closing-correction';

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

function parsePeriod(req: NextRequest): { from: string; to: string; storeId: number | null } | string {
  const p = req.nextUrl.searchParams;
  const today = todayJakarta();
  const from = p.get('from') ?? `${today.slice(0, 8)}01`;
  const to = p.get('to') ?? today;
  if (!isIsoDay(from) || !isIsoDay(to)) return 'Invalid date. Use YYYY-MM-DD.';
  if (from > to) return '"from" must not be after "to".';
  if (shiftDate(from, CORRECTION_LIST_MAX_DAYS - 1) < to) return `Periode maksimal ${CORRECTION_LIST_MAX_DAYS} hari.`;
  const rawStore = p.get('storeId');
  const storeId = rawStore ? Number(rawStore) : null;
  if (storeId !== null && (!Number.isInteger(storeId) || storeId <= 0)) return 'Invalid storeId.';
  return { from, to, storeId };
}

export async function handleClosingCorrectionGet(req: NextRequest, logTag: string) {
  try {
    const rawTask = req.nextUrl.searchParams.get('taskId');
    if (rawTask != null) {
      const taskId = Number(rawTask);
      if (!Number.isInteger(taskId) || taskId <= 0) return fail('Invalid taskId.', 400);
      const detail = await getClosingCorrectionDetail(taskId);
      if (!detail) return fail('Store Closing tidak ditemukan atau belum disubmit.', 404);
      return NextResponse.json({ success: true, detail });
    }

    const period = parsePeriod(req);
    if (typeof period === 'string') return fail(period, 400);

    if (req.nextUrl.searchParams.get('view') === 'history') {
      return NextResponse.json({ success: true, history: await listCorrectionHistory(period) });
    }
    const [closings, storeOptions] = await Promise.all([listCorrectableClosings(period), listCorrectionStores()]);
    return NextResponse.json({ success: true, closings, stores: storeOptions });
  } catch (err) {
    console.error(`[GET ${logTag}]`, err);
    return fail('Internal server error', 500);
  }
}

export async function handleClosingCorrectionPost(
  req: NextRequest,
  actor: { userId: string; role: CorrectionRole },
  logTag: string,
) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Invalid JSON body.', 400);
  }

  const taskId = Number(body.taskId);
  if (!Number.isInteger(taskId) || taskId <= 0) return fail('Invalid taskId.', 400);
  if (typeof body.version !== 'string' || !body.version) return fail('Versi data tidak ada — buka ulang Store Closing ini.', 400);

  const values = parseCorrectionValues(body.values);
  if (!values.ok) return fail(values.error, 400);
  const reason = typeof body.reason === 'string' ? body.reason : '';
  const badReason = reasonProblem(reason);
  if (badReason) return fail(badReason, 400);
  const attachments = parseAttachments(body.attachments, isStorageUrl);
  if (!attachments.ok) return fail(attachments.error, 400);

  try {
    const result = await applyClosingCorrection({
      taskId,
      after: values.value,
      reason,
      attachments: attachments.value,
      version: body.version,
      userId: actor.userId,
      role: actor.role,
    });
    if (!result.success) return fail(result.error, result.status);
    return NextResponse.json({ success: true, detail: result.data });
  } catch (err) {
    console.error(`[POST ${logTag}]`, err);
    return fail('Internal server error', 500);
  }
}

const slug = (v: string) =>
  v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

const ALLOWED = new Set(['jpg', 'png', 'webp', 'pdf']);

/** Stores one proof file in NOS and hands its URL back; the correction POST attaches it. */
export async function handleClosingCorrectionUpload(req: NextRequest, logTag: string) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('File tidak terbaca. Coba unggah ulang.', 400);
  }

  const taskId = Number(form.get('taskId'));
  const file = form.get('file');
  if (!Number.isInteger(taskId) || taskId <= 0) return fail('Invalid taskId.', 400);
  if (!(file instanceof File) || file.size === 0) return fail('Pilih file dulu.', 400);
  if (file.size > CORRECTION_ATTACHMENT_MAX_BYTES) {
    return fail(`File terlalu besar (maksimal ${CORRECTION_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB).`, 413);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const sniffed = validateImageOrDocument(buffer, file.type === 'application/pdf' ? 'application/pdf' : '');
  if (!sniffed || !ALLOWED.has(sniffed.ext)) return fail('Format tidak didukung. Gunakan PDF, JPG, PNG, atau WebP.', 415);

  try {
    const [task] = await db
      .select({ storeId: storeClosingTasks.storeId, date: storeClosingTasks.date, storeNo: stores.storeNo })
      .from(storeClosingTasks)
      .innerJoin(stores, eq(stores.id, storeClosingTasks.storeId))
      .where(eq(storeClosingTasks.id, taskId))
      .limit(1);
    if (!task || (await isStoreHidden(task.storeId))) return fail('Store Closing tidak ditemukan.', 404);

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const url = await uploadToStorage(
      buffer,
      `store-closing-correction/${slug(task.storeNo)}/${jakartaDateKey(task.date)}/lampiran_${stamp}.${sniffed.ext}`,
      sniffed.mime,
    );
    return NextResponse.json({
      success: true,
      attachment: { url, name: file.name.slice(0, 120), kind: sniffed.ext === 'pdf' ? 'pdf' : 'image' },
    });
  } catch (err) {
    console.error(`[POST ${logTag}/upload]`, err);
    return fail('Gagal mengunggah file. Coba lagi.', 500);
  }
}

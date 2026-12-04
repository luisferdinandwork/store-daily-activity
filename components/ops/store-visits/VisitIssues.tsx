'use client';
// components/ops/store-visits/VisitIssues.tsx
//
// Issues Ops raises during a Visit Toko (rules: lib/store-visit/issues.ts).
// - VisitIssueSection: the optional "Issue toko" card on the visit form — write up to
//   5 issues (title, description, Kirim ke, up to 3 camera photos, template chips).
//   Nothing is saved until the visit is sent: the issues travel in the same request.
// - VisitIssueList: issues already raised (the store's open ones on the next visit,
//   or one visit's issues on the Report's result sheet) with their live status and,
//   where Ops may, a "Tutup issue" button (Completed straight from In Review).

import { useEffect, useState } from 'react';
import { Camera, Check, ChevronDown, Loader2, Pencil, Plus, Trash2, X, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { StatusBadge } from '@/components/issues/shared';
import { fetchAssignableRoles, fetchIssueTemplates, type AssignableRole } from '@/lib/issues';
import type { IssueTemplateDto } from '@/lib/issue-templates';
import { jakartaDateKey, jakartaTime } from '@/lib/day-bucket';
import {
  VISIT_ISSUE_DESCRIPTION_MAX,
  VISIT_ISSUE_MAX,
  VISIT_ISSUE_PHOTO_MAX,
  VISIT_ISSUE_TITLE_MAX,
  visitIssueProblem,
  type VisitIssueView,
} from '@/lib/store-visit/issues';

export type IssuePhoto = { file: File; preview: string };
export interface IssueDraft {
  key: string;
  title: string;
  description: string;
  roleIds: number[];
  photos: IssuePhoto[];
}

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now() + Math.random()));
const isOpsRole = (r: AssignableRole) => r.code === 'ops' || r.code === 'operation' || r.code === 'operations';

/** The visit form's issue card. The parent owns the drafts and the camera. */
export function VisitIssueSection({
  issues, editing, onChange, onEdit, onTakePhoto, disabled,
}: {
  issues: IssueDraft[];
  /** The issue open in the editor (new or an existing draft), or null. */
  editing: IssueDraft | null;
  onChange: (issues: IssueDraft[]) => void;
  onEdit: (draft: IssueDraft | null) => void;
  /** Opens the camera; the parent adds the photo to `editing`. */
  onTakePhoto: () => void;
  disabled?: boolean;
}) {
  const [roles, setRoles] = useState<AssignableRole[] | null>(null);
  const [templates, setTemplates] = useState<IssueTemplateDto[]>([]);
  const [loadError, setLoadError] = useState('');

  // Destinations + templates are only needed once Ops starts writing an issue.
  const wantsData = !!editing || issues.length > 0;
  useEffect(() => {
    if (!wantsData || roles) return;
    let alive = true;
    Promise.all([fetchAssignableRoles(), fetchIssueTemplates().catch(() => [])])
      .then(([r, t]) => { if (alive) { setRoles(r); setTemplates(t); } })
      .catch(() => { if (alive) setLoadError('Tujuan issue gagal dimuat. Coba lagi.'); });
    return () => { alive = false; };
  }, [wantsData, roles]);

  const defaultRoleIds = (roles ?? []).filter(isOpsRole).map((r) => r.id);
  const roleLabel = (id: number) => roles?.find((r) => r.id === id)?.label ?? '…';

  function startNew() {
    onEdit({ key: newKey(), title: '', description: '', roleIds: defaultRoleIds, photos: [] });
  }
  // Roles load after "Tambah issue" is pressed — fill the default destination then.
  useEffect(() => {
    if (editing && roles && !editing.roleIds.length && !issues.some((i) => i.key === editing.key) && defaultRoleIds.length) {
      onEdit({ ...editing, roleIds: defaultRoleIds });
    }
  }, [roles]); // eslint-disable-line react-hooks/exhaustive-deps

  function save() {
    if (!editing) return;
    const draft = { ...editing, title: editing.title.trim(), description: editing.description.trim() };
    const problem = visitIssueProblem(draft);
    if (problem) { toast.error(problem); return; }
    const exists = issues.some((i) => i.key === draft.key);
    onChange(exists ? issues.map((i) => (i.key === draft.key ? draft : i)) : [...issues, draft]);
    onEdit(null);
  }
  function remove(key: string) {
    onChange(issues.filter((i) => i.key !== key));
    if (editing?.key === key) onEdit(null);
  }

  const full = issues.length >= VISIT_ISSUE_MAX;

  return (
    <div className={cn('space-y-3 rounded-2xl border bg-white p-4', issues.length ? 'border-sky-200' : 'border-slate-200')}>
      <div className="flex items-start gap-2.5">
        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold', issues.length ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-600')}>
          {issues.length ? issues.length : <AlertTriangle className="h-3.5 w-3.5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold leading-6 text-slate-900">Issue toko <span className="text-xs font-medium text-slate-500">opsional</span></h3>
          <p className="text-xs leading-5 text-slate-500">Masalah yang harus diperbaiki toko. Issue masuk ke daftar issue toko ini (status In Review) dan dikirim bersama visit.</p>
        </div>
      </div>

      {issues.length > 0 && (
        <ul className="space-y-2">
          {issues.map((issue, index) => (
            <li key={issue.key} className={cn('rounded-xl border p-3', editing?.key === issue.key ? 'border-sky-300 bg-sky-50/50' : 'border-slate-200 bg-slate-50')}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-snug text-slate-900">{index + 1}. {issue.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-slate-600">{issue.description}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Kirim ke {issue.roleIds.map(roleLabel).join(', ')}
                    {issue.photos.length > 0 && <> · {issue.photos.length} foto</>}
                  </p>
                </div>
                <button type="button" disabled={disabled} aria-label="Ubah issue" onClick={() => onEdit({ ...issue })} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600"><Pencil className="h-4 w-4" /></button>
                <button type="button" disabled={disabled} aria-label="Hapus issue" onClick={() => remove(issue.key)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-rose-600"><Trash2 className="h-4 w-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <IssueEditor
          draft={editing}
          isNew={!issues.some((i) => i.key === editing.key)}
          roles={roles}
          templates={templates}
          loadError={loadError}
          disabled={disabled}
          onChange={onEdit}
          onTakePhoto={onTakePhoto}
          onSave={save}
          onCancel={() => onEdit(null)}
        />
      ) : (
        <button
          type="button"
          disabled={disabled || full}
          onClick={startNew}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-sky-200 bg-sky-50/50 px-3 text-sm font-semibold text-sky-700 active:bg-sky-50 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />{full ? `Maksimal ${VISIT_ISSUE_MAX} issue per visit` : issues.length ? 'Tambah issue lain' : 'Tambah issue'}
        </button>
      )}
    </div>
  );
}

function IssueEditor({
  draft, isNew, roles, templates, loadError, disabled, onChange, onTakePhoto, onSave, onCancel,
}: {
  draft: IssueDraft;
  isNew: boolean;
  roles: AssignableRole[] | null;
  templates: IssueTemplateDto[];
  loadError: string;
  disabled?: boolean;
  onChange: (d: IssueDraft) => void;
  onTakePhoto: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const set = (patch: Partial<IssueDraft>) => onChange({ ...draft, ...patch });
  const toggleRole = (id: number) => set({ roleIds: draft.roleIds.includes(id) ? draft.roleIds.filter((r) => r !== id) : [...draft.roleIds, id] });
  function applyTemplate(t: IssueTemplateDto) {
    const valid = t.assignedRoleIds.filter((id) => roles?.some((r) => r.id === id));
    set({ title: t.title ?? draft.title, description: t.description ?? draft.description, roleIds: valid.length ? valid : draft.roleIds });
  }
  const ready = !visitIssueProblem({ title: draft.title, description: draft.description, roleIds: draft.roleIds });

  return (
    <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/40 p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-sky-700">{isNew ? 'Issue baru' : 'Ubah issue'}</p>

      {templates.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {templates.map((t) => (
            <button key={t.id} type="button" disabled={disabled} onClick={() => applyTemplate(t)} className="min-h-9 shrink-0 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 active:bg-slate-50">{t.name}</button>
          ))}
        </div>
      )}

      <label className="block space-y-1">
        <span className="text-xs font-semibold text-slate-700">Judul</span>
        <input value={draft.title} maxLength={VISIT_ISSUE_TITLE_MAX} onChange={(e) => set({ title: e.target.value })} placeholder="Contoh: Lampu display rusak" className="block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-base focus:outline-none focus:ring-2 focus:ring-sky-200" />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-semibold text-slate-700">Deskripsi</span>
        <textarea rows={4} value={draft.description} maxLength={VISIT_ISSUE_DESCRIPTION_MAX} onChange={(e) => set({ description: e.target.value })} placeholder="Apa masalahnya, di mana, dan apa yang perlu dilakukan toko…" className="block w-full resize-y rounded-xl border border-slate-200 bg-white p-3 text-base leading-6 focus:outline-none focus:ring-2 focus:ring-sky-200" />
        <span className="block text-right text-xs tabular-nums text-slate-400">{draft.description.length.toLocaleString('id-ID')} / {VISIT_ISSUE_DESCRIPTION_MAX.toLocaleString('id-ID')}</span>
      </label>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-700">Kirim ke</p>
        {loadError ? <p className="text-xs text-rose-600">{loadError}</p> : !roles ? (
          <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />Memuat tujuan…</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {roles.map((r) => {
              const on = draft.roleIds.includes(r.id);
              return (
                <button key={r.id} type="button" disabled={disabled} aria-pressed={on} onClick={() => toggleRole(r.id)} className={cn('inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-xs font-semibold', on ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-200 bg-white text-slate-700')}>
                  {on && <Check className="h-3.5 w-3.5" />}{r.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-700">Foto <span className="font-normal text-slate-500">(opsional, maks. {VISIT_ISSUE_PHOTO_MAX})</span></p>
        <div className="flex flex-wrap gap-2">
          {draft.photos.map((p, i) => (
            <div key={p.preview} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.preview} alt={`Foto issue ${i + 1}`} className="h-20 w-20 rounded-lg border object-cover" />
              <button type="button" disabled={disabled} aria-label="Hapus foto" onClick={() => set({ photos: draft.photos.filter((_, n) => n !== i) })} className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-white"><X className="h-3.5 w-3.5" /></button>
            </div>
          ))}
          {draft.photos.length < VISIT_ISSUE_PHOTO_MAX && (
            <button type="button" disabled={disabled} onClick={onTakePhoto} className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-sky-200 bg-white text-[11px] font-semibold text-sky-700"><Camera className="h-5 w-5" />Foto</button>
          )}
        </div>
      </div>

      <div className="flex gap-2 pt-1">
        <button type="button" disabled={disabled} onClick={onCancel} className="min-h-11 flex-1 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700">Batal</button>
        <button type="button" disabled={disabled || !ready} onClick={onSave} className="min-h-11 flex-1 rounded-xl bg-sky-600 text-sm font-semibold text-white disabled:opacity-50">{isNew ? 'Simpan issue' : 'Simpan perubahan'}</button>
      </div>
    </div>
  );
}

const shortDay = (iso: string) => new Date(`${jakartaDateKey(iso)}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Issues already raised, with their status. `onCompleted` enables "Tutup issue". */
export function VisitIssueList({
  issues, onCompleted, showVisitDate = false, emptyText,
}: {
  issues: VisitIssueView[];
  onCompleted?: (id: number) => void;
  showVisitDate?: boolean;
  emptyText?: string;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  async function complete(issue: VisitIssueView) {
    setBusy(issue.id);
    try {
      const res = await fetch(`/api/ops/issues/${issue.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'completed' }) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Issue gagal ditutup.');
      toast.success('Issue ditutup (Completed).');
      onCompleted?.(issue.id);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Issue gagal ditutup.'); }
    finally { setBusy(null); }
  }

  if (!issues.length) return emptyText ? <p className="text-sm text-slate-500">{emptyText}</p> : null;
  return (
    <ul className="space-y-2">
      {issues.map((issue) => {
        const expanded = open === issue.id;
        const status = issue.status === 'draft' ? 'reported' : issue.status;
        return (
          <li key={issue.id} className="rounded-xl border border-slate-200 bg-white">
            <button type="button" onClick={() => setOpen(expanded ? null : issue.id)} aria-expanded={expanded} className="flex min-h-12 w-full items-start gap-2 p-3 text-left">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug text-slate-900">{issue.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  #{String(issue.id).padStart(6, '0')}
                  {showVisitDate && <> · visit {shortDay(issue.createdAt)}</>}
                  {issue.reporterName && <> · {issue.reporterName}</>}
                </p>
              </div>
              <StatusBadge status={status} />
              <ChevronDown className={cn('mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition-transform', expanded && 'rotate-180')} />
            </button>
            {expanded && (
              <div className="space-y-2.5 border-t border-slate-100 p-3">
                <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{issue.description}</p>
                {issue.photos.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {issue.photos.map((url, i) => (
                      <a key={url} href={url} target="_blank" rel="noreferrer" className="block">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={`Foto issue ${i + 1}`} loading="lazy" className="h-20 w-20 rounded-lg border object-cover" />
                      </a>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-slate-500">Kirim ke {issue.roles.map((r) => r.label).join(', ') || '—'}</p>
                {issue.status === 'solved' && (
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-violet-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />Ditandai Solved{issue.solvedByName ? ` oleh ${issue.solvedByName}` : ''}{issue.solvedAt ? ` · ${shortDay(issue.solvedAt)} ${jakartaTime(issue.solvedAt)}` : ''}
                  </p>
                )}
                {onCompleted && issue.canComplete && (
                  <button type="button" disabled={busy === issue.id} onClick={() => complete(issue)} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white disabled:opacity-60">
                    {busy === issue.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}Sudah diperiksa — tutup issue
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

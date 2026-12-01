'use client';
// app/employee/tasks/store-closing/[id]/page.tsx

import {
  HOLD_REASON_MAX,
  holdCategoryProblem,
  holdReasonProblem,
  type HoldCategoryOption,
} from '@/lib/store-closing-hold';
import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Check, CloudOff, Save, Lock, Receipt, LayoutDashboard,
  AlertTriangle, CheckCircle2, ChevronDown, PauseCircle, StickyNote, ShoppingBag,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { TONES } from '@/lib/status-theme';
import { toast } from 'sonner';
import { useAutoSave } from '@/lib/hooks/useAutoSave';
import { TaskDateCard, TaskHeader, TaskSubmitBar, SaveIndicator, shiftLabel } from '@/components/employee/tasks';
import {
  ActionButton, AmountField, BottomSheet, CheckRow, EmptyState, ListGroup, Notice, NotesField, PageBody, PhotoRow, PhotoSetRow, Section,
  SkeletonBlocks, TaskReviewNotices,
} from '@/components/employee/ui';
import ChecklistPhotoModal from '@/components/tasks/ChecklistPhotoModal';
import AccessGuard from '@/components/employee/tasks/AccessGuard';
import EdcSummaryFields, {
  EdcConfirmTable,
  cleanEdcDigits,
  edcDigitsToAmount,
  edcEntriesFromState,
  edcStateFromEntries,
  edcSummaryFromState,
  type EdcAmountState,
} from '@/components/employee/tasks/EdcSummary';
import {
  EDC_BANKS,
  INDODANA_PHOTO_LABEL,
  edcCellKey,
  type EdcBankCode,
  type EdcEntryLike,
  type EdcMethod,
} from '@/lib/store-closing-edc';
import {
  SPECIAL_ORDER_PHOTO_LABEL,
  SPECIAL_ORDER_PHOTO_MAX,
  specialOrderPhotoRequired,
} from '@/lib/store-closing-special-order';

// ─── Types ────────────────────────────────────────────────────────────────────

type TaskStatus = 'not_started' | 'in_progress' | 'completed' | 'verified' | 'rejected' | 'pending';
type OpenStatementDecision = 'post_statement' | 'on_hold';

interface StoreClosingData {
  id:               string;
  scheduleId:       string;
  userId:           string;
  storeId:          string;
  shiftId:          string;
  shift:            'morning' | 'evening' | 'full_day';
  date:             string;
  status:           TaskStatus;
  notes:            string | null;
  completedAt:      string | null;
  verifiedBy:       string | null;
  verifiedAt:       string | null;

  eodZReportDone:          boolean;
  eodEdcSettlementPhoto:   string | null;
  storefrontLockedPhoto:   string | null;
  edcSettlementDone:       boolean;
  edcSettlementNotes:      string | null;
  /** IT switch `store_closing_update`: the EDC money summary + Indodana photo are part of the closing. */
  storeClosingUpdate:      boolean;
  /** Old checklist tick — the only EDC summary record of closings made before the money format. */
  edcSummaryDone:          boolean;
  edcSummaryNotes:         string | null;
  edcEntries:              EdcEntryLike[];
  opMeVoucherAmount:       number | null;
  /** Cash sales of the day — the next morning's Setoran picks it up as "Jumlah Sales Cash". */
  salesCashAmount:         number | null;
  indodanaDashboardPhoto:  string | null;
  /** Special Order money of the day (always on the page) + its receipt photos. */
  specialOrderAmount:      number | null;
  specialOrderPhotos:      string[];
  openStatementDecision:   OpenStatementDecision | null;
  openStatementHoldReason: string | null;
  /** The On Hold category picked from IT's list, and its name as it was when submitted. */
  openStatementHoldCategoryId: number | null;
  openStatementHoldCategory:   string | null;
  isOnHold:                boolean;
  holdIssueId:             number | null;
  holdResolvedAt:          string | null;
  reopenedAt:              string | null;
}

// ─── Photo rules ──────────────────────────────────────────────────────────────

const PHOTO_RULES = {
  eodEdcSettlement: { min: 1, max: 1 },
  storefrontLocked: { min: 1, max: 1 },
  // Optional by default — required only when Indodana has a transaction (see indodanaRequired in the page).
  indodanaDashboard: { min: 1, max: 1 },
} as const;

// ─── Collapsible notes row (sits inside a ListGroup under its checklist row) ─

function NotesInput({
  label, value, onChange, disabled, placeholder,
}: {
  label:        string;
  value:        string;
  onChange:     (v: string) => void;
  disabled?:    boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(!!value);

  return (
    <div className="bg-card">
      <button
        type="button"
        onClick={() => setOpen(p => !p)}
        disabled={disabled && !value}
        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition active:bg-secondary disabled:opacity-60"
      >
        <StickyNote className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
          {value && !open ? value : label}
        </span>
        <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="px-3.5 pb-3">
          <textarea
            value={value}
            onChange={e => onChange(e.target.value)}
            disabled={disabled}
            rows={2}
            placeholder={placeholder ?? 'Tambahkan catatan…'}
            className="w-full resize-none rounded-xl border border-border bg-secondary px-3.5 py-2.5 text-base placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
          />
        </div>
      )}
    </div>
  );
}

// ─── Open Statement selector ──────────────────────────────────────────────────
//
// Colour: Post Statement = green (all good). On Hold = indigo, the shared "being handled"
// tone (TONES.active) — the employee's part is only to report it, the fix is Ops / Finance /
// IT's, so it must not look like the amber warning that means "you need to do something".
// Amber stays for a carried-forward day; red marks only what is required or wrong.

function HoldCategoryPicker({
  categories, value, onChange, disabled,
}: {
  categories: HoldCategoryOption[];
  value:      number | null;
  onChange:   (id: number) => void;
  disabled?:  boolean;
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-foreground">
        Kategori masalah <span className="text-red-500">*</span>
      </p>
      <div role="radiogroup" aria-label="Kategori masalah" className="overflow-hidden rounded-xl border border-border divide-y divide-border">
        {categories.map(c => {
          const selected = value === c.id;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => !disabled && onChange(c.id)}
              disabled={disabled}
              className={cn(
                'flex w-full items-center gap-3 px-3.5 py-3 text-left transition active:bg-secondary disabled:opacity-60',
                selected ? TONES.active.tint : 'bg-background',
              )}
            >
              <span className={cn('min-w-0 flex-1 text-sm', selected ? 'font-semibold text-foreground' : 'text-foreground')}>
                {c.name}
              </span>
              <span className={cn(
                'flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                selected ? cn('border-transparent', TONES.active.dot) : 'border-border bg-background',
              )}>
                {selected && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function OpenStatementSelector({
  value, onChange, holdReason, onHoldReasonChange,
  categories, holdCategoryId, onHoldCategoryChange, disabled,
}: {
  value:                OpenStatementDecision | null;
  onChange:             (v: OpenStatementDecision) => void;
  holdReason:           string;
  onHoldReasonChange:   (v: string) => void;
  /** Active On Hold categories from IT — none = the report only asks for the reason. */
  categories:           HoldCategoryOption[];
  holdCategoryId:       number | null;
  onHoldCategoryChange: (id: number) => void;
  disabled?:            boolean;
}) {
  // Shown once something is typed — an untouched box just carries the usual note.
  const holdProblem = value === 'on_hold' && holdReason.length > 0 ? holdReasonProblem(holdReason) : null;
  const options = [
    {
      value:       'post_statement' as const,
      label:       'Post Statement',
      description: 'Saldo akhir sesuai, open statement bisa diposting.',
      Icon:        CheckCircle2,
      selected:    'bg-green-50',
      tint:        'text-green-600',
      dot:         'border-green-500 bg-green-500',
    },
    {
      value:       'on_hold' as const,
      label:       'On Hold',
      description: 'Ada selisih atau masalah, perlu dicek lebih lanjut.',
      Icon:        PauseCircle,
      selected:    TONES.active.tint,
      tint:        TONES.active.text,
      dot:         cn('border-transparent', TONES.active.dot),
    },
  ];

  return (
    <div className="space-y-3">
      <ListGroup>
        {options.map(opt => {
          const isSelected = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => !disabled && onChange(opt.value)}
              disabled={disabled}
              className={cn(
                'flex w-full items-center gap-3 px-3.5 py-3.5 text-left transition active:bg-secondary disabled:opacity-60',
                isSelected ? opt.selected : 'bg-card',
              )}
            >
              <opt.Icon className={cn('h-5 w-5 flex-shrink-0', isSelected ? opt.tint : 'text-muted-foreground')} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-foreground">{opt.label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{opt.description}</span>
              </span>
              <span className={cn(
                'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                isSelected ? opt.dot : 'border-border bg-background',
              )}>
                {isSelected && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </ListGroup>

      {value === 'on_hold' && (
        // A plain form on the page's own card colours — the field must read as an input to fill in,
        // not as a coloured warning box (the old amber one had near-invisible placeholder text).
        <div className="space-y-4 rounded-xl border border-border bg-card px-3.5 py-3.5">
          {categories.length > 0 && (
            <HoldCategoryPicker
              categories={categories}
              value={holdCategoryId}
              onChange={onHoldCategoryChange}
              disabled={disabled}
            />
          )}

          <div className="space-y-2">
            <p className="text-xs font-bold text-foreground">
              Alasan On Hold <span className="text-red-500">*</span>
            </p>
            <textarea
              value={holdReason}
              onChange={e => onHoldReasonChange(e.target.value)}
              disabled={disabled}
              rows={3}
              maxLength={HOLD_REASON_MAX}
              placeholder="Jelaskan alasan mengapa open statement tidak bisa diposting sekarang…"
              className="w-full resize-none rounded-xl border border-border bg-background px-3.5 py-2.5 text-base placeholder:text-muted-foreground focus:border-primary focus:outline-none disabled:opacity-60"
            />
            <p className={cn('text-[11px]', holdProblem ? 'font-semibold text-red-600' : 'text-muted-foreground')}>
              {holdProblem ?? 'Issue akan dibuat dan langsung dikirim otomatis ke Ops, Finance, dan IT untuk ditindaklanjuti.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function StoreClosingDetailPage() {
  const params = useParams();
  const router = useRouter();
  const taskId = params.id as string;

  const [taskData,    setTaskData]    = useState<StoreClosingData | null>(null);
  const [loading,     setLoading]     = useState(true);
  const [submitting,  setSubmitting]  = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [eodEdcSettlementModalOpen, setEodEdcSettlementModalOpen] = useState(false);
  const [storefrontLockedModalOpen, setStorefrontLockedModalOpen] = useState(false);
  const [indodanaModalOpen,         setIndodanaModalOpen]         = useState(false);
  const [specialOrderModalOpen,     setSpecialOrderModalOpen]     = useState(false);
  // "Post Statement" shows the EDC table for a last look before it is submitted.
  const [confirmOpen,               setConfirmOpen]               = useState(false);

  // Form state
  const [eodZReportDone,        setEodZReportDone]        = useState(false);
  const [eodEdcSettlementPhoto, setEodEdcSettlementPhoto] = useState<string | null>(null);
  const [storefrontLockedPhoto, setStorefrontLockedPhoto] = useState<string | null>(null);
  const [edcSettlementDone,     setEdcSettlementDone]     = useState(false);
  const [edcSettlementNotes,    setEdcSettlementNotes]    = useState('');
  // EDC summary: digits per bank × method cell, OP/ME/VOUCHER, Indodana dashboard photo.
  const [edcAmounts,            setEdcAmounts]            = useState<EdcAmountState>({});
  const [opMeVoucher,           setOpMeVoucher]           = useState('');
  const [salesCash,             setSalesCash]             = useState('');
  const [indodanaPhoto,        setIndodanaPhoto]         = useState<string | null>(null);
  const [edcSummaryNotes,       setEdcSummaryNotes]       = useState('');
  // Special Order: digits of the amount + its receipt photos (optional; photos a must once above Rp 0).
  const [specialOrder,          setSpecialOrder]          = useState('');
  const [specialOrderPhotos,    setSpecialOrderPhotos]    = useState<string[]>([]);
  // EDC cells this page has edited (what the auto-save sends — see saveEdcAmounts).
  const edcEdited = useRef(new Set<string>());
  const [openStatementDecision, setOpenStatementDecision] = useState<OpenStatementDecision | null>(null);
  const [holdReason,            setHoldReason]            = useState('');
  // IT's On Hold categories (active ones) and the one picked for this closing.
  const [holdCategories,        setHoldCategories]        = useState<HoldCategoryOption[]>([]);
  const [holdCategoryId,        setHoldCategoryId]        = useState<number | null>(null);
  const [notes,                 setNotes]                 = useState('');

  // ─── Load ────────────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res  = await fetch('/api/employee/tasks');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as { tasks: { type: string; data: StoreClosingData }[] };
      const found = data.tasks?.find(t => t.type === 'store_closing' && t.data.id === taskId);
      if (found) {
        const d = found.data;
        setTaskData(d);
        setEodZReportDone(!!d.eodZReportDone);
        setEodEdcSettlementPhoto(d.eodEdcSettlementPhoto ?? null);
        setStorefrontLockedPhoto(d.storefrontLockedPhoto ?? null);
        setEdcSettlementDone(d.edcSettlementDone);
        setEdcSettlementNotes(d.edcSettlementNotes ?? '');
        setEdcAmounts(edcStateFromEntries(d.edcEntries));
        edcEdited.current.clear();
        setOpMeVoucher(d.opMeVoucherAmount == null ? '' : String(d.opMeVoucherAmount));
        setSalesCash(d.salesCashAmount == null ? '' : String(d.salesCashAmount));
        setIndodanaPhoto(d.indodanaDashboardPhoto ?? null);
        setEdcSummaryNotes(d.edcSummaryNotes ?? '');
        setSpecialOrder(d.specialOrderAmount == null ? '' : String(d.specialOrderAmount));
        setSpecialOrderPhotos(Array.isArray(d.specialOrderPhotos) ? d.specialOrderPhotos : []);
        setOpenStatementDecision(d.openStatementDecision ?? null);
        setHoldReason(d.openStatementHoldReason ?? '');
        setHoldCategoryId(d.openStatementHoldCategoryId ?? null);
        setNotes(d.notes ?? '');
      } else {
        setTaskData(null);
      }
    } catch (e) {
      console.error('[StoreClosingDetailPage] load error:', e);
      toast.error('Gagal memuat data task.');
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => { load(); }, [load]);

  // The On Hold categories IT set up. A failed read just means none are asked for
  // (the server applies the same rule), so it never blocks the page.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/employee/store-closing/hold-categories')
      .then(res => (res.ok ? res.json() : null))
      .then((json: { categories?: HoldCategoryOption[] } | null) => {
        if (!cancelled && Array.isArray(json?.categories)) setHoldCategories(json.categories);
      })
      .catch(() => { /* no categories */ });
    return () => { cancelled = true; };
  }, []);

  const scheduleId = taskData ? parseInt(taskData.scheduleId, 10) : 0;
  const storeId    = taskData ? parseInt(taskData.storeId,    10) : 0;

  // ─── Auto-save ───────────────────────────────────────────────────────────────
  const { status: saveStatus, lastSaved, error: saveError, save: rawAutoSave } = useAutoSave({
    url:        '/api/employee/tasks/store-closing',
    baseBody:   { taskId: taskData ? Number(taskData.id) : 0 },
    debounceMs: 800,
  });

  const autoSave = useCallback((patch: Record<string, unknown>, options?: { immediate?: boolean }) => {
    if (!taskData) { toast.error('Data task belum siap.'); return; }
    rawAutoSave({ taskId: Number(taskData.id), patch }, options);
  }, [rawAutoSave, taskData]);

  // ─── Handlers ────────────────────────────────────────────────────────────────
  function syncEodEdcSettlementPhoto(photos: string[]) {
    const next = Array.isArray(photos) && photos.length > 0 ? photos[0] : null;
    setEodEdcSettlementPhoto(next);
    autoSave({ eodEdcSettlementPhoto: next }, { immediate: true });
  }

  function syncStorefrontLockedPhoto(photos: string[]) {
    const next = Array.isArray(photos) && photos.length > 0 ? photos[0] : null;
    setStorefrontLockedPhoto(next);
    autoSave({ storefrontLockedPhoto: next }, { immediate: true });
  }

  function handleEdcSettlementNotes(v: string) {
    setEdcSettlementNotes(v);
    autoSave({ edcSettlementNotes: v || null });
  }

  function handleEdcSummaryNotes(v: string) {
    setEdcSummaryNotes(v);
    autoSave({ edcSummaryNotes: v || null });
  }

  // The store closing is one row the whole shift shares. Each EDC save carries
  // every cell THIS page has edited (patches merged by the debounce can't lose
  // an earlier edit) and nothing else, so a colleague's figures entered since
  // this page loaded are never blanked out. The submit sends what is on screen.
  function saveEdcAmounts(next: EdcAmountState, editedKeys: string[]) {
    setEdcAmounts(next);
    for (const key of editedKeys) edcEdited.current.add(key);
    autoSave({ edcEntries: edcEntriesFromState(next, edcEdited.current) });
  }

  function handleEdcAmount(bank: EdcBankCode, method: EdcMethod, digits: string) {
    const key = edcCellKey(bank, method);
    saveEdcAmounts({ ...edcAmounts, [key]: digits }, [key]);
  }

  function handleEdcBankZero(bank: EdcBankCode) {
    const next = { ...edcAmounts };
    const keys = (EDC_BANKS.find(b => b.code === bank)?.methods ?? []).map(m => edcCellKey(bank, m));
    for (const key of keys) next[key] = '0';
    saveEdcAmounts(next, keys);
  }

  function handleOpMeVoucher(digits: string) {
    setOpMeVoucher(digits);
    autoSave({ opMeVoucherAmount: edcDigitsToAmount(digits) });
  }

  function handleSalesCash(digits: string) {
    const clean = cleanEdcDigits(digits);
    setSalesCash(clean);
    autoSave({ salesCashAmount: edcDigitsToAmount(clean) });
  }

  function syncIndodanaPhoto(photos: string[]) {
    const next = Array.isArray(photos) && photos.length > 0 ? photos[0] : null;
    setIndodanaPhoto(next);
    autoSave({ indodanaDashboardPhoto: next }, { immediate: true });
  }

  function handleSpecialOrder(digits: string) {
    const clean = cleanEdcDigits(digits);
    setSpecialOrder(clean);
    autoSave({ specialOrderAmount: edcDigitsToAmount(clean) });
  }

  function syncSpecialOrderPhotos(photos: string[]) {
    const next = Array.isArray(photos) ? photos : [];
    setSpecialOrderPhotos(next);
    autoSave({ specialOrderPhotos: next }, { immediate: true });
  }

  function handleOpenStatementDecision(v: OpenStatementDecision) {
    setOpenStatementDecision(v);
    if (v !== 'on_hold') { setHoldReason(''); setHoldCategoryId(null); }
    autoSave({
      openStatementDecision:       v,
      openStatementHoldReason:     v === 'on_hold' ? holdReason || null : null,
      openStatementHoldCategoryId: v === 'on_hold' ? holdCategoryId : null,
    }, { immediate: true });
  }

  function handleHoldReason(v: string) {
    setHoldReason(v);
    autoSave({ openStatementHoldReason: v || null });
  }

  function handleHoldCategory(id: number) {
    setHoldCategoryId(id);
    autoSave({ openStatementHoldCategoryId: id }, { immediate: true });
  }

  // ─── Submit ──────────────────────────────────────────────────────────────────
  async function handleSubmit(geo: { lat: number; lng: number } | null) {
    if (!taskData) return;
    setSubmitError(null);

    if (!geo) {
      const msg = 'Lokasi wajib aktif untuk submit Store Closing.';
      setSubmitError(msg); toast.error(msg); return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/employee/tasks/store-closing', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: Number(taskData.id),
          scheduleId, storeId,
          geo, skipGeo: false,
          eodZReportDone,
          eodEdcSettlementPhoto,
          storefrontLockedPhoto,
          edcSettlementDone,
          edcSettlementNotes: edcSettlementNotes || undefined,
          // The money part only exists while the Store Closing update switch is on.
          ...(taskData.storeClosingUpdate
            ? {
                edcEntries: edcEntriesFromState(edcAmounts),
                opMeVoucherAmount: edcDigitsToAmount(opMeVoucher),
                salesCashAmount: edcDigitsToAmount(salesCash),
                indodanaDashboardPhoto: indodanaPhoto,
                edcSummaryNotes: edcSummaryNotes || undefined,
              }
            : {}),
          // Special Order is always part of the closing.
          specialOrderAmount: edcDigitsToAmount(specialOrder),
          specialOrderPhotos,
          openStatementDecision,
          openStatementHoldReason: holdReason || undefined,
          openStatementHoldCategoryId: openStatementDecision === 'on_hold' ? holdCategoryId : null,
          notes: notes || undefined,
        }),
      });

      let json: Record<string, unknown> = {};
      if (res.headers.get('content-type')?.includes('application/json')) json = await res.json();

      if (!res.ok || json.success === false) {
        const serverMsg =
          (typeof json.error   === 'string' && json.error)   ||
          (typeof json.message === 'string' && json.message) || `HTTP ${res.status}`;
        setSubmitError(serverMsg);
        toast.error(serverMsg, { duration: 6000 });
        return;
      }

      toast.success(
        openStatementDecision === 'on_hold'
          ? 'Open Statement ditandai On Hold. Issue sudah dikirim ke Ops, Finance, dan IT. ✓'
          : 'Store Closing berhasil disubmit! ✓',
        { duration: 4000 },
      );
      router.back();
    } catch (e) {
      const msg = e instanceof Error ? `Koneksi gagal: ${e.message}` : 'Gagal terhubung ke server.';
      setSubmitError(msg);
      toast.error(msg, { duration: 6000 });
    } finally {
      setSubmitting(false);
    }
  }

  // ─── Render ──────────────────────────────────────────────────────────────────
  const isOnHold = taskData?.isOnHold ?? false;

  return (
    <AccessGuard
      scheduleId={taskData?.scheduleId ?? ''}
      storeId={taskData?.storeId ?? ''}
      taskStatus={taskData?.status}
      taskType="store_closing"
    >
      {({ geo, banner, lockedOverlay, dis: guardDis, readonly, locked }) => {
        // On-hold tasks are readable but fully non-interactive.
        const dis = guardDis || isOnHold;

        const zReportSatisfied = eodZReportDone;
        const evidencePhotoSatisfied = !!eodEdcSettlementPhoto;
        const storefrontLockedSatisfied = !!storefrontLockedPhoto;
        const openStmtSatisfied =
          openStatementDecision === 'post_statement' ||
          openStatementDecision === 'on_hold';

        // Store Closing update switch: EDC money summary + Indodana photo. Off = not on the page at all.
        const moneyOn = !!taskData?.storeClosingUpdate;
        let sectionNo = 1;
        const nextTitle = (title: string) => `${sectionNo++} · ${title}`;

        // EDC summary: every field is optional, so it never blocks the submit.
        const edcSummary = edcSummaryFromState(edcAmounts, opMeVoucher);
        // A closing made before the money format only has the old checklist tick.
        const legacyEdc = readonly && !edcSummary.hasData && !!taskData?.edcSummaryDone;

        // The Indodana dashboard photo is a must only when Indodana had a transaction
        // (total above Rp 0); blank / "Tidak ada transaksi" / 0 keeps it optional.
        // An On Hold report goes through without it (same rule as the server).
        const indodanaRequired = moneyOn && edcSummary.banks.some(b => b.dashboardPhoto && b.total > 0);
        const indodanaPhotoSatisfied = !indodanaRequired || !!indodanaPhoto || openStatementDecision === 'on_hold';

        // Special Order: optional; once above Rp 0 at least one receipt photo is a must (On Hold
        // goes through without it — same rule as the server).
        const specialOrderRequired = specialOrderPhotoRequired(edcDigitsToAmount(specialOrder));
        const specialOrderPhotoSatisfied =
          !specialOrderRequired || specialOrderPhotos.length > 0 || openStatementDecision === 'on_hold';

        // On Hold becomes an issue for Ops / IT / Finance — the reason is a must, and so is a
        // category once IT has set some up.
        const holdCategoryMissing = openStatementDecision === 'on_hold'
          ? holdCategoryProblem(holdCategoryId, holdCategories)
          : null;
        const holdReasonMissing = openStatementDecision === 'on_hold' ? holdReasonProblem(holdReason) : null;

        const canSubmit =
          !locked &&
          !isOnHold &&
          !!geo &&
          zReportSatisfied &&
          edcSettlementDone &&
          evidencePhotoSatisfied &&
          storefrontLockedSatisfied &&
          indodanaPhotoSatisfied &&
          specialOrderPhotoSatisfied &&
          !!openStatementDecision &&
          openStmtSatisfied &&
          !holdCategoryMissing &&
          !holdReasonMissing;

        // Same order as the page.
        const submitHint = (() => {
          if (locked || isOnHold) return '';
          if (!zReportSatisfied) return 'Centang checklist EOD Z-Report.';
          if (!edcSettlementDone) return 'Centang checklist EDC Settlement.';
          if (!evidencePhotoSatisfied) return 'Upload foto Z-Report & EDC Settlement.';
          if (!storefrontLockedSatisfied) return 'Upload foto storefront terkunci.';
          if (!indodanaPhotoSatisfied) return `Upload ${INDODANA_PHOTO_LABEL} — ada transaksi Indodana.`;
          if (!specialOrderPhotoSatisfied) return `Upload ${SPECIAL_ORDER_PHOTO_LABEL} — ada Special Order.`;
          if (!openStatementDecision) return 'Pilih status Open Statement.';
          if (holdCategoryMissing) return holdCategoryMissing;
          if (holdReasonMissing) return holdReasonMissing;
          return '';
        })();

        return (
          <>
            <TaskHeader
              title="Store Closing"
              subtitle={shiftLabel(taskData?.shift)}
              // A held closing reads "Ditahan" in the calm indigo tone, not amber "Pending".
              status={isOnHold ? 'on_hold' : taskData?.status}
              statusTone={isOnHold ? 'active' : undefined}
              saveIndicator={
                !readonly && !loading && taskData ? (
                  <SaveIndicator status={saveStatus} lastSaved={lastSaved ?? null} />
                ) : null
              }
            />

            <PageBody bottomBar={!readonly && !isOnHold && !!taskData}>
              {/* Which day's closing this is — a carried-forward one is amber. */}
              {!loading && taskData && (
                <TaskDateCard date={taskData.date} label="Store Closing untuk tanggal" />
              )}

              {/* Access banner — hidden while loading or on-hold */}
              {!readonly && !isOnHold && !loading && taskData && banner}

              {isOnHold && (
                // Waiting on Ops / Finance / IT — nothing for the employee to fix, so the calm brand
                // "info" tone, not the amber warning.
                <Notice
                  tone="info"
                  icon={PauseCircle}
                  title="Task sedang On Hold"
                  action={{ label: 'Lihat issue', onClick: () => router.push('/employee/issues') }}
                >
                  Issue sudah dikirim otomatis ke Ops, Finance, dan IT. Task akan dibuka kembali
                  setelah issue terkait diselesaikan. Pantau statusnya lewat menu Issues.
                  {taskData?.openStatementHoldCategory && (
                    <p className="mt-1.5 font-semibold text-foreground">Kategori: {taskData.openStatementHoldCategory}</p>
                  )}
                  {taskData?.openStatementHoldReason && (
                    <p className="mt-1 italic">&ldquo;{taskData.openStatementHoldReason}&rdquo;</p>
                  )}
                </Notice>
              )}

              {submitError && (
                <Notice tone="error" title="Submit gagal" onDismiss={() => setSubmitError(null)}>
                  {submitError}
                </Notice>
              )}

              {saveError && !readonly && (
                <Notice tone="warning" icon={CloudOff}>Auto-save gagal: {saveError}</Notice>
              )}

              <TaskReviewNotices status={taskData?.status} notes={taskData?.notes} verifiedAt={taskData?.verifiedAt} />

              {!readonly && !isOnHold && !locked && !loading && taskData && (
                <Notice tone="info" icon={Save}>Perubahan otomatis tersimpan.</Notice>
              )}

              {loading ? (
                <SkeletonBlocks count={4} className="h-14" />
              ) : !taskData ? (
                <EmptyState title="Task tidak ditemukan" description="Task ini mungkin sudah tidak tersedia untuk jadwalmu hari ini." />
              ) : (
                <div className="relative">
                  {/* AccessGuard's lockedOverlay handles the blur/lock UI */}
                  {!isOnHold && lockedOverlay}

                  <div className="space-y-5">
                    <Section title={nextTitle('EOD Z-Report')}>
                      <ListGroup>
                        <CheckRow
                          label="EOD Z-Report selesai"
                          hint="Z-Report EOD sudah dicetak/diperiksa."
                          checked={eodZReportDone}
                          onToggle={() => { const v = !eodZReportDone; setEodZReportDone(v); autoSave({ eodZReportDone: v }); }}
                          disabled={dis}
                        />
                      </ListGroup>
                    </Section>

                    {moneyOn && (
                    <Section title={nextTitle('Sales Cash')}>
                      <div className="space-y-3">
                        <AmountField
                          label="Jumlah Sales Cash hari ini"
                          value={salesCash}
                          onChange={handleSalesCash}
                          disabled={dis}
                          placeholder="0"
                          hint="Total penjualan tunai hari ini. Besok pagi terisi otomatis di task Setoran untuk dicek, difoto, dan disetor. Isi 0 bila tidak ada penjualan tunai."
                        />
                      </div>
                    </Section>
                    )}

                    {moneyOn && (
                    <Section
                      title={nextTitle('EDC Summary')}
                      meta={legacyEdc ? undefined : `${EDC_BANKS.length - edcSummary.missingBanks.length}/${EDC_BANKS.length} bank`}
                    >
                      <div className="space-y-3">
                        {legacyEdc ? (
                          <Notice tone="neutral">
                            EDC Summary untuk closing ini dicatat dengan format lama (hanya checklist),
                            sebelum nominal per bank dihitung.
                          </Notice>
                        ) : (
                          <>
                            {!dis && (
                              <p className="px-0.5 text-xs text-muted-foreground">
                                Hitung total tiap bank dari EDC, per metode pembayaran. Tekan
                                &ldquo;Tidak ada transaksi&rdquo; bila bank itu tidak dipakai hari ini.
                              </p>
                            )}
                            <EdcSummaryFields
                              amounts={edcAmounts}
                              onAmountChange={handleEdcAmount}
                              onBankZero={handleEdcBankZero}
                              opMeVoucher={opMeVoucher}
                              onOpMeVoucherChange={handleOpMeVoucher}
                              salesCash={salesCash}
                              disabled={dis}
                            />
                          </>
                        )}
                        <ListGroup>
                          <NotesInput
                            label="Catatan EDC Summary (opsional)"
                            value={edcSummaryNotes}
                            onChange={handleEdcSummaryNotes}
                            disabled={dis}
                            placeholder="Tambahkan catatan summary jika ada…"
                          />
                        </ListGroup>
                      </div>
                    </Section>
                    )}

                    <Section title={nextTitle('Special Order')}>
                      <div className="space-y-3">
                        <AmountField
                          label="Total Special Order hari ini"
                          value={specialOrder}
                          onChange={handleSpecialOrder}
                          disabled={dis}
                          placeholder="0"
                          hint="Opsional. Kosongkan atau isi 0 bila tidak ada Special Order — foto struk tidak perlu."
                        />
                        <ListGroup>
                          {/* Required (red "Wajib") once there is a Special Order; with none the row is greyed,
                              unless photos are already in (so they can still be removed). */}
                          <PhotoSetRow
                            title={SPECIAL_ORDER_PHOTO_LABEL}
                            hint={
                              specialOrderRequired
                                ? `Ada Special Order — upload minimal 1 struk (maks. ${SPECIAL_ORDER_PHOTO_MAX})`
                                : specialOrderPhotos.length
                                  ? 'Tidak wajib (tidak ada Special Order)'
                                  : 'Tidak ada Special Order, foto tidak diperlukan'
                            }
                            photos={specialOrderPhotos}
                            required={specialOrderRequired ? 1 : 0}
                            max={SPECIAL_ORDER_PHOTO_MAX}
                            onClick={() => setSpecialOrderModalOpen(true)}
                            disabled={dis || (!specialOrderRequired && specialOrderPhotos.length === 0)}
                            icon={<ShoppingBag className="h-4 w-4" />}
                            badge={
                              specialOrderRequired
                                ? { label: 'Wajib', tone: 'danger', icon: AlertTriangle }
                                : { label: 'Tidak perlu', tone: 'neutral' }
                            }
                          />
                        </ListGroup>
                      </div>
                    </Section>

                    <Section title={nextTitle('EDC Settlement')}>
                      <ListGroup>
                        <CheckRow
                          label="EDC Settlement selesai"
                          hint="Proses settlement EDC sudah dilakukan."
                          checked={edcSettlementDone}
                          onToggle={() => { const v = !edcSettlementDone; setEdcSettlementDone(v); autoSave({ edcSettlementDone: v }); }}
                          disabled={dis}
                        />
                        <NotesInput
                          label="Catatan EDC Settlement (opsional)"
                          value={edcSettlementNotes}
                          onChange={handleEdcSettlementNotes}
                          disabled={dis}
                          placeholder="Tambahkan catatan settlement jika ada…"
                        />
                      </ListGroup>
                    </Section>

                    <Section title={nextTitle('Foto bukti')} meta={`${(evidencePhotoSatisfied ? 1 : 0) + (storefrontLockedSatisfied ? 1 : 0) + (indodanaRequired && indodanaPhoto ? 1 : 0)}/${indodanaRequired ? 3 : 2}`}>
                      <ListGroup>
                        <PhotoRow
                          title="Z-Report & EDC Settlement"
                          hint="Satu foto yang menampilkan keduanya"
                          photo={eodEdcSettlementPhoto}
                          onClick={() => setEodEdcSettlementModalOpen(true)}
                          disabled={dis}
                          icon={<Receipt className="h-4 w-4" />}
                        />
                        <PhotoRow
                          title="Storefront Dikunci"
                          hint="Pintu / rolling door terkunci"
                          photo={storefrontLockedPhoto}
                          onClick={() => setStorefrontLockedModalOpen(true)}
                          disabled={dis}
                          icon={<Lock className="h-4 w-4" />}
                        />
                        {moneyOn && (
                          // Required (red "Wajib", the usual required mark — amber is kept for warnings)
                          // when Indodana has a transaction; with none the row is switched off and greyed.
                          // A photo already uploaded stays openable so it can be removed.
                          <PhotoRow
                            title={INDODANA_PHOTO_LABEL}
                            hint={
                              indodanaRequired
                                ? 'Ada transaksi Indodana — foto dashboard wajib diupload'
                                : indodanaPhoto
                                  ? 'Tidak wajib (tidak ada transaksi Indodana)'
                                  : 'Tidak ada transaksi Indodana, foto tidak diperlukan'
                            }
                            photo={indodanaPhoto}
                            onClick={() => setIndodanaModalOpen(true)}
                            disabled={dis || (!indodanaRequired && !indodanaPhoto)}
                            icon={<LayoutDashboard className="h-4 w-4" />}
                            badge={
                              indodanaRequired
                                ? { label: 'Wajib', tone: 'danger', icon: AlertTriangle }
                                : { label: 'Tidak perlu', tone: 'neutral' }
                            }
                          />
                        )}
                      </ListGroup>
                    </Section>

                    <Section title={nextTitle('Open Statement')}>
                      <OpenStatementSelector
                        value={openStatementDecision}
                        onChange={handleOpenStatementDecision}
                        holdReason={holdReason}
                        onHoldReasonChange={handleHoldReason}
                        categories={holdCategories}
                        holdCategoryId={holdCategoryId}
                        onHoldCategoryChange={handleHoldCategory}
                        disabled={dis}
                      />
                    </Section>

                    <NotesField
                      label="Catatan umum"
                      value={notes}
                      onChange={(v) => { setNotes(v); autoSave({ notes: v }); }}
                      disabled={dis}
                      rows={3}
                      placeholder="Tambahkan catatan penutupan toko jika ada…"
                    />
                  </div>
                </div>
              )}
            </PageBody>

            {taskData && (
              <TaskSubmitBar
                label={openStatementDecision === 'on_hold' ? 'Submit — On Hold' : 'Submit Store Closing'}
                // On Hold goes straight out (the issue reports it to Ops, Finance, IT);
                // Post Statement first shows the EDC table to confirm.
                onSubmit={() => (moneyOn && openStatementDecision === 'post_statement' ? setConfirmOpen(true) : handleSubmit(geo))}
                submitting={submitting}
                disabled={!canSubmit}
                hidden={readonly || isOnHold}
                hint={!canSubmit ? submitHint : undefined}
              />
            )}

            {/* Z-Report + EDC Settlement photo modal */}
            <ChecklistPhotoModal
              open={eodEdcSettlementModalOpen}
              onClose={() => setEodEdcSettlementModalOpen(false)}
              title="Foto Z-Report & EDC Settlement"
              description={`Upload 1 foto yang menampilkan Z-Report dan EDC Settlement.`}
              photoType="eod_edc_settlement"
              scan
              min={PHOTO_RULES.eodEdcSettlement.min}
              max={PHOTO_RULES.eodEdcSettlement.max}
              initialPhotos={eodEdcSettlementPhoto ? [eodEdcSettlementPhoto] : []}
              onConfirm={syncEodEdcSettlementPhoto}
              onChange={syncEodEdcSettlementPhoto}
              onClear={() => syncEodEdcSettlementPhoto([])}
              disabled={dis}
            />

            {/* Post Statement: look over the EDC figures before submitting */}
            {moneyOn && (
            <BottomSheet
              open={confirmOpen}
              onClose={() => setConfirmOpen(false)}
              dismissible={!submitting}
              title="Konfirmasi Store Closing"
              description="Periksa rekap EDC sebelum Open Statement diposting."
              footer={
                <>
                  <ActionButton variant="secondary" className="flex-1" onClick={() => setConfirmOpen(false)} disabled={submitting}>
                    Kembali
                  </ActionButton>
                  <ActionButton
                    className="flex-1"
                    loading={submitting}
                    onClick={async () => { await handleSubmit(geo); setConfirmOpen(false); }}
                  >
                    Ya, Submit
                  </ActionButton>
                </>
              }
            >
              <EdcConfirmTable summary={edcSummary} indodanaPhoto={indodanaPhoto} salesCash={edcDigitsToAmount(salesCash)} />
              <div className="mt-3 flex items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm">
                <span className="text-muted-foreground">Special Order</span>
                <span className="font-semibold tabular-nums text-foreground">
                  {edcDigitsToAmount(specialOrder) == null
                    ? '—'
                    : `Rp ${Number(edcDigitsToAmount(specialOrder)).toLocaleString('id-ID')}`}
                  {specialOrderPhotos.length > 0 && (
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">· {specialOrderPhotos.length} foto</span>
                  )}
                </span>
              </div>
            </BottomSheet>
            )}

            {/* Indodana dashboard photo modal */}
            {moneyOn && (
            <ChecklistPhotoModal
              open={indodanaModalOpen}
              onClose={() => setIndodanaModalOpen(false)}
              title={INDODANA_PHOTO_LABEL}
              description="Upload 1 foto / screenshot dashboard Indodana yang menampilkan transaksi hari ini."
              photoType="indodana_dashboard"
              min={PHOTO_RULES.indodanaDashboard.min}
              max={PHOTO_RULES.indodanaDashboard.max}
              initialPhotos={indodanaPhoto ? [indodanaPhoto] : []}
              onConfirm={syncIndodanaPhoto}
              onChange={syncIndodanaPhoto}
              onClear={() => syncIndodanaPhoto([])}
              disabled={dis}
            />
            )}

            {/* Special Order receipts — paper, so the document scanner, or from the gallery; several allowed */}
            <ChecklistPhotoModal
              open={specialOrderModalOpen}
              onClose={() => setSpecialOrderModalOpen(false)}
              title={SPECIAL_ORDER_PHOTO_LABEL}
              description={`Foto struk Special Order hari ini dengan kamera, atau pilih dari galeri (1–${SPECIAL_ORDER_PHOTO_MAX} foto).`}
              photoType="special_order_receipt"
              scan
              gallery
              min={1}
              max={SPECIAL_ORDER_PHOTO_MAX}
              initialPhotos={specialOrderPhotos}
              onConfirm={syncSpecialOrderPhotos}
              onChange={syncSpecialOrderPhotos}
              onClear={() => syncSpecialOrderPhotos([])}
              disabled={dis}
            />

            {/* Storefront locked photo modal */}
            <ChecklistPhotoModal
              open={storefrontLockedModalOpen}
              onClose={() => setStorefrontLockedModalOpen(false)}
              title="Foto Storefront Dikunci"
              description={`Upload 1 foto pintu / rolling door toko dalam keadaan terkunci.`}
              photoType="storefront_locked"
              min={PHOTO_RULES.storefrontLocked.min}
              max={PHOTO_RULES.storefrontLocked.max}
              initialPhotos={storefrontLockedPhoto ? [storefrontLockedPhoto] : []}
              onConfirm={syncStorefrontLockedPhoto}
              onChange={syncStorefrontLockedPhoto}
              onClear={() => syncStorefrontLockedPhoto([])}
              disabled={dis}
            />
          </>
        );
      }}
    </AccessGuard>
  );
}
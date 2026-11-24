'use client';
// app/ops/employees/page.tsx
//
// The one Ops page for people: every employee in the actor's scope — OPS HO
// sees all areas, OPS Area only their own (both enforced server-side by
// listManageData()). It replaced the old store-by-store "Manage" workspace
// (removed 2026-11-24, by request): browsing one store = the Store picker,
// "Belum ditempatkan" = the store picker's "no store" row or the Penempatan
// filter, temporary (Periode) transfers show in the Store column.
//
// Toolbar like the Transfer Order page: search · Area (HO) · Store · Filter
// popover (Penempatan) · sort; role chips with counts under it, then
// removable chips for the popover's filters. Column headers sort too. A row
// opens EmployeeDetailSheet (edit / transfer / schedule / history). Adding
// employees is IT-only (/it/users) — there is no create action here.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarClock, Loader2, Shield, SlidersHorizontal, Users, X } from 'lucide-react';
import { toast } from 'sonner';

import OpsPageHeader from '@/components/ops/layout/OpsPageHeader';
import {
  OpsChipTabs,
  OpsFilterSelect,
  OpsSearchInput,
  OpsSortControl,
  type OpsChipItem,
} from '@/components/ops/layout/OpsToolbar';
import { StoreCombobox, NO_STORE_ID } from '@/components/shared/store-combobox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import { EmployeeDetailSheet } from '@/components/ops/manage/employee-detail-sheet';
import type { ManageEmployee, ManageStore, WorkspaceData } from '@/components/ops/manage/types';

// ─── Filter / sort model ──────────────────────────────────────────────────────

type PlacementFilter = 'all' | 'permanent' | 'temporary' | 'ending' | 'unassigned';
type SortKey = 'name' | 'store' | 'role' | 'area' | 'periodEnd';
type SortDir = 'asc' | 'desc';

const PLACEMENT_LABEL: Record<Exclude<PlacementFilter, 'all'>, string> = {
  permanent: 'Permanen',
  temporary: 'Periode',
  ending: 'Periode berakhir ≤ 7 hari',
  unassigned: 'Belum ditempatkan',
};

/** A temporary placement "ends soon" within this many days. */
const ENDING_SOON_DAYS = 7;

const NO_ROLE = 'none';

function daysFromNow(iso: string | null): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

function formatRelativeEnd(iso: string | null): string {
  const d = daysFromNow(iso);
  if (d == null) return '';
  if (d < 0) return 'sudah lewat';
  if (d === 0) return 'hari ini';
  if (d === 1) return 'besok';
  if (d < 7) return `${d} hari lagi`;
  if (d < 30) return `${Math.ceil(d / 7)} minggu lagi`;
  return `${Math.ceil(d / 30)} bulan lagi`;
}

function matchesPlacement(e: ManageEmployee, p: PlacementFilter): boolean {
  switch (p) {
    case 'all': return true;
    case 'unassigned': return !e.homeStoreId;
    case 'temporary': return e.isTemporary;
    case 'ending': {
      const d = e.isTemporary ? daysFromNow(e.effectiveTo) : null;
      return d != null && d <= ENDING_SOON_DAYS;
    }
    case 'permanent': return !!e.homeStoreId && !e.isTemporary;
  }
}

// ─── Small pieces ─────────────────────────────────────────────────────────────

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function hueFromString(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}

function Avatar({ name, avatarUrl }: { name: string; avatarUrl?: string | null }) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
    );
  }
  const h = hueFromString(name);
  return (
    <div
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
      style={{ background: `linear-gradient(135deg, hsl(${h} 65% 55%), hsl(${(h + 45) % 360} 70% 45%))` }}
    >
      {initials(name)}
    </div>
  );
}

/** One group of the Filter popover: a label and a row of pick-one chips. */
function ChoiceChips<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; count?: number }[];
}) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(o.value)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition',
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50',
              )}
            >
              {o.label}
              {o.count != null && (
                <span className={cn('text-[10px] font-black tabular-nums', active ? 'text-white/80' : 'text-slate-400')}>
                  {o.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A table header cell that sorts the list. */
function SortHeader({
  label,
  column,
  sortKey,
  sortDir,
  onSort,
  className,
}: {
  label: string;
  column: SortKey;
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = column === sortKey;
  const Icon = !active ? ArrowUpDown : sortDir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-2.5 text-left', className)}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          'inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider transition-colors',
          active ? 'text-indigo-700' : 'text-slate-400 hover:text-slate-600',
        )}
      >
        {label}
        <Icon className={cn('h-3 w-3', active ? 'opacity-100' : 'opacity-50')} />
      </button>
    </th>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function OpsEmployeesPage() {
  const { data: session, status: authStatus } = useSession();
  const router = useRouter();

  const user = session?.user as { role?: string } | undefined;
  const role = user?.role;
  const isOps = role === 'ops' || role === 'it';

  const [data, setData] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedEmployee, setSelectedEmployee] = useState<ManageEmployee | null>(null);

  const [query, setQuery] = useState('');
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [storeFilter, setStoreFilter] = useState<number | null>(null);
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [placementFilter, setPlacementFilter] = useState<PlacementFilter>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'store', dir: 'asc' });
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    if (authStatus === 'loading') return;
    if (!session) {
      router.replace('/login');
      return;
    }
    if (!isOps) router.replace('/');
  }, [authStatus, session, isOps, router]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ops/users/workspace', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Gagal memuat karyawan.');
      setData(json);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memuat karyawan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOps) void load();
  }, [isOps, load]);

  const isHO = data?.actor.isHO ?? false;

  const storeById = useMemo(() => {
    const m = new Map<number, ManageStore>();
    for (const s of data?.stores ?? []) m.set(s.id, s);
    return m;
  }, [data]);

  /** Role order = the lookup's order (PIC 1 → PIC 2 → SA); no role last. */
  const roleRank = useMemo(() => {
    const m = new Map<number, number>();
    (data?.lookups.employeeTypes ?? []).forEach((t, i) => m.set(t.id, i));
    return m;
  }, [data]);

  const storeOptions = useMemo(
    () =>
      (data?.stores ?? [])
        .filter((s) => areaFilter === 'all' || String(s.areaId) === areaFilter)
        .map((s) => ({ id: s.id, storeNo: s.storeNo ?? '', name: s.name }))
        .sort((a, b) => a.storeNo.localeCompare(b.storeNo) || a.name.localeCompare(b.name)),
    [data, areaFilter],
  );

  const storeCode = useCallback(
    (e: ManageEmployee) => (e.homeStoreId ? storeById.get(e.homeStoreId)?.storeNo ?? null : null),
    [storeById],
  );

  // Everything but the role chips — so the chips can count within it.
  const baseFiltered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.employees.filter((e) => {
      if (areaFilter !== 'all' && String(e.areaId) !== areaFilter) return false;
      if (storeFilter === NO_STORE_ID ? !!e.homeStoreId : storeFilter != null && e.homeStoreId !== storeFilter) return false;
      if (!matchesPlacement(e, placementFilter)) return false;
      if (q) {
        const hay = [e.name, e.nik, e.storeName, storeCode(e), e.areaName, e.employeeTypeLabel, e.previousStoreName];
        if (!hay.some((f) => f?.toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [data, query, areaFilter, storeFilter, placementFilter, storeCode]);

  const roleChips = useMemo<OpsChipItem<string>[]>(() => {
    const count = (pred: (e: ManageEmployee) => boolean) => baseFiltered.filter(pred).length;
    const chips: OpsChipItem<string>[] = [{ key: 'all', label: 'Semua', count: baseFiltered.length }];
    for (const t of data?.lookups.employeeTypes ?? []) {
      chips.push({ key: String(t.id), label: t.label, count: count((e) => e.employeeTypeId === t.id) });
    }
    const noRole = count((e) => e.employeeTypeId == null);
    if (noRole > 0 || roleFilter === NO_ROLE) chips.push({ key: NO_ROLE, label: 'Tanpa role', count: noRole });
    return chips;
  }, [baseFiltered, data, roleFilter]);

  const rows = useMemo(() => {
    const list = baseFiltered.filter((e) =>
      roleFilter === 'all' ? true : roleFilter === NO_ROLE ? e.employeeTypeId == null : String(e.employeeTypeId) === roleFilter,
    );
    const dir = sort.dir === 'asc' ? 1 : -1;
    const byName = (a: ManageEmployee, b: ManageEmployee) => a.name.localeCompare(b.name);
    // Rows with nothing to sort by (no store, no role, no period) always go last.
    const nullsLast = <T,>(a: T | null, b: T | null, cmp: (x: T, y: T) => number) => {
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return cmp(a, b) * dir;
    };
    return [...list].sort((a, b) => {
      let r = 0;
      switch (sort.key) {
        case 'name':
          r = byName(a, b) * dir;
          break;
        case 'store': {
          const sa = a.homeStoreId ? `${storeCode(a) ?? ''} ${a.storeName ?? ''}` : null;
          const sb = b.homeStoreId ? `${storeCode(b) ?? ''} ${b.storeName ?? ''}` : null;
          r = nullsLast(sa, sb, (x, y) => x.localeCompare(y, undefined, { numeric: true }));
          if (r === 0) {
            const ra = a.employeeTypeId != null ? roleRank.get(a.employeeTypeId) ?? 99 : 100;
            const rb = b.employeeTypeId != null ? roleRank.get(b.employeeTypeId) ?? 99 : 100;
            r = ra - rb;
          }
          break;
        }
        case 'role': {
          const ra = a.employeeTypeId != null ? roleRank.get(a.employeeTypeId) ?? 99 : null;
          const rb = b.employeeTypeId != null ? roleRank.get(b.employeeTypeId) ?? 99 : null;
          r = nullsLast(ra, rb, (x, y) => x - y);
          break;
        }
        case 'area':
          r = nullsLast(a.areaName, b.areaName, (x, y) => x.localeCompare(y));
          break;
        case 'periodEnd': {
          const pa = a.isTemporary && a.effectiveTo ? new Date(a.effectiveTo).getTime() : null;
          const pb = b.isTemporary && b.effectiveTo ? new Date(b.effectiveTo).getTime() : null;
          r = nullsLast(pa, pb, (x, y) => x - y);
          break;
        }
      }
      return r || byName(a, b);
    });
  }, [baseFiltered, roleFilter, sort, storeCode, roleRank]);

  const placementCounts = useMemo(() => {
    const all = data?.employees ?? [];
    return {
      temporary: all.filter((e) => e.isTemporary).length,
      unassigned: all.filter((e) => !e.homeStoreId).length,
    };
  }, [data]);

  const popoverCount = placementFilter !== 'all' ? 1 : 0;
  const filtersActive =
    query.trim() !== '' || areaFilter !== 'all' || storeFilter != null || roleFilter !== 'all' || popoverCount > 0;

  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  if (placementFilter !== 'all') {
    activeChips.push({ key: 'placement', label: PLACEMENT_LABEL[placementFilter], clear: () => setPlacementFilter('all') });
  }

  function clearFilters() {
    setQuery('');
    setAreaFilter('all');
    setStoreFilter(null);
    setRoleFilter('all');
    setPlacementFilter('all');
  }

  function sortBy(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  }

  const sortOptions: { key: SortKey; label: string }[] = [
    { key: 'store', label: 'Toko' },
    { key: 'name', label: 'Nama' },
    { key: 'role', label: 'Role' },
    ...(isHO ? [{ key: 'area' as const, label: 'Area' }] : []),
    { key: 'periodEnd', label: 'Akhir periode' },
  ];

  async function handleTransferComplete() {
    setSelectedEmployee(null);
    await load();
  }

  if (authStatus === 'loading' || !session) {
    return (
      <div className="flex min-h-full items-center justify-center bg-slate-50">
        <Loader2 className="h-6 w-6 animate-spin text-violet-400" />
      </div>
    );
  }

  if (!isOps) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-4 bg-slate-50 p-8 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 ring-1 ring-rose-100">
          <Shield className="h-8 w-8 text-rose-500" />
        </div>
        <div>
          <p className="text-base font-bold text-slate-800">Akses Dibatasi</p>
          <p className="mt-1 text-sm text-slate-500">
            Hanya pengguna OPS atau Admin yang dapat melihat daftar karyawan.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-slate-50">
      <OpsPageHeader
        scope="OPS · People"
        title="Employees"
        subtitle={
          data
            ? `${data.employees.length} karyawan di ${data.stores.length} toko ${isHO ? '· semua area' : '· area Anda'}`
            : 'Semua karyawan di scope Anda.'
        }
        onRefresh={load}
        refreshing={loading}
        contentClassName="w-full"
      />

      <div className="space-y-4 p-3 sm:p-6 lg:p-8">
        {/* ── Search / area / store / Filter / sort — then the role chips ── */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <OpsSearchInput
              value={query}
              onChange={setQuery}
              placeholder="Cari nama, NIK, kode / nama toko…"
              className="max-w-md"
            />

            {isHO && (data?.areas.length ?? 0) > 1 && (
              <OpsFilterSelect
                label="Area"
                value={areaFilter}
                onChange={(v) => {
                  setAreaFilter(v);
                  setStoreFilter(null);
                }}
              >
                <option value="all">Semua area</option>
                {(data?.areas ?? []).map((a) => (
                  <option key={a.id} value={String(a.id)}>{a.name}</option>
                ))}
              </OpsFilterSelect>
            )}

            <StoreCombobox
              stores={storeOptions}
              value={storeFilter}
              onChange={setStoreFilter}
              loading={loading && !data}
              allLabel="Semua toko"
              noneLabel={placementCounts.unassigned > 0 ? 'Belum ditempatkan' : undefined}
              className="h-10 w-64"
            />

            <Popover open={filterOpen} onOpenChange={setFilterOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    'flex h-10 items-center gap-2 rounded-xl border px-3 text-sm font-semibold transition',
                    popoverCount > 0
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                  )}
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  Filter
                  {popoverCount > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1 text-[11px] font-bold text-white">
                      {popoverCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" sideOffset={6} className="w-[min(92vw,26rem)] rounded-xl border-slate-200 p-0 shadow-lg">
                <div className="space-y-4 p-4">
                  <ChoiceChips<PlacementFilter>
                    label="Penempatan"
                    value={placementFilter}
                    onChange={setPlacementFilter}
                    options={[
                      { value: 'all', label: 'Semua' },
                      { value: 'permanent', label: PLACEMENT_LABEL.permanent },
                      { value: 'temporary', label: PLACEMENT_LABEL.temporary, count: placementCounts.temporary },
                      { value: 'ending', label: PLACEMENT_LABEL.ending },
                      { value: 'unassigned', label: PLACEMENT_LABEL.unassigned, count: placementCounts.unassigned },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setPlacementFilter('all')}
                    disabled={popoverCount === 0}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 disabled:opacity-40"
                  >
                    Reset filter
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterOpen(false)}
                    className="h-8 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Selesai
                  </button>
                </div>
              </PopoverContent>
            </Popover>

            <div className="ml-auto">
              <OpsSortControl
                options={sortOptions}
                sortKey={sort.key}
                sortDir={sort.dir}
                onChange={({ key, dir, keyChanged }) => setSort({ key, dir: keyChanged ? 'asc' : dir })}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <OpsChipTabs items={roleChips} value={roleFilter} onChange={setRoleFilter} />
            {filtersActive && (
              <button type="button" onClick={clearFilters} className="text-xs font-semibold text-slate-500 underline hover:text-slate-700">
                Hapus filter
              </button>
            )}
            <span className="ml-auto text-xs font-semibold tabular-nums text-slate-400">
              {loading && !data ? '…' : `${rows.length} dari ${data?.employees.length ?? 0} karyawan`}
            </span>
          </div>

          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeChips.map((chip) => (
                <span
                  key={chip.key}
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-indigo-50 pl-2.5 pr-1 text-xs font-semibold text-indigo-800 ring-1 ring-inset ring-indigo-200"
                >
                  {chip.label}
                  <button
                    type="button"
                    onClick={chip.clear}
                    aria-label={`Hapus filter ${chip.label}`}
                    className="flex h-5 w-5 items-center justify-center rounded-full text-indigo-400 hover:bg-indigo-100 hover:text-indigo-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* ── Table ── */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {loading && !data ? (
            <div className="flex min-h-[320px] items-center justify-center">
              <div className="flex flex-col items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-50">
                  <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
                </div>
                <p className="text-sm font-medium text-slate-400">Memuat karyawan…</p>
              </div>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-20 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                <Users className="h-5 w-5" />
              </div>
              <p className="text-sm font-bold text-slate-700">Tidak ada karyawan yang cocok</p>
              <p className="max-w-xs text-xs text-slate-400">
                {filtersActive ? 'Coba ubah atau hapus filter.' : 'Belum ada karyawan di scope ini.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="border-b border-slate-100 bg-slate-50/60">
                  <tr>
                    <SortHeader label="Karyawan" column="name" sortKey={sort.key} sortDir={sort.dir} onSort={sortBy} className="pl-5" />
                    <SortHeader label="Toko" column="store" sortKey={sort.key} sortDir={sort.dir} onSort={sortBy} />
                    <SortHeader label="Role" column="role" sortKey={sort.key} sortDir={sort.dir} onSort={sortBy} className={isHO ? undefined : 'pr-5'} />
                    {isHO && <SortHeader label="Area" column="area" sortKey={sort.key} sortDir={sort.dir} onSort={sortBy} className="pr-5" />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <EmployeeRow
                      key={e.id}
                      employee={e}
                      storeNo={storeCode(e)}
                      showArea={isHO}
                      onClick={() => setSelectedEmployee(e)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {selectedEmployee && data && (
        <EmployeeDetailSheet
          employee={selectedEmployee}
          stores={data.stores}
          employeeTypes={data.lookups.employeeTypes}
          employeeRoleId={data.lookups.employeeRoleId}
          isHO={data.actor.isHO}
          onClose={() => setSelectedEmployee(null)}
          onTransferComplete={handleTransferComplete}
          onEditSaved={async () => {
            await load();
            setSelectedEmployee(null);
          }}
        />
      )}
    </div>
  );
}

// ─── Row ──────────────────────────────────────────────────────────────────────

function EmployeeRow({
  employee: e,
  storeNo,
  showArea,
  onClick,
}: {
  employee: ManageEmployee;
  storeNo: string | null;
  showArea: boolean;
  onClick: () => void;
}) {
  const tempDays = e.isTemporary ? daysFromNow(e.effectiveTo) : null;
  const tempEnding = tempDays != null && tempDays <= ENDING_SOON_DAYS;

  return (
    <tr
      onClick={onClick}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          onClick();
        }
      }}
      tabIndex={0}
      aria-label={`Kelola ${e.name}`}
      className="cursor-pointer border-b border-slate-50 align-top transition-colors last:border-0 hover:bg-violet-50/40 focus-visible:bg-violet-50/60 focus-visible:outline-none"
    >
      <td className="py-2.5 pl-5 pr-3">
        <div className="flex items-center gap-2.5">
          <Avatar name={e.name} avatarUrl={e.avatarUrl} />
          <div className="min-w-0">
            <p className="truncate font-semibold text-slate-900">{e.name}</p>
            <p className="truncate text-[11px] text-slate-400">NIK {e.nik}</p>
          </div>
        </div>
      </td>

      <td className="px-3 py-2.5">
        {e.homeStoreId ? (
          <div className="min-w-0">
            <p className="leading-snug text-slate-800">
              {storeNo && <span className="mr-1.5 font-mono text-xs font-semibold text-indigo-700">{storeNo}</span>}
              <span className="font-medium">{e.storeName ?? '—'}</span>
            </p>
            {e.isTemporary && (
              <p className="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold',
                    tempEnding ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-amber-200 bg-amber-50 text-amber-700',
                  )}
                >
                  <CalendarClock className="h-2.5 w-2.5" />
                  Periode{e.effectiveTo ? ` · berakhir ${formatRelativeEnd(e.effectiveTo)}` : ''}
                </span>
                {e.previousStoreName && (
                  <span className="text-[10px] font-semibold text-slate-400">dari {e.previousStoreName}</span>
                )}
              </p>
            )}
          </div>
        ) : (
          <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
            Belum ditempatkan
          </span>
        )}
      </td>

      <td className="px-3 py-2.5">
        {e.employeeTypeLabel ? (
          <span className="inline-flex rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
            {e.employeeTypeLabel}
          </span>
        ) : (
          <span className="text-xs text-slate-300">—</span>
        )}
      </td>

      {showArea && <td className="py-2.5 pl-3 pr-5 text-slate-500">{e.areaName ?? '—'}</td>}

    </tr>
  );
}

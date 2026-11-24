'use client';
// components/ops/stores/StoreEditSheet.tsx
//
// Side sheet for creating a new store or editing an existing one's name,
// address, and geolocation (latitude/longitude/geofence radius), plus — IT
// only — its storage locations: extra geotags that count ONLY for Item
// Receiving (lib/store-storage-locations.ts).

import { useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Crosshair, Loader2, Lock, Mail, MapPin, Plus, Store as StoreIcon, Trash2, Warehouse } from 'lucide-react';
import { toast } from 'sonner';

import { Sheet, SheetContent, SheetTitle, SheetDescription, SheetHeader, SheetFooter } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { StoreRow } from '@/app/api/ops/stores/route';
import { STORE_STATUSES, STORE_STATUS_LABEL, type StoreStatus } from '@/lib/store-status';
import {
  STORAGE_LOCATIONS_MAX,
  STORAGE_NAME_MAX,
  distanceFromStoreM,
  parseStorageLocations,
} from '@/lib/store-storage-locations';

/** A storage location row being edited; `key` is local only, `id` = a saved row. */
interface StorageDraft {
  key: string;
  id?: number;
  name: string;
  latitude: string;
  longitude: string;
  geofenceRadiusM: string;
}

// Google Maps copies coordinates as "-6.1630687, 106.7739266".
const COORDINATE_PAIR = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/;

function storagePayload(rows: StorageDraft[]) {
  return rows.map(({ id, name, latitude, longitude, geofenceRadiusM }) => ({
    ...(id !== undefined ? { id } : {}),
    name: name.trim(),
    latitude: latitude.trim(),
    longitude: longitude.trim(),
    geofenceRadiusM: geofenceRadiusM.trim(),
  }));
}

function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : `${m} m`;
}

interface AreaOption {
  id: number;
  name: string;
}

interface Props {
  mode: 'create' | 'edit';
  store?: StoreRow;
  areas: AreaOption[];
  /** Locks the area picker to a single area (OPS Area scope, or "add store" from an empty area section). */
  fixedAreaId?: number;
  onClose: () => void;
  onSaved: () => void;
}

export default function StoreEditSheet({ mode, store, areas, fixedAreaId, onClose, onSaved }: Props) {
  const { data: session } = useSession();
  const isIt = session?.user?.role === 'it';

  const [storeNo, setStoreNo] = useState(store?.storeNo ?? '');
  const [name, setName] = useState(store?.name ?? '');
  const [address, setAddress] = useState(store?.address ?? '');
  const [areaId, setAreaId] = useState<string>(
    String(fixedAreaId ?? store?.areaId ?? areas[0]?.id ?? ''),
  );
  // Back-office only — IT sets the BC dept code and a store's starting status.
  const [deptCode, setDeptCode] = useState(store?.deptCode ?? '');
  const [email, setEmail] = useState(store?.email ?? '');
  const [status, setStatus] = useState<StoreStatus>('ready_to_open');
  const [latitude, setLatitude] = useState(store?.latitude ?? '');
  const [longitude, setLongitude] = useState(store?.longitude ?? '');
  const [geofenceRadiusM, setGeofenceRadiusM] = useState(store?.geofenceRadiusM ?? '');
  const [initialStorage] = useState<StorageDraft[]>(() =>
    (store?.storageLocations ?? []).map((l) => ({
      key: `saved-${l.id}`,
      id: l.id,
      name: l.name,
      latitude: l.latitude,
      longitude: l.longitude,
      geofenceRadiusM: String(Number(l.geofenceRadiusM)),
    })),
  );
  const [storage, setStorage] = useState<StorageDraft[]>(initialStorage);
  const storageDirty = useMemo(
    () => JSON.stringify(storagePayload(storage)) !== JSON.stringify(storagePayload(initialStorage)),
    [storage, initialStorage],
  );
  /** Which "use current location" is running: 'store', or a storage row's key. */
  const [locating, setLocating] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Moving a store to another area is IT-only (the API also allows OPS HO).
  const areaLocked = mode === 'edit' ? !isIt : fixedAreaId !== undefined;

  // Split a pasted Google Maps pair across both fields instead of leaving the
  // whole string in latitude.
  function handleCoordinatePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const m = COORDINATE_PAIR.exec(e.clipboardData.getData('text'));
    if (!m) return;
    e.preventDefault();
    setLatitude(m[1]);
    setLongitude(m[2]);
  }

  function locate(target: string, onFix: (lat: string, lng: string) => void) {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported on this device.');
      return;
    }
    setLocating(target);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onFix(pos.coords.latitude.toFixed(7), pos.coords.longitude.toFixed(7));
        setLocating(null);
      },
      () => {
        toast.error('Could not get your current location.');
        setLocating(null);
      },
      { timeout: 10_000, maximumAge: 0 },
    );
  }

  function useCurrentLocation() {
    locate('store', (lat, lng) => { setLatitude(lat); setLongitude(lng); });
  }

  // ── Storage locations (Item Receiving only) ──
  function updateStorage(key: string, patch: Partial<StorageDraft>) {
    setStorage((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function addStorage() {
    setStorage((rows) => [
      ...rows,
      { key: `new-${Date.now()}-${rows.length}`, name: '', latitude: '', longitude: '', geofenceRadiusM: '' },
    ]);
  }

  function removeStorage(key: string) {
    setStorage((rows) => rows.filter((r) => r.key !== key));
  }

  function handleStoragePaste(key: string, e: React.ClipboardEvent<HTMLInputElement>) {
    const m = COORDINATE_PAIR.exec(e.clipboardData.getData('text'));
    if (!m) return;
    e.preventDefault();
    updateStorage(key, { latitude: m[1], longitude: m[2] });
  }

  async function handleSubmit() {
    setError(null);

    if (!name.trim()) { setError('Name is required.'); return; }
    if (mode === 'create' && !storeNo.trim()) { setError('Store code is required.'); return; }
    if (!address.trim()) { setError('Address is required.'); return; }
    if (mode === 'create' && !areaId) { setError('Area is required.'); return; }
    if (isIt && ((latitude && !longitude) || (!latitude && longitude))) {
      setError('Provide both latitude and longitude, or leave both empty.');
      return;
    }
    const sendStorage = isIt && (mode === 'create' ? storage.length > 0 : storageDirty);
    if (sendStorage) {
      const checked = parseStorageLocations(storagePayload(storage));
      if (!checked.ok) { setError(checked.error); return; }
    }

    setSaving(true);
    try {
      const location = isIt
        ? {
            latitude: latitude || null,
            longitude: longitude || null,
            geofenceRadiusM: geofenceRadiusM || null,
            ...(sendStorage ? { storageLocations: storagePayload(storage) } : {}),
          }
        : {};

      const payload =
        mode === 'create'
          ? {
              storeNo: storeNo.trim(),
              name: name.trim(),
              address: address.trim(),
              areaId: Number(areaId),
              ...location,
              ...(isIt ? { status, deptCode: deptCode.trim() || null, email: email.trim() || null } : {}),
            }
          : {
              name: name.trim(),
              address: address.trim(),
              ...(isIt && Number(areaId) !== store?.areaId ? { areaId: Number(areaId) } : {}),
              ...location,
              ...(isIt ? { deptCode: deptCode.trim() || null, email: email.trim() || null } : {}),
            };

      const url = mode === 'create' ? '/api/ops/stores' : `/api/ops/stores/${store!.id}`;
      const res = await fetch(url, {
        method: mode === 'create' ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data?.error ?? 'Failed to save store.');
      }

      toast.success(mode === 'create' ? 'Store created.' : 'Store updated.');
      onSaved();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <StoreIcon className="h-4 w-4 text-indigo-500" />
            {mode === 'create' ? 'Add Store' : `Edit ${store?.name}`}
          </SheetTitle>
          <SheetDescription>
            {mode === 'create'
              ? 'Create a new store and set its location.'
              : 'Update the store name, address, area and map location.'}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {mode === 'create' && (
            <div className="space-y-1.5">
              <Label htmlFor="storeNo">Store code</Label>
              <Input
                id="storeNo"
                value={storeNo}
                onChange={(e) => setStoreNo(e.target.value)}
                placeholder="e.g. FF001"
                disabled={saving}
              />
              <p className="text-[11px] text-muted-foreground">
                Must match the Business Central / POS store code exactly.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="name">Store name</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Fisik Football - Daan Mogot"
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="address">Address</Label>
            <Input
              id="address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. DKI · Daan Mogot, DKI Jakarta"
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="area">Area</Label>
              <Select value={areaId} onValueChange={setAreaId} disabled={saving || areaLocked}>
                <SelectTrigger id="area" className="w-full">
                  <SelectValue placeholder="Select area" />
                </SelectTrigger>
                <SelectContent>
                  {areas.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>{a.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {mode === 'edit' && !isIt && (
                <p className="text-[11px] text-muted-foreground">Only IT can move a store to another area.</p>
              )}
          </div>

          {mode === 'create' && (
            <div className="space-y-1.5">
              <Label htmlFor="status">Status</Label>
              {isIt ? (
                <Select value={status} onValueChange={(v) => setStatus(v as StoreStatus)} disabled={saving}>
                  <SelectTrigger id="status" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STORE_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>{STORE_STATUS_LABEL[s]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input id="status" value={STORE_STATUS_LABEL.ready_to_open} disabled />
              )}
              <p className="text-[11px] text-muted-foreground">
                Ready to Open is for preparation (schedule, targets) — no attendance, tasks or petty cash until IT
                activates the store.
              </p>
            </div>
          )}

          {isIt && (
            <div className="space-y-1.5">
              <Label htmlFor="deptCode">BC dept code</Label>
              <Input
                id="deptCode"
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                placeholder="e.g. SALES-02-01-001"
                disabled={saving}
              />
              <p className="text-[11px] text-muted-foreground">
                Business Central dimension value. Visible to IT and Finance only.
              </p>
            </div>
          )}

          {isIt && (
            <div className="space-y-1.5">
              <Label htmlFor="storeEmail" className="flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                Store email
              </Label>
              <Input
                id="storeEmail"
                type="email"
                inputMode="email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. daanmogot@fisikfootball.com"
                disabled={saving}
              />
              <p className="text-[11px] text-muted-foreground">
                Staff type this with their NIK on &quot;Lupa password&quot;; every reset email (request received, the
                link, success) goes here. Visible to IT only.
              </p>
            </div>
          )}

          <div className="space-y-2 rounded-xl border border-border bg-secondary/40 p-3">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <MapPin className="h-3.5 w-3.5" />
                Location
                {!isIt && <Lock className="h-3 w-3 text-muted-foreground" />}
              </p>
              {isIt && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={useCurrentLocation}
                  disabled={saving || locating !== null}
                  className="h-7 gap-1.5 text-xs"
                >
                  {locating === 'store' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Crosshair className="h-3 w-3" />}
                  Use current location
                </Button>
              )}
            </div>

            {!isIt && (
              <p className="text-[11px] text-muted-foreground">Only IT can change a store&apos;s location.</p>
            )}
            {isIt && (
              <p className="text-[11px] text-muted-foreground">
                Tip: paste coordinates copied from Google Maps (e.g. -6.16, 106.77) into Latitude to fill both.
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="latitude" className="text-[11px] font-normal text-muted-foreground">Latitude</Label>
                <Input
                  id="latitude"
                  inputMode="decimal"
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  onPaste={handleCoordinatePaste}
                  placeholder="-6.1630687"
                  disabled={saving || !isIt}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="longitude" className="text-[11px] font-normal text-muted-foreground">Longitude</Label>
                <Input
                  id="longitude"
                  inputMode="decimal"
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  placeholder="106.7739266"
                  disabled={saving || !isIt}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="geofenceRadiusM" className="text-[11px] font-normal text-muted-foreground">
                Geofence radius (meters)
              </Label>
              <Input
                id="geofenceRadiusM"
                inputMode="decimal"
                value={geofenceRadiusM}
                onChange={(e) => setGeofenceRadiusM(e.target.value)}
                placeholder="100"
                disabled={saving || !isIt}
              />
              <p className="text-[11px] text-muted-foreground">
                How close an employee must be to this point to check in and do tasks.
              </p>
            </div>
          </div>

          {(isIt || storage.length > 0) && (
            <div className="space-y-2.5 rounded-xl border border-border bg-secondary/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Warehouse className="h-3.5 w-3.5" />
                  Storage locations
                  <span className="rounded-full bg-sky-100 px-1.5 py-px text-[10px] font-semibold text-sky-700">
                    Item Receiving only
                  </span>
                  {!isIt && <Lock className="h-3 w-3 text-muted-foreground" />}
                </p>
                {storage.length > 0 && (
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {storage.length}/{STORAGE_LOCATIONS_MAX}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                For a stock room far from the store. Staff can confirm <span className="font-medium">Receiving</span> on
                the Transfer page at the store location above <span className="font-medium">or</span> at any of these
                points. Check-in and every other task still use the store location only.
                {!isIt && ' Only IT can change them.'}
              </p>

              {storage.length === 0 && (
                <p className="rounded-lg border border-dashed border-border bg-background/60 px-3 py-2.5 text-center text-[11px] text-muted-foreground">
                  No storage locations — Receiving uses the store location only.
                </p>
              )}

              {storage.map((row, i) => {
                const away = distanceFromStoreM({ latitude, longitude }, row);
                return (
                  <div key={row.key} className="space-y-2 rounded-lg border border-border bg-background p-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-sky-50 text-[11px] font-semibold text-sky-700">
                        {i + 1}
                      </span>
                      <Input
                        aria-label={`Storage location ${i + 1} name`}
                        value={row.name}
                        maxLength={STORAGE_NAME_MAX}
                        onChange={(e) => updateStorage(row.key, { name: e.target.value })}
                        placeholder="e.g. Gudang lantai 3"
                        disabled={saving || !isIt}
                        className="h-8 text-sm"
                      />
                      {isIt && (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Use current location"
                            aria-label={`Use current location for storage location ${i + 1}`}
                            onClick={() => locate(row.key, (lat, lng) => updateStorage(row.key, { latitude: lat, longitude: lng }))}
                            disabled={saving || locating !== null}
                            className="h-8 w-8 shrink-0"
                          >
                            {locating === row.key
                              ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              : <Crosshair className="h-3.5 w-3.5" />}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Remove"
                            aria-label={`Remove storage location ${i + 1}`}
                            onClick={() => removeStorage(row.key)}
                            disabled={saving}
                            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                    <div className="grid grid-cols-[1fr_1fr_5.5rem] gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-normal text-muted-foreground">Latitude</Label>
                        <Input
                          aria-label={`Storage location ${i + 1} latitude`}
                          inputMode="decimal"
                          value={row.latitude}
                          onChange={(e) => updateStorage(row.key, { latitude: e.target.value })}
                          onPaste={(e) => handleStoragePaste(row.key, e)}
                          placeholder="-6.1630687"
                          disabled={saving || !isIt}
                          className="h-8 text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-normal text-muted-foreground">Longitude</Label>
                        <Input
                          aria-label={`Storage location ${i + 1} longitude`}
                          inputMode="decimal"
                          value={row.longitude}
                          onChange={(e) => updateStorage(row.key, { longitude: e.target.value })}
                          placeholder="106.7739266"
                          disabled={saving || !isIt}
                          className="h-8 text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-normal text-muted-foreground">Radius (m)</Label>
                        <Input
                          aria-label={`Storage location ${i + 1} radius in metres`}
                          inputMode="decimal"
                          value={row.geofenceRadiusM}
                          onChange={(e) => updateStorage(row.key, { geofenceRadiusM: e.target.value })}
                          placeholder="100"
                          disabled={saving || !isIt}
                          className="h-8 text-sm"
                        />
                      </div>
                    </div>
                    {away !== null && (
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <MapPin className="h-3 w-3 shrink-0" />
                        {formatDistance(away)} from the store location
                      </p>
                    )}
                  </div>
                );
              })}

              {isIt && storage.length < STORAGE_LOCATIONS_MAX && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addStorage}
                  disabled={saving}
                  className="h-8 w-full gap-1.5 border-dashed bg-background/60 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add storage location
                </Button>
              )}
              {isIt && storage.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  Tip: paste Google Maps coordinates into Latitude to fill both. Empty radius = 100 m.
                </p>
              )}
            </div>
          )}
        </div>

        <SheetFooter className="flex-row gap-2 border-t border-border">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving} className="flex-1">
            Cancel
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={saving} className="flex-1 gap-1.5">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === 'create' ? 'Create Store' : 'Save Changes'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

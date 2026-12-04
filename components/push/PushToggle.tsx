'use client';
// components/push/PushToggle.tsx
//
// The "notifications on this device" row at the bottom of every bell dropdown
// (employee, Ops, Finance/Audit/IT). One row, one state from usePushState:
// turn on (asks permission), on + "Test" + turn off, or why it can't be on
// here (blocked, iPhone needs Add to Home Screen, browser without push).

import { useState } from 'react';
import { BellOff, BellRing, Loader2, Send, Smartphone } from 'lucide-react';
import { toast } from 'sonner';

import { sendTestPush } from '@/lib/client/push';
import { cn } from '@/lib/utils';
import { usePushState } from './usePushState';

export type PushLang = 'id' | 'en';

export const PUSH_COPY = {
  id: {
    title: 'Notifikasi di perangkat ini',
    on: 'Aktif — muncul di layar HP / komputer',
    off: 'Belum aktif — hanya terlihat di lonceng',
    enable: 'Aktifkan',
    disable: 'Matikan',
    test: 'Tes',
    denied: 'Diblokir di browser. Buka pengaturan situs browser → Notifikasi → Izinkan, lalu muat ulang.',
    ios: 'Di iPhone/iPad: ketuk Bagikan → "Tambah ke Layar Utama", lalu buka PRISM dari ikon itu.',
    unsupported: 'Browser ini tidak mendukung notifikasi. Gunakan Chrome, Edge, Firefox atau Safari terbaru.',
    notConfigured: 'Notifikasi belum disiapkan di server.',
    enabled: 'Notifikasi aktif di perangkat ini.',
    stillOff: 'Izin notifikasi tidak diberikan.',
    failed: 'Gagal mengaktifkan notifikasi.',
    testSent: (n: number) => `Notifikasi tes dikirim ke ${n} perangkat.`,
    testNone: 'Belum ada perangkat aktif untuk dikirimi.',
    testFailed: 'Notifikasi tes gagal dikirim.',
  },
  en: {
    title: 'Notifications on this device',
    on: 'On — shown on your phone / desktop',
    off: 'Off — only in the bell',
    enable: 'Turn on',
    disable: 'Turn off',
    test: 'Test',
    denied: 'Blocked in the browser. Open the site settings → Notifications → Allow, then reload.',
    ios: 'On iPhone/iPad: tap Share → "Add to Home Screen", then open PRISM from that icon.',
    unsupported: "This browser can't show notifications. Use a recent Chrome, Edge, Firefox or Safari.",
    notConfigured: 'Push notifications are not set up on the server.',
    enabled: 'Notifications are on for this device.',
    stillOff: 'Notification permission was not given.',
    failed: 'Could not turn notifications on.',
    testSent: (n: number) => `Test notification sent to ${n} device${n === 1 ? '' : 's'}.`,
    testNone: 'No device is turned on yet.',
    testFailed: 'Could not send the test notification.',
  },
} as const;

export default function PushToggle({ lang = 'en', className }: { lang?: PushLang; className?: string }) {
  const t = PUSH_COPY[lang];
  const { state, busy, enable, disable } = usePushState();
  const [testing, setTesting] = useState(false);

  if (state === 'loading' || state === 'not-configured') return null;

  async function onEnable() {
    try {
      const next = await enable();
      if (next === 'on') toast.success(t.enabled);
      else if (next === 'off' || next === 'denied') toast.message(t.stillOff);
    } catch {
      toast.error(t.failed);
    }
  }

  async function onTest() {
    setTesting(true);
    try {
      const r = await sendTestPush();
      if (!r.ok) toast.error(r.error ?? t.testFailed);
      else if (r.sent === 0) toast.message(t.testNone);
      else toast.success(t.testSent(r.sent));
    } finally {
      setTesting(false);
    }
  }

  const blocked = state === 'denied' || state === 'ios-install' || state === 'unsupported';
  const note = state === 'denied' ? t.denied : state === 'ios-install' ? t.ios : state === 'unsupported' ? t.unsupported : null;

  return (
    <div className={cn('border-t border-border px-3.5 py-2.5', className)}>
      <div className="flex items-center gap-2.5">
        <span
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
            state === 'on' ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground',
          )}
        >
          {state === 'on' ? (
            <BellRing className="h-3.5 w-3.5" />
          ) : state === 'ios-install' ? (
            <Smartphone className="h-3.5 w-3.5" />
          ) : (
            <BellOff className="h-3.5 w-3.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold text-foreground">{t.title}</p>
          {!blocked && (
            <p className="text-[10px] text-muted-foreground">{state === 'on' ? t.on : t.off}</p>
          )}
        </div>
        {state === 'off' && (
          <button
            type="button"
            onClick={onEnable}
            disabled={busy}
            className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary px-3 text-[11px] font-semibold text-primary-foreground disabled:opacity-60"
          >
            {busy && <Loader2 className="h-3 w-3 animate-spin" />}
            {t.enable}
          </button>
        )}
        {state === 'on' && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onTest}
              disabled={testing}
              className="flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-[11px] font-semibold text-foreground hover:bg-secondary disabled:opacity-60"
            >
              {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
              {t.test}
            </button>
            <button
              type="button"
              onClick={() => void disable()}
              disabled={busy}
              className="flex h-8 items-center rounded-lg px-2 text-[11px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-60"
            >
              {t.disable}
            </button>
          </div>
        )}
      </div>
      {note && <p className="mt-1.5 text-[10.5px] leading-snug text-muted-foreground">{note}</p>}
    </div>
  );
}

'use client';
// components/push/PushPromptCard.tsx
//
// Staff home (/employee) nudge: "turn on notifications on this phone". Shown
// only while this browser could have push but doesn't (state 'off', or an
// iPhone that first needs Add to Home Screen), never when the user turned it
// off here on purpose, and hidden for a week after "Nanti". Drawn for the
// primary-coloured hero, like the check-in / break banners above it.

import { useState } from 'react';
import { BellRing, Loader2, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';

import { pushTurnedOffHere } from '@/lib/client/push';
import { PUSH_COPY } from './PushToggle';
import { usePushState } from './usePushState';

const DISMISS_KEY = 'prism-push-prompt-dismissed-at';
const DISMISS_DAYS = 7;

function dismissedRecently(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

export default function PushPromptCard() {
  const { state, busy, enable } = usePushState();
  const [hidden, setHidden] = useState(false);

  // `state` is 'loading' on the server and the first client render, so
  // localStorage is only read once the browser answered — no hydration mismatch.
  if (hidden || (state !== 'off' && state !== 'ios-install')) return null;
  if (dismissedRecently() || pushTurnedOffHere()) return null;

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* private mode — just hide for now */
    }
    setHidden(true);
  }

  async function onEnable() {
    try {
      const next = await enable();
      if (next === 'on') toast.success(PUSH_COPY.id.enabled);
      else toast.message(next === 'denied' ? PUSH_COPY.id.denied : PUSH_COPY.id.stillOff);
    } catch {
      toast.error(PUSH_COPY.id.failed);
    }
  }

  const ios = state === 'ios-install';

  return (
    <div className="flex items-start gap-3 rounded-2xl border border-white/15 bg-white/10 px-3.5 py-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/15">
        {ios ? <Smartphone className="h-4 w-4 text-primary-foreground" /> : <BellRing className="h-4 w-4 text-primary-foreground" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-primary-foreground">Aktifkan notifikasi di HP</p>
        <p className="mt-0.5 text-[11px] leading-snug text-primary-foreground/70">
          {ios
            ? PUSH_COPY.id.ios
            : 'Transfer order, issue, petty cash & pengingat langsung muncul di layar HP, walau PRISM sedang ditutup.'}
        </p>
        {!ios && (
          <button
            type="button"
            onClick={onEnable}
            disabled={busy}
            className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-[11px] font-bold text-primary disabled:opacity-70"
          >
            {busy && <Loader2 className="h-3 w-3 animate-spin" />}
            Aktifkan sekarang
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Nanti"
        className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-primary-foreground/60 hover:bg-white/10"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

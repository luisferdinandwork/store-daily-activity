'use client';
// components/push/usePushState.ts — this browser's web push state, kept in
// step across every toggle / prompt on the page (lib/client/push.ts announces
// each change).

import { useCallback, useEffect, useState } from 'react';

import { disablePush, enablePush, getPushState, onPushChange, type PushState } from '@/lib/client/push';

export function usePushState() {
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setState(await getPushState().catch((): PushState => 'unsupported'));
  }, []);

  useEffect(() => {
    void refresh();
    return onPushChange(() => void refresh());
  }, [refresh]);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      const next = await enablePush();
      setState(next);
      return next;
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      setState(await disablePush());
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, busy, enable, disable, refresh };
}

'use client';
// components/push/PushRegistrar.tsx
//
// Mounted once for signed-in users (app/layout.tsx). Registers the service
// worker, silently re-syncs this browser's push subscription when PRISM is
// already allowed (lib/client/push.ts → syncPushSubscription), and follows a
// tapped push to its page when the worker could not navigate the tab itself.

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { syncPushSubscription } from '@/lib/client/push';

export default function PushRegistrar() {
  const router = useRouter();

  useEffect(() => {
    void syncPushSubscription().catch(() => {});
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    function onMessage(e: MessageEvent) {
      const data = e.data as { type?: string; url?: string } | null;
      if (data?.type === 'prism-push-open' && typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//')) {
        router.push(data.url);
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [router]);

  return null;
}

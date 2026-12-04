// lib/client/sign-out.ts
//
// Every "Log out" button goes through this: the device first stops getting
// the leaving user's push notifications (shared store phones!), then NextAuth
// signs out. The push step is capped at 2 s and never blocks the sign-out.

import { signOut } from 'next-auth/react';

import { forgetPushDevice } from '@/lib/client/push';

export async function signOutAndForgetDevice(options: Parameters<typeof signOut>[0] = { callbackUrl: '/login' }) {
  await forgetPushDevice();
  return signOut(options);
}

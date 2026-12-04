// app/api/account/push/route.ts
//
// Web push devices of the signed-in user (any role) — lib/db/utils/push.ts.
//
// GET    ?endpoint=…  → { configured, publicKey, devices, registered }
//                       `registered` = this browser's endpoint is saved for this user.
// POST   { subscription }  → save / re-point this browser to the current user
// DELETE { endpoint }      → forget this browser (turned off, or signing out)

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';
import {
  countPushDevices,
  isPushDeviceRegistered,
  parseBrowserSubscription,
  removePushSubscription,
  savePushSubscription,
} from '@/lib/db/utils/push';
import { getVapidConfig } from '@/lib/push/config';

async function sessionUserId(): Promise<string | null> {
  const session = await getServerSession(authOptions);
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

const unauthorized = () => NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

export async function GET(req: NextRequest) {
  const userId = await sessionUserId();
  if (!userId) return unauthorized();

  const vapid = getVapidConfig();
  const endpoint = req.nextUrl.searchParams.get('endpoint');
  const [devices, registered] = await Promise.all([
    countPushDevices(userId),
    endpoint ? isPushDeviceRegistered(userId, endpoint) : Promise.resolve(false),
  ]);
  return NextResponse.json({
    success: true,
    configured: !!vapid,
    publicKey: vapid?.publicKey ?? null,
    devices,
    registered,
  });
}

export async function POST(req: NextRequest) {
  const userId = await sessionUserId();
  if (!userId) return unauthorized();
  if (!getVapidConfig()) {
    return NextResponse.json({ success: false, error: 'Push notifications are not set up on this server.' }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const sub = parseBrowserSubscription(body?.subscription);
  if (!sub) return NextResponse.json({ success: false, error: 'Invalid push subscription.' }, { status: 400 });

  await savePushSubscription(userId, sub, req.headers.get('user-agent'));
  return NextResponse.json({ success: true, devices: await countPushDevices(userId) });
}

export async function DELETE(req: NextRequest) {
  const userId = await sessionUserId();
  if (!userId) return unauthorized();

  const body = await req.json().catch(() => null);
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : null;
  if (!endpoint) return NextResponse.json({ success: false, error: 'endpoint is required.' }, { status: 400 });

  const removed = await removePushSubscription(userId, endpoint);
  return NextResponse.json({ success: true, removed });
}

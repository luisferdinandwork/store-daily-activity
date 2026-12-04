// app/api/account/push/test/route.ts
//
// POST — sends a test push to every device of the signed-in user. Nothing is
// written to the bell; answers how many devices got it.

import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';

import { authOptions } from '@/lib/auth';
import { sendPush } from '@/lib/db/utils/push';
import { buildPushPayload } from '@/lib/push/payload';

export async function POST() {
  const session = await getServerSession(authOptions);
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const payload = buildPushPayload({
    type: 'push_test',
    title: 'PRISM · Tes notifikasi',
    body: 'Notifikasi PRISM sudah aktif di perangkat ini. Ketuk untuk membuka PRISM.',
    link: '/',
  });
  // Every test shows as a new entry instead of replacing the previous one.
  payload.tag = `push_test:${Date.now()}`;

  const result = await sendPush([{ userId, payload }]);
  if (!result.configured) {
    return NextResponse.json({ success: false, error: 'Push notifications are not set up on this server.' }, { status: 503 });
  }
  return NextResponse.json({ success: true, ...result });
}

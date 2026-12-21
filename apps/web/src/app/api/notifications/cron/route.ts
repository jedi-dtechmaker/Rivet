import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { deliverNotifications, notificationsEnabled, queueStaleNotifications } from '@/lib/notifications';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get('authorization');
  if (!secret || !provided) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const expected = Buffer.from(`Bearer ${secret}`), actual = Buffer.from(provided);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!notificationsEnabled()) return NextResponse.json({ enabled: false });
  try {
    await queueStaleNotifications();
    return NextResponse.json(await deliverNotifications(), { headers: { 'Cache-Control': 'no-store' } });
  } catch { console.error('[notifications] Scheduled delivery failed.'); return NextResponse.json({ error: 'Notification delivery unavailable.' }, { status: 503 }); }
}

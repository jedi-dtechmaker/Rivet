import { NextResponse } from 'next/server';
import { dedicatedWorkerAuthorized } from '@/lib/dedicated-worker-auth';

/** Connectivity check only. This endpoint cannot claim or run jobs. */
export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!dedicatedWorkerAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
  return NextResponse.json({ ok: true, service: 'rivet-worker', protocol: 1 }, { headers });
}

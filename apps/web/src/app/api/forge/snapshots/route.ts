import { NextResponse } from 'next/server';
import { forgeAccount, forgeHeaders, forgeRepositories } from '@/lib/forge-access';
import { forgeFeatureEnabled } from '@/lib/forge-feature';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!forgeFeatureEnabled()) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: forgeHeaders });
  const account = await forgeAccount();
  if (!account) return NextResponse.json({ error: 'Sign in to use Rivet Forge.' }, { status: 401, headers: forgeHeaders });
  try {
    const repositories = await forgeRepositories(account.user.id);
    return NextResponse.json({ repositories }, { headers: forgeHeaders });
  } catch {
    return NextResponse.json({ error: 'Saved backups could not be loaded.' }, { status: 503, headers: forgeHeaders });
  }
}

import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { forgeFeatureEnabled } from '@/lib/forge-feature';
import { ForgeWorkspace } from '@/components/ForgeWorkspace';

export const metadata: Metadata = { title: 'Forge · Rivet' };

export default async function ForgePage() {
  if (!forgeFeatureEnabled()) notFound();
  if (!await getServerSession(authOptions)) redirect('/signin');
  return <ForgeWorkspace />;
}

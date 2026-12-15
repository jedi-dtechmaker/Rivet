'use server';

import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db, prisma } from '@/lib/db';
import { revalidatePath } from 'next/cache';

export type SettingsResult = { error: string; saved: boolean };

export async function saveSettings(previousState: SettingsResult, formData: FormData): Promise<SettingsResult> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.rivetUserId && !session?.user?.id) return { error: 'Sign in before saving your settings.', saved: false };
  const bio = formData.get('bio');
  if (typeof bio !== 'string' || bio.trim().length > 160) return { error: 'Your bio must be 160 characters or fewer.', saved: false };
  try {
    const user = session.user.rivetUserId ? await prisma.user.findUnique({ where: { id: session.user.rivetUserId } }) : await db.findUserByGithubId(session.user.id!);
    if (!user) return { error: 'Your Rivet account could not be found. Please sign in again.', saved: false };
    const data = { bio: bio.trim(), isProfilePublic: formData.get('isProfilePublic') === 'on' };
    if (session.user.rivetUserId) await prisma.user.update({ where: { id: session.user.rivetUserId }, data });
    else await db.updateUserSettings(session.user.id!, data);
    if (user.githubUsername) revalidatePath(`/${user.githubUsername}`);
    revalidatePath('/settings');
    revalidatePath('/explore');
    return { error: '', saved: true };
  } catch { return { error: 'Your settings could not be saved. Please retry.', saved: false }; }
}

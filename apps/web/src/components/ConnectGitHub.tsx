'use client';
import { signIn } from 'next-auth/react';
import { Github } from 'lucide-react';

export function ConnectGitHub({ callbackUrl = '/dashboard' }: { callbackUrl?: string }) {
  return <button type="button" className="btn btn--primary" onClick={() => signIn('github', { callbackUrl })}><Github size={18} /> Connect GitHub</button>;
}

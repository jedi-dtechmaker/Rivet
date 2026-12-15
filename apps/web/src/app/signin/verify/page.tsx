import { redirect } from 'next/navigation';

// Legacy sign-in links no longer authenticate. Email authentication uses OTPs.
export default function LegacyEmailVerification() { redirect('/signin'); }

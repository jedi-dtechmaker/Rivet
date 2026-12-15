export function walletRequestOrigin(req: Request) {
  const expected = new URL(process.env.NEXTAUTH_URL || req.url).origin;
  if (req.headers.get('origin') !== expected) {
    throw new Error('Invalid request origin');
  }
  return expected;
}

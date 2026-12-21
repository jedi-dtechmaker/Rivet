import { timingSafeEqual } from 'node:crypto';

/** A dedicated credential; never fall back to the session or backup secret. */
export function dedicatedWorkerAuthorized(request: Request) {
  const expected = process.env.RIVET_WORKER_SECRET;
  const supplied = request.headers.get('authorization');
  if (!expected || Buffer.byteLength(expected) < 32 || !supplied?.startsWith('Bearer ')) return false;
  const a = Buffer.from(expected), b = Buffer.from(supplied.slice(7));
  return a.length === b.length && timingSafeEqual(a, b);
}

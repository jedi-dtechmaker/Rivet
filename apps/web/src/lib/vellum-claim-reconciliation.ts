export const VELLUM_CLAIM_RECONCILIATION_INTERVAL_MS = 15_000;

type Timer = ReturnType<typeof globalThis.setTimeout>;
type Schedule = (callback: () => void | Promise<void>, delay: number) => Timer;

export function startVellumClaimReconciliation(
  signal: AbortSignal,
  reconcile: (signal: AbortSignal) => Promise<void>,
  schedule: Schedule = globalThis.setTimeout,
  cancel: (timer: Timer) => void = globalThis.clearTimeout,
) {
  let timer: Timer | undefined;
  const run = async () => {
    if (signal.aborted) return;
    try { await reconcile(signal); }
    catch { /* A later reconciliation can recover a transient request failure. */ }
    if (!signal.aborted) timer = schedule(run, VELLUM_CLAIM_RECONCILIATION_INTERVAL_MS);
  };
  timer = schedule(run, VELLUM_CLAIM_RECONCILIATION_INTERVAL_MS);
  return () => { if (timer !== undefined) cancel(timer); };
}

-- Separate opt-in queue: existing GitHub Actions dispatches remain unchanged.
CREATE TABLE IF NOT EXISTS "DedicatedWorkerJob" (
  "jobId" TEXT NOT NULL PRIMARY KEY REFERENCES "WorkerDispatch"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "DedicatedWorkerJob_claimedAt_createdAt_idx" ON "DedicatedWorkerJob"("claimedAt", "createdAt");

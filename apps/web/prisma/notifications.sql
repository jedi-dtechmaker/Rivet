CREATE TABLE IF NOT EXISTS "NotificationPreference" (
  "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE,
  "email" TEXT NOT NULL,
  "backupFailed" BOOLEAN NOT NULL DEFAULT FALSE,
  "recoverySucceeded" BOOLEAN NOT NULL DEFAULT FALSE,
  "staleBackup" BOOLEAN NOT NULL DEFAULT FALSE,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS "NotificationEvent" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "kind" TEXT NOT NULL,
  "repository" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentAt" TIMESTAMP(3),
  "claimedUntil" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "NotificationEvent_pending_idx" ON "NotificationEvent"("createdAt") WHERE "sentAt" IS NULL;

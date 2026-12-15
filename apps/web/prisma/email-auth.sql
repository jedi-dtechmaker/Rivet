ALTER TABLE "User" ALTER COLUMN "githubId" DROP NOT NULL;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "email" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User"("email");
CREATE TABLE IF NOT EXISTS "EmailOtpChallenge" (
  "email" TEXT PRIMARY KEY,
  "challengeId" TEXT NOT NULL UNIQUE,
  "codeHash" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "userId" TEXT,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "consumedAt" TIMESTAMPTZ(3),
  "sentAt" TIMESTAMPTZ(3) NOT NULL,
  "windowStart" TIMESTAMPTZ(3) NOT NULL,
  "sends" INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS "EmailOtpRequestLimit" (
  "key" TEXT PRIMARY KEY,
  "windowStart" TIMESTAMPTZ(3) NOT NULL,
  "requests" INTEGER NOT NULL
);

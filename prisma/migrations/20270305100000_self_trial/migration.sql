-- A company that registers itself for a trial, without a manager (src/lib/trial).
--
-- The trial's own dates are not columns of "organizations": they live in its settings
-- (settings.trial, src/lib/trial/trial.ts). The Prisma schema's description of itself is at V8's
-- longest string, and three new scalars on Organization stopped `prisma generate` (2026-12-22).
-- This table is the people who register — one row per phone number.

CREATE TABLE "trial_signups" (
    "id" TEXT NOT NULL,
    "phoneKey" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "personName" TEXT NOT NULL,
    "wants" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "locale" TEXT NOT NULL DEFAULT 'az',
    "formChallengeSalt" TEXT,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "codeSentAt" TIMESTAMP(3),
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "codeSendCount" INTEGER NOT NULL DEFAULT 0,
    "codeWindowStartedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "finishingAt" TIMESTAMP(3),
    "madeOrganizationId" TEXT,
    "finishedAt" TIMESTAMP(3),
    "ownerLeadId" TEXT,
    "day3ToldAt" TIMESTAMP(3),
    "endToldFor" TIMESTAMP(3),
    "markedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trial_signups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "trial_signups_phone_key" ON "trial_signups"("phoneKey");
CREATE UNIQUE INDEX "trial_signups_form_challenge_salt_key" ON "trial_signups"("formChallengeSalt");
CREATE INDEX "trial_signups_finished_idx" ON "trial_signups"("finishedAt");
CREATE INDEX "trial_signups_made_idx" ON "trial_signups"("madeOrganizationId");

-- The number is never stored as its key, and a company is named only once it is made.
ALTER TABLE "trial_signups"
  ADD CONSTRAINT "trial_signups_phone_key_check" CHECK ("phoneKey" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "trial_signups_made_check" CHECK (("madeOrganizationId" IS NULL) = ("finishedAt" IS NULL));

-- Belongs to no company: seen only under the bypass, like demo_requests.
ALTER TABLE "trial_signups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trial_signups" FORCE ROW LEVEL SECURITY;
CREATE POLICY "trial_signups_system_bypass" ON "trial_signups"
  USING (current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on');

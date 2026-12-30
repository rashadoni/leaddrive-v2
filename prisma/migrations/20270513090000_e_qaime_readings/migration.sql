-- «Qaimələr özü yenilənir» (owner 2026-12-31, docs/mockups/e-qaime-auto — «Давай, строй»): when the tax portal was read, by whom
-- and what came of it (src/lib/finance/e-qaime-auto). A new, empty table: nothing to backfill.

SET lock_timeout = '3s';

CREATE TABLE "e_qaime_readings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ownVoen" TEXT NOT NULL,
    "userId" TEXT,
    "byItself" BOOLEAN NOT NULL DEFAULT false,
    "first" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "outcome" TEXT NOT NULL DEFAULT 'running',
    "fresh" INTEGER NOT NULL DEFAULT 0,
    "toldAt" TIMESTAMP(3),
    CONSTRAINT "e_qaime_readings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "e_qaime_readings_outcome_check" CHECK ("outcome" IN ('running', 'done', 'failed', 'signed_out')),
    CONSTRAINT "e_qaime_readings_ended_check" CHECK (("outcome" = 'running') = ("endedAt" IS NULL)),
    CONSTRAINT "e_qaime_readings_fresh_check" CHECK ("fresh" >= 0)
);
CREATE INDEX "e_qaime_readings_organizationId_startedAt_idx" ON "e_qaime_readings"("organizationId", "startedAt");

ALTER TABLE "e_qaime_readings" ADD CONSTRAINT "e_qaime_readings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "e_qaime_readings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "e_qaime_readings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "e_qaime_readings"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

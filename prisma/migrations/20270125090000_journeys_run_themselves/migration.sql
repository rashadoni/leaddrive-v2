-- «Цепочки» run by themselves (marketing & loyalty audit, step 5; owner «оба», 2026-12-06).
-- Until today a journey's trigger («Новый лид», «Новый контакт», «Смена стадии сделки») was a
-- label: nothing enrolled anybody but the «Записать лида» button. src/lib/journeys/auto-enroll.ts.
--
-- journeys.activatedAt: when the journey was last switched on. Only what happens after it
-- enrolls; a journey that was «active» before this migration stays NULL and starts nobody until
-- it is switched on again — nobody tested those triggers, so they do not start writing to
-- customers on the day of the release.
-- journeys.autoEnrollCursorAt/Id: how far the trigger has read (time, then id for ties).
ALTER TABLE "journeys" ADD COLUMN "activatedAt" TIMESTAMP(3);
ALTER TABLE "journeys" ADD COLUMN "autoEnrollCursorAt" TIMESTAMP(3);
ALTER TABLE "journeys" ADD COLUMN "autoEnrollCursorId" TEXT;

-- A step that did not reach the customer is counted as such, not as «passed».
ALTER TABLE "journey_steps" ADD COLUMN "statsSkipped" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "journey_steps" ADD COLUMN "statsFailed" INTEGER NOT NULL DEFAULT 0;

-- journey_enrollments.triggerKey: the event that enrolled this row (lead:<id>, contact:<id>,
-- deal:<id>:<stage change time>). One enrollment per event and journey, whatever re-reads it.
-- journey_enrollments.lastError: what the last step that did not reach the customer said.
ALTER TABLE "journey_enrollments" ADD COLUMN "triggerKey" TEXT;
ALTER TABLE "journey_enrollments" ADD COLUMN "lastError" TEXT;
CREATE UNIQUE INDEX "journey_enrollments_trigger_unique"
  ON "journey_enrollments"("journeyId", "triggerKey")
  WHERE "triggerKey" IS NOT NULL;

-- The trigger scan reads leads/contacts/deals created or moved after the cursor.
CREATE INDEX IF NOT EXISTS "leads_organizationId_createdAt_idx" ON "leads"("organizationId", "createdAt");
CREATE INDEX IF NOT EXISTS "contacts_organizationId_createdAt_idx" ON "contacts"("organizationId", "createdAt");
CREATE INDEX IF NOT EXISTS "deals_organizationId_stageChangedAt_idx" ON "deals"("organizationId", "stageChangedAt");

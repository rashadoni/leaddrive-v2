-- Time on tasks gets a week view and a report (owner, 2026-12-13: «Давай» on the
-- mockup in docs/module-plans/task-timesheets.md). Both read entries by day, and an
-- entry can now be corrected: who did it last and when stays on the row.
ALTER TABLE "task_time_entries" ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP(3);
ALTER TABLE "task_time_entries" ADD COLUMN IF NOT EXISTS "editedBy" TEXT;
CREATE INDEX IF NOT EXISTS "task_time_entries_organizationId_startedAt_idx" ON "task_time_entries"("organizationId", "startedAt");

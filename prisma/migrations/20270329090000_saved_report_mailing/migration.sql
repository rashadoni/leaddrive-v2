-- The mailing of saved reports (lib/reports/mailing): when it was turned on, and why the last letter did not go.
-- Additive. Schedules saved before stay with "scheduleStartedAt" null and send nothing until their report is saved anew.
ALTER TABLE "saved_reports" ADD COLUMN "scheduleStartedAt" TIMESTAMP(3);
ALTER TABLE "saved_reports" ADD COLUMN "scheduleProblem" TEXT;

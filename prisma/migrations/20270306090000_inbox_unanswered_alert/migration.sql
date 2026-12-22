-- «Клиент без ответа N минут» (src/lib/inbox/unanswered-alert, owner 2026-12-22).
--
-- A conversation remembers which waiting customer message its people were already told about, on
-- which rung and when — so one waiting episode is announced once per rung, whatever the schedule
-- does. Three nullable columns with no default: nothing is rewritten, nothing is backfilled, and a
-- conversation nobody was ever told about simply has none of them.
ALTER TABLE "social_conversations"
  ADD COLUMN "unansweredAlertMessageId" TEXT,
  ADD COLUMN "unansweredAlertLevel" INTEGER,
  ADD COLUMN "unansweredAlertAt" TIMESTAMP(3);

ALTER TABLE "social_conversations"
  ADD CONSTRAINT "social_conversations_unanswered_alert_check"
  CHECK (
    ("unansweredAlertMessageId" IS NULL AND "unansweredAlertLevel" IS NULL AND "unansweredAlertAt" IS NULL)
    OR ("unansweredAlertMessageId" IS NOT NULL AND "unansweredAlertLevel" IN (1, 2) AND "unansweredAlertAt" IS NOT NULL)
  );

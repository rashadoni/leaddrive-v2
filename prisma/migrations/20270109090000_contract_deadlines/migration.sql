-- «Сроки и обязательства» of a contract (owner 2026-12-02, mock «Договор после подписи», «Давай»).
-- A deadline was one dated row; a real contract also has deadlines that repeat every month (the act and
-- the e-qaimə by the 5th), deadlines counted from an event (the 30 % invoice once the integration is
-- done, an answer to a claim within 10 working days), and obligations of the other side, which our
-- person only watches.
--
-- Additive for the previous build: the new columns are nullable or defaulted. Its one change of an
-- existing column — "dueAt" may be empty while the deadline waits for its event — only reaches rows
-- the new build writes; the previous build's reminder job skips them (it compares "dueAt").

ALTER TABLE "contract_milestones"
  ALTER COLUMN "dueAt" DROP NOT NULL,
  ADD COLUMN "party" TEXT NOT NULL DEFAULT 'ours',
  ADD COLUMN "repeat" TEXT,
  ADD COLUMN "eventText" TEXT,
  ADD COLUMN "eventAt" TIMESTAMP(3),
  ADD COLUMN "afterEventDays" INTEGER,
  ADD COLUMN "afterEventWorkingDays" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "remindDaysBefore" INTEGER,
  ADD COLUMN "clauseRef" TEXT;

-- Whose obligation: ours, or the other side's that our person watches.
ALTER TABLE "contract_milestones"
  ADD CONSTRAINT "contract_milestones_party_check"
  CHECK ("party" IN ('ours', 'counterparty'));

-- Only a monthly repetition exists.
ALTER TABLE "contract_milestones"
  ADD CONSTRAINT "contract_milestones_repeat_check"
  CHECK ("repeat" IS NULL OR "repeat" = 'monthly');

-- A deadline has a day, unless it still waits for its event.
ALTER TABLE "contract_milestones"
  ADD CONSTRAINT "contract_milestones_due_check"
  CHECK ("dueAt" IS NOT NULL OR ("eventText" IS NOT NULL AND "eventAt" IS NULL));

-- A repeating deadline repeats from a day.
ALTER TABLE "contract_milestones"
  ADD CONSTRAINT "contract_milestones_repeat_due_check"
  CHECK ("repeat" IS NULL OR "dueAt" IS NOT NULL);

ALTER TABLE "contract_milestones"
  ADD CONSTRAINT "contract_milestones_remind_check"
  CHECK ("remindDaysBefore" IS NULL OR ("remindDaysBefore" BETWEEN 0 AND 90));

ALTER TABLE "contract_milestones"
  ADD CONSTRAINT "contract_milestones_after_event_check"
  CHECK ("afterEventDays" IS NULL OR ("afterEventDays" BETWEEN 0 AND 365));

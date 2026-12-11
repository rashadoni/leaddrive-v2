-- The manager answers the customer's question on the quote's own page (owner 2026-12-11: «первый вариант» —
-- the answer stands under the question on /q/<token>, and the customer gets a letter about it).
-- An answer is a row of its own, kind 'answer', pointing at its question; one answer to a question.
ALTER TABLE "quote_events" DROP CONSTRAINT IF EXISTS "quote_events_kind_check";
ALTER TABLE "quote_events" ADD CONSTRAINT "quote_events_kind_check"
  CHECK ("kind" IN ('sent', 'opened', 'question', 'answer', 'accepted', 'rejected', 'reminder'));

ALTER TABLE "quote_events" ADD COLUMN "answerToId" TEXT;
ALTER TABLE "quote_events" ADD CONSTRAINT "quote_events_answerToId_fkey"
  FOREIGN KEY ("answerToId") REFERENCES "quote_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "quote_events_answerToId_key" ON "quote_events"("answerToId");

-- An answer says what, who and to which question; nothing else points at a question.
ALTER TABLE "quote_events" ADD CONSTRAINT "quote_events_answer_check"
  CHECK (("kind" = 'answer') = ("answerToId" IS NOT NULL AND "body" IS NOT NULL AND "userId" IS NOT NULL));

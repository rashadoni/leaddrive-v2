-- The quality checklist of «Söhbət analitikası» (src/lib/call-quality/checklist.ts), owner 2026-12-20: «Шаг 2
-- плана» on docs/module-plans/conversation-analytics.md. One tenant table — a question of the company's
-- checklist as answered for one call — and five columns on the call's analysis: what was measured of the
-- operator's interruptions, who went through the checklist, who kept the call as an example. Additive.

ALTER TABLE "call_quality"
  ADD COLUMN "operatorInterruptions" INTEGER,
  ADD COLUMN "checklistReviewedById" TEXT,
  ADD COLUMN "checklistReviewedAt" TIMESTAMP(3),
  ADD COLUMN "exampleById" TEXT,
  ADD COLUMN "exampleAt" TIMESTAMP(3);

CREATE TABLE "call_quality_answers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "callLogId" TEXT NOT NULL,
    "qualityId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "readyKey" TEXT,
    "from" TEXT NOT NULL,
    "aiAnswer" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "quote" TEXT,
    "turnIndex" INTEGER,
    "measure" INTEGER,
    "changedById" TEXT,
    "changedAt" TIMESTAMP(3),
    "disputeStatus" TEXT,
    "disputedAnswer" TEXT,
    "disputeNote" TEXT,
    "disputedById" TEXT,
    "disputedAt" TIMESTAMP(3),
    "disputeReply" TEXT,
    "disputeDecidedById" TEXT,
    "disputeDecidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_quality_answers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "call_quality_answers_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "call_quality_answers_callLogId_fkey"
    FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "call_quality_answers_qualityId_fkey"
    FOREIGN KEY ("qualityId") REFERENCES "call_quality"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "call_quality_answers_callLogId_questionId_key" ON "call_quality_answers"("callLogId", "questionId");
CREATE INDEX "call_quality_answers_organizationId_questionId_answer_idx" ON "call_quality_answers"("organizationId", "questionId", "answer");
CREATE INDEX "call_quality_answers_organizationId_disputeStatus_idx" ON "call_quality_answers"("organizationId", "disputeStatus");
CREATE INDEX "call_quality_answers_qualityId_idx" ON "call_quality_answers"("qualityId");

-- What the checklist's columns may hold. An answer nobody could give, a «yes» of the AI with no words under it,
-- a change with no name on it or a decided dispute with no decider would be read by the page as a fact.
ALTER TABLE "call_quality_answers" ADD CONSTRAINT "call_quality_answers_values_check"
  CHECK ("from" IN ('said', 'measured')
     AND "aiAnswer" IN ('yes', 'no', 'na', 'unknown')
     AND "answer" IN ('yes', 'no', 'na', 'unknown')
     AND "position" >= 0);
ALTER TABLE "call_quality_answers" ADD CONSTRAINT "call_quality_answers_yes_quoted_check"
  CHECK ("aiAnswer" <> 'yes' OR "from" = 'measured' OR "quote" IS NOT NULL);
ALTER TABLE "call_quality_answers" ADD CONSTRAINT "call_quality_answers_change_check"
  CHECK (("changedAt" IS NULL AND "changedById" IS NULL AND "answer" = "aiAnswer")
      OR ("changedAt" IS NOT NULL AND "changedById" IS NOT NULL AND "answer" IN ('yes', 'no', 'na')));
ALTER TABLE "call_quality_answers" ADD CONSTRAINT "call_quality_answers_dispute_check"
  CHECK (("disputeStatus" IS NULL AND "disputedAnswer" IS NULL AND "disputeNote" IS NULL AND "disputedById" IS NULL
          AND "disputedAt" IS NULL AND "disputeReply" IS NULL AND "disputeDecidedById" IS NULL AND "disputeDecidedAt" IS NULL)
      OR ("disputeStatus" = 'open' AND "disputedAnswer" IS NOT NULL AND "disputeNote" IS NOT NULL AND "disputedById" IS NOT NULL
          AND "disputedAt" IS NOT NULL AND "disputeDecidedById" IS NULL AND "disputeDecidedAt" IS NULL)
      OR ("disputeStatus" IN ('accepted', 'declined') AND "disputedAnswer" IS NOT NULL AND "disputeNote" IS NOT NULL
          AND "disputedById" IS NOT NULL AND "disputedAt" IS NOT NULL AND "disputeDecidedById" IS NOT NULL
          AND "disputeDecidedAt" IS NOT NULL));
-- The status of a disagreement says the same as the answer: «accepted» — the answer the operator disagreed with
-- no longer stands; «open» and «declined» — it does. An «accepted» under the very answer that was disputed
-- would tell the operator they were heard and show them the opposite.
ALTER TABLE "call_quality_answers" ADD CONSTRAINT "call_quality_answers_dispute_stands_check"
  CHECK ("disputeStatus" IS NULL
      OR ("disputedAnswer" IN ('yes', 'no', 'na', 'unknown')
          AND ("disputeStatus" = 'accepted') = ("answer" <> "disputedAnswer")));
ALTER TABLE "call_quality" ADD CONSTRAINT "call_quality_checklist_review_check"
  CHECK (("checklistReviewedAt" IS NULL) = ("checklistReviewedById" IS NULL));
ALTER TABLE "call_quality" ADD CONSTRAINT "call_quality_example_check"
  CHECK (("exampleAt" IS NULL) = ("exampleById" IS NULL));
ALTER TABLE "call_quality" ADD CONSTRAINT "call_quality_interruptions_check"
  CHECK ("operatorInterruptions" IS NULL OR "operatorInterruptions" >= 0);

ALTER TABLE "call_quality_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "call_quality_answers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "call_quality_answers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

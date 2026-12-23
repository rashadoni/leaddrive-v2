-- «Susan müştərilər» — reminders to a customer who went silent after our answer (owner 2026-12-22, plan
-- docs/module-plans/ai-agent-sales-gaps.md, step 3; src/lib/inbox/follow-ups.ts, follow-ups-run.ts).
--
--   inbox_follow_up_runs — one row per reminder of one silence: the conversation, OUR ANSWER the silence began
--     with (`anchorMessageId`) and the step. The row is written BEFORE anything is sent, and it is unique: two
--     passes at once, a retry or a re-run give the customer one message. What did not go stays here with its
--     reason and is not tried again.
--
-- The organization's rule itself is a key of organizations.settings (`inboxFollowUps`), not a table.
-- Additive: a new table the previous build neither reads nor writes.
CREATE TABLE "inbox_follow_up_runs" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "anchorMessageId" TEXT NOT NULL,
  "step" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "reason" TEXT,
  "channel" TEXT NOT NULL,
  "language" TEXT,
  "messageId" TEXT,
  "taskId" TEXT,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "settledAt" TIMESTAMP(3),
  CONSTRAINT "inbox_follow_up_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inbox_follow_up_runs_step_check" CHECK ("step" BETWEEN 1 AND 8),
  CONSTRAINT "inbox_follow_up_runs_kind_check" CHECK ("kind" IN ('text', 'template', 'task')),
  CONSTRAINT "inbox_follow_up_runs_status_check" CHECK ("status" IN ('claimed', 'sent', 'failed', 'unknown', 'skipped')),
  -- A reminder that is not with the customer says why; one that is, says nothing.
  CONSTRAINT "inbox_follow_up_runs_reason_check"
    CHECK (("status" IN ('claimed', 'sent')) = ("reason" IS NULL)),
  CONSTRAINT "inbox_follow_up_runs_settled_check"
    CHECK (("status" = 'claimed') = ("settledAt" IS NULL)),
  -- «Sent» names what was sent: the message in the thread, or the task given to the employee.
  CONSTRAINT "inbox_follow_up_runs_sent_check"
    CHECK ("status" <> 'sent' OR ("kind" = 'task' AND "taskId" IS NOT NULL) OR ("kind" <> 'task' AND "messageId" IS NOT NULL)),
  CONSTRAINT "inbox_follow_up_runs_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "inbox_follow_up_runs_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "social_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "inbox_follow_up_runs_silence_step_key"
  ON "inbox_follow_up_runs"("conversationId", "anchorMessageId", "step");
CREATE INDEX "inbox_follow_up_runs_organizationId_createdAt_idx"
  ON "inbox_follow_up_runs"("organizationId", "createdAt");

ALTER TABLE "inbox_follow_up_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inbox_follow_up_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inbox_follow_up_runs"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

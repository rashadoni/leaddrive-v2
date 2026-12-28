-- «Üzləşmə» (owner 2026-12-28, docs/mockups/customer-reconciliation — «Давай, строй»): the act of reconciliation a company
-- sends a customer — what was invoiced and paid in a period and what is left — and what the customer answers on its page.
-- The lines are kept as they were sent: a payment written down later does not change what the customer has read.
--
-- Additive: a table the previous build neither reads nor writes.
CREATE TABLE "customer_reconciliations" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  -- The customer as the list of invoices knows them: «c:<company>», «p:<contact>» or «n:<name>» (src/lib/invoices/board-store.ts).
  "customerKey" TEXT NOT NULL,
  "customerName" TEXT NOT NULL,
  "companyId" TEXT,
  "contactId" TEXT,
  "currency" TEXT NOT NULL,
  -- «2026» or «2026-4»: a year or a quarter; the days are what it covered when it was sent.
  "period" TEXT NOT NULL,
  "fromDay" DATE NOT NULL,
  "toDay" DATE NOT NULL,
  -- What the customer owed at the beginning and owes at the end; below zero — the company owes the customer.
  "opening" DECIMAL(18,2) NOT NULL,
  "closing" DECIMAL(18,2) NOT NULL,
  "lines" JSONB NOT NULL,
  "language" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  -- made — its letter is leaving; failed — the mail did not take it; sent; agreed; differs; replaced — a newer act of the same period took its place.
  "state" TEXT NOT NULL DEFAULT 'made',
  -- The address the letter went to; NULL — the link was copied.
  "email" TEXT,
  "sentAt" TIMESTAMP(3),
  "sentBy" TEXT,
  "openedAt" TIMESTAMP(3),
  "remindedAt" TIMESTAMP(3),
  "answeredAt" TIMESTAMP(3),
  "answeredBy" TEXT,
  -- What does not match: payment — ours is not there; invoice — not our invoice; balance — our balance is another.
  "answerKind" TEXT,
  "answerAmount" DECIMAL(18,2),
  "answerInvoice" TEXT,
  -- What the customer owes by their own books.
  "theirs" DECIMAL(18,2),
  -- The payment order they attached, sealed on the disk (src/lib/invoices/answer-files.ts).
  "fileName" TEXT,
  "fileKey" TEXT,
  "fileType" TEXT,
  "reply" TEXT,
  "repliedBy" TEXT,
  "repliedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_reconciliations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_reconciliations_state_check" CHECK ("state" IN ('made', 'failed', 'sent', 'agreed', 'differs', 'replaced')),
  CONSTRAINT "customer_reconciliations_period_check" CHECK ("period" ~ '^\d{4}(-[1-4])?$' AND "fromDay" <= "toDay"),
  CONSTRAINT "customer_reconciliations_lines_check" CHECK (jsonb_typeof("lines") = 'array'),
  -- A CHECK passes what is NULL, so every part that must be there is asked for by name.
  CONSTRAINT "customer_reconciliations_sent_check" CHECK ("state" IN ('made', 'failed', 'replaced') OR "sentAt" IS NOT NULL),
  CONSTRAINT "customer_reconciliations_answer_check" CHECK (
    ("state" IN ('made', 'failed', 'sent') AND "answeredAt" IS NULL AND "answeredBy" IS NULL AND "answerKind" IS NULL AND "theirs" IS NULL)
    OR ("state" = 'agreed' AND "answeredAt" IS NOT NULL AND "answeredBy" IS NOT NULL AND "answerKind" IS NULL AND "theirs" IS NULL)
    OR ("state" = 'differs' AND "answeredAt" IS NOT NULL AND "answeredBy" IS NOT NULL AND "theirs" IS NOT NULL
        AND COALESCE("answerKind" IN ('payment', 'invoice', 'balance'), false))
    OR "state" = 'replaced'
  ),
  CONSTRAINT "customer_reconciliations_file_check" CHECK (
    ("fileKey" IS NULL AND "fileName" IS NULL AND "fileType" IS NULL)
    OR ("fileKey" IS NOT NULL AND "fileName" IS NOT NULL AND "fileType" IS NOT NULL)
  ),
  CONSTRAINT "customer_reconciliations_reply_check" CHECK (("reply" IS NULL AND "repliedAt" IS NULL) OR ("reply" IS NOT NULL AND "repliedAt" IS NOT NULL)),
  CONSTRAINT "customer_reconciliations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "customer_reconciliations_token_key" ON "customer_reconciliations"("token");
CREATE INDEX "customer_reconciliations_organizationId_period_idx" ON "customer_reconciliations"("organizationId", "period");
-- One act of a period stands at a time: pressed twice, the customer gets one.
CREATE UNIQUE INDEX "customer_reconciliations_one_live_key" ON "customer_reconciliations"("organizationId", "period", "currency", "customerKey") WHERE "state" <> 'replaced';

ALTER TABLE "customer_reconciliations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_reconciliations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "customer_reconciliations"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

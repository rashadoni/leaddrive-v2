-- The page a customer opens from an invoice's link (owner 2026-12-28, docs/mockups/invoice-page — «Давай, строй»): the
-- customer says there «we have paid», «we will pay on this day» or asks a question. What they say is not a payment: it is
-- kept beside the invoice, holds the reminders the CRM would send by itself, and waits for a person.
--
-- Additive: a table the previous build neither reads nor writes.
CREATE TABLE "invoice_answers" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  -- open — it stands; answered — the company wrote back; withdrawn — the customer took it back; replaced — they said another thing.
  "state" TEXT NOT NULL DEFAULT 'open',
  -- The day they paid on, or the day they promised.
  "day" DATE,
  "text" TEXT,
  -- The payment order the customer attached, sealed on the disk (src/lib/invoices/answer-files.ts).
  "fileName" TEXT,
  "fileKey" TEXT,
  "fileType" TEXT,
  "reply" TEXT,
  "repliedBy" TEXT,
  "repliedAt" TIMESTAMP(3),
  -- When the company was told that the promised day has passed without the money.
  "toldAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invoice_answers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invoice_answers_kind_check" CHECK ("kind" IN ('paid', 'later', 'question')),
  CONSTRAINT "invoice_answers_state_check" CHECK ("state" IN ('open', 'answered', 'withdrawn', 'replaced')),
  -- A CHECK passes what is NULL, so every part that must be there is asked for by name.
  CONSTRAINT "invoice_answers_shape_check" CHECK (
    ("kind" = 'question' AND "day" IS NULL AND "text" IS NOT NULL AND length("text") BETWEEN 1 AND 2000)
    OR ("kind" IN ('paid', 'later') AND "day" IS NOT NULL AND "text" IS NULL)
  ),
  CONSTRAINT "invoice_answers_file_check" CHECK (
    ("fileKey" IS NULL AND "fileName" IS NULL AND "fileType" IS NULL)
    OR ("kind" = 'paid' AND "fileKey" IS NOT NULL AND "fileName" IS NOT NULL AND "fileType" IS NOT NULL)
  ),
  CONSTRAINT "invoice_answers_reply_check" CHECK (
    ("state" = 'answered' AND "reply" IS NOT NULL AND "repliedAt" IS NOT NULL)
    OR ("state" <> 'answered' AND "reply" IS NULL AND "repliedAt" IS NULL AND "repliedBy" IS NULL)
  ),
  CONSTRAINT "invoice_answers_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "invoice_answers_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "invoice_answers_organizationId_invoiceId_createdAt_idx" ON "invoice_answers"("organizationId", "invoiceId", "createdAt");
-- «Paid» and «later» say one thing of the same money: one of them stands at a time.
CREATE UNIQUE INDEX "invoice_answers_one_word_key" ON "invoice_answers"("invoiceId") WHERE "state" = 'open' AND "kind" IN ('paid', 'later');
-- The job that looks for promised days that have passed.
CREATE INDEX "invoice_answers_promised_idx" ON "invoice_answers"("day") WHERE "state" = 'open' AND "kind" = 'later' AND "toldAt" IS NULL;

ALTER TABLE "invoice_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_answers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoice_answers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

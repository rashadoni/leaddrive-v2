-- A quote goes to the customer as a link (owner 2026-12-06, mock «КП клиенту по ссылке» — «Давай»;
-- src/lib/cpq/client-link.ts). The customer opens `/q/<trackingToken>` without a login, reads the offer
-- and answers with one button; the quote card shows what happened and when.
--
--  * quotes.viewCount / lastViewedAt — how many times the customer's page was opened, and when last.
--  * quotes.silenceRemindedAt — the sender was told once that the customer has been silent for three days.
--  * quote_events — sent (how, to whom, by whom), opened, a question, accepted (who confirmed), rejected,
--    reminder. The refusal's reason stays in quotes.rejectedReason, encrypted.
--
-- Additive: new nullable columns, one with a default, and a new table the previous build neither reads
-- nor writes.
ALTER TABLE "quotes"
  ADD COLUMN "viewCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastViewedAt" TIMESTAMP(3),
  ADD COLUMN "silenceRemindedAt" TIMESTAMP(3);

CREATE TABLE "quote_events" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "quoteId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "channel" TEXT,
  "recipient" TEXT,
  "userId" TEXT,
  "personName" TEXT,
  "personTitle" TEXT,
  "body" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "quote_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "quote_events_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "quote_events_quoteId_fkey"
    FOREIGN KEY ("quoteId") REFERENCES "quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "quote_events_org_quote_idx" ON "quote_events"("organizationId", "quoteId", "createdAt");

ALTER TABLE "quote_events" ADD CONSTRAINT "quote_events_kind_check"
  CHECK ("kind" IN ('sent', 'opened', 'question', 'accepted', 'rejected', 'reminder'));
ALTER TABLE "quote_events" ADD CONSTRAINT "quote_events_channel_check"
  CHECK ("channel" IS NULL OR ("kind" = 'sent' AND "channel" IN ('email', 'whatsapp', 'link')));

ALTER TABLE "quote_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quote_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "quote_events"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

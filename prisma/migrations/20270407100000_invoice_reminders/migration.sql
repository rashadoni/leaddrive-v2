-- «Счета» (owner 2026-12-27, docs/mockups/invoices — «Давай, строй»): what a customer was reminded of an unpaid invoice.
-- One row a reminder: pressed by a person, or sent by the invoice's own plan on its day. A day of the plan is claimed
-- before the letter leaves, so two runs, or a run after a failure, never write to the customer twice.
--
-- Additive: a new table and a nullable column the previous build neither reads nor writes.
ALTER TABLE "invoices" ADD COLUMN "reminderPlan" JSONB;

CREATE TABLE "invoice_reminders" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'sending',
  "planDay" INTEGER,
  "dueOn" DATE,
  "recipient" TEXT,
  "error" TEXT,
  "sentBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invoice_reminders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invoice_reminders_channel_check" CHECK ("channel" IN ('email', 'whatsapp')),
  CONSTRAINT "invoice_reminders_status_check" CHECK ("status" IN ('sending', 'sent', 'failed', 'opened')),
  -- A reminder is either a person's press or a day of the plan, and that day belongs to one due date.
  CONSTRAINT "invoice_reminders_plan_check" CHECK (("planDay" IS NULL AND "dueOn" IS NULL AND "sentBy" IS NOT NULL) OR ("planDay" IS NOT NULL AND "dueOn" IS NOT NULL AND "sentBy" IS NULL)),
  CONSTRAINT "invoice_reminders_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "invoice_reminders_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "invoice_reminders_invoiceId_planDay_dueOn_key" ON "invoice_reminders"("invoiceId", "planDay", "dueOn");
CREATE INDEX "invoice_reminders_organizationId_invoiceId_createdAt_idx" ON "invoice_reminders"("organizationId", "invoiceId", "createdAt");

ALTER TABLE "invoice_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_reminders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoice_reminders"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

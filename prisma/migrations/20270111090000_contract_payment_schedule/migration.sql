-- A price protocol in sections and its payment schedule (owner 2026-12-02, mock «Договор после подписи»,
-- screen «Протокол и оплаты»): one-time and monthly lines; the one-time part paid by shares — after the
-- protocol is signed, after an event, after an acceptance act — each invoiced on its own; the monthly part
-- invoiced every month on the protocol's day (src/lib/clm/payment-schedule.ts, contract-billing.ts).
--
-- Additive: a protocol without sections or schedule stays as it was, and the previous build neither reads
-- nor writes these columns (their defaults are what it would mean).
ALTER TABLE "contract_document_lines" ADD COLUMN "section" TEXT;
ALTER TABLE "contract_document_lines"
  ADD CONSTRAINT "contract_document_lines_section_check" CHECK ("section" IS NULL OR "section" IN ('one_time', 'monthly'));

ALTER TABLE "contract_documents" ADD COLUMN "billingDay" INTEGER;
ALTER TABLE "contract_documents" ADD COLUMN "paymentDays" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "contract_documents" ADD COLUMN "billedMonth" TEXT;
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_billing_day_check" CHECK ("billingDay" IS NULL OR ("billingDay" BETWEEN 1 AND 28));
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_payment_days_check" CHECK ("paymentDays" BETWEEN 0 AND 90);
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_billed_month_check" CHECK ("billedMonth" IS NULL OR "billedMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

CREATE TABLE "contract_payment_stages" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "contractId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "percent" DECIMAL(5,2) NOT NULL,
  "trigger" TEXT NOT NULL,
  "eventText" TEXT,
  "eventAt" TIMESTAMP(3),
  "eventBy" TEXT,
  "invoiceId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "contract_payment_stages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "contract_payment_stages_percent_check" CHECK ("percent" > 0 AND "percent" <= 100),
  CONSTRAINT "contract_payment_stages_trigger_check" CHECK ("trigger" IN ('signed', 'event', 'act')),
  CONSTRAINT "contract_payment_stages_event_check" CHECK ("trigger" <> 'event' OR length(btrim(coalesce("eventText", ''))) > 0),
  CONSTRAINT "contract_payment_stages_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "contract_payment_stages_contractId_fkey"
    FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "contract_payment_stages_documentId_fkey"
    FOREIGN KEY ("documentId") REFERENCES "contract_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "contract_payment_stages_invoiceId_fkey"
    FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "contract_payment_stages_organizationId_documentId_idx" ON "contract_payment_stages"("organizationId", "documentId");
CREATE INDEX "contract_payment_stages_contractId_idx" ON "contract_payment_stages"("contractId");
CREATE INDEX "contract_payment_stages_invoiceId_idx" ON "contract_payment_stages"("invoiceId");

ALTER TABLE "contract_payment_stages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contract_payment_stages" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "contract_payment_stages"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

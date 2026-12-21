-- Finance → «ƏDV» (owner 2026-12-21, mockup docs/mockups/vat: «Давай»): the first month a company keeps here, VAT paid to
-- suppliers through the deposit account, what only a person can answer, and the months already declared
-- (src/lib/finance/vat). New, empty tables: nothing to backfill. The page is off for every organization until the
-- superadmin switches `vat_declaration` on.

SET lock_timeout = '3s';

CREATE TABLE "vat_profiles" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ownVoen" TEXT NOT NULL,
    "ownName" TEXT NOT NULL,
    "startMonth" TEXT NOT NULL,
    "openingDebt" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "vat_profiles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vat_profiles_start_check" CHECK ("startMonth" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "vat_profiles_debt_check" CHECK ("openingDebt" >= 0)
);

CREATE TABLE "vat_payments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ownVoen" TEXT NOT NULL,
    "invoiceId" TEXT,
    "bankLineId" TEXT,
    "paidOn" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vat_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vat_payments_amount_check" CHECK ("amount" > 0)
);

CREATE TABLE "vat_answers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ownVoen" TEXT NOT NULL,
    "refType" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "month" TEXT NOT NULL DEFAULT '',
    "answer" TEXT NOT NULL,
    "answeredBy" TEXT,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vat_answers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vat_answers_ref_check" CHECK ("refType" IN ('bank_line', 'invoice_payment', 'invoice', 'payment', 'month'))
);

CREATE TABLE "vat_months_sent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ownVoen" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "declared" JSONB NOT NULL,
    "registrationNo" TEXT,
    "corrections" INTEGER NOT NULL DEFAULT 0,
    "sentBy" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vat_months_sent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vat_months_sent_month_check" CHECK ("month" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
);

CREATE UNIQUE INDEX "vat_profiles_organizationId_ownVoen_key" ON "vat_profiles"("organizationId", "ownVoen");
CREATE UNIQUE INDEX "vat_payments_bankLineId_key" ON "vat_payments"("bankLineId");
CREATE INDEX "vat_payments_organizationId_ownVoen_paidOn_idx" ON "vat_payments"("organizationId", "ownVoen", "paidOn");
CREATE INDEX "vat_payments_invoiceId_idx" ON "vat_payments"("invoiceId");
CREATE UNIQUE INDEX "vat_answers_organizationId_ownVoen_refType_refId_month_key" ON "vat_answers"("organizationId", "ownVoen", "refType", "refId", "month");
CREATE UNIQUE INDEX "vat_months_sent_organizationId_ownVoen_month_key" ON "vat_months_sent"("organizationId", "ownVoen", "month");

ALTER TABLE "vat_payments" ADD CONSTRAINT "vat_payments_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "e_qaime_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vat_payments" ADD CONSTRAINT "vat_payments_bankLineId_fkey" FOREIGN KEY ("bankLineId") REFERENCES "bank_statement_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "vat_profiles" ADD CONSTRAINT "vat_profiles_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vat_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vat_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vat_profiles"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "vat_payments" ADD CONSTRAINT "vat_payments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vat_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vat_payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vat_payments"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "vat_answers" ADD CONSTRAINT "vat_answers_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vat_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vat_answers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vat_answers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "vat_months_sent" ADD CONSTRAINT "vat_months_sent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vat_months_sent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vat_months_sent" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vat_months_sent"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');


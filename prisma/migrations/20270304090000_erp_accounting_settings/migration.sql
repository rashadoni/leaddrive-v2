-- ERP card 010 (scripts/erp/README.md): two settings of an organization of the books that keep a
-- history by month — «Налоги и отчёты» (each page of the form has a history of its own) and
-- «Учётная политика». A document takes the record of the latest month not later than its day. The
-- first record is written by the application the first time an organization's settings are read.
SET LOCAL lock_timeout = '3s';

CREATE TABLE "erp_tax_settings" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "taxSystem" TEXT,
    "vatExempt" BOOLEAN,
    "advanceInvoices" TEXT,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "erp_tax_settings_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_tax_settings_month_check" CHECK (EXTRACT(DAY FROM "validFrom") = 1),
    -- A record carries the values of its own page and nothing of the other one.
    CONSTRAINT "erp_tax_settings_page_check" CHECK (
      ("page" = 'tax_system' AND "taxSystem" IS NOT NULL AND "taxSystem" IN ('general', 'simplified') AND "vatExempt" IS NULL AND "advanceInvoices" IS NULL)
      OR ("page" = 'vat' AND "taxSystem" IS NULL AND "vatExempt" IS NOT NULL AND "advanceInvoices" IS NOT NULL AND "advanceInvoices" = 'always')
    )
);

CREATE UNIQUE INDEX "erp_tax_settings_month_key" ON "erp_tax_settings"("organizationId", "legalEntityId", "page", "validFrom");

CREATE TABLE "erp_accounting_policies" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "stockValuation" TEXT NOT NULL DEFAULT 'average',
    "costAccount" TEXT NOT NULL,
    "vatWholesale" BOOLEAN NOT NULL DEFAULT false,
    "vatRetail" BOOLEAN NOT NULL DEFAULT false,
    -- Empty with «wholesale» on is a record like any other: a person enters the account.
    "vatAccount" TEXT,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "erp_accounting_policies_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_accounting_policies_month_check" CHECK (EXTRACT(DAY FROM "validFrom") = 1),
    CONSTRAINT "erp_accounting_policies_valuation_check" CHECK ("stockValuation" IN ('average', 'fifo'))
);

CREATE UNIQUE INDEX "erp_accounting_policies_month_key" ON "erp_accounting_policies"("organizationId", "legalEntityId", "validFrom");

ALTER TABLE "erp_tax_settings" ADD CONSTRAINT "erp_tax_settings_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_tax_settings" ADD CONSTRAINT "erp_tax_settings_organizationId_legalEntityId_fkey"
  FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
-- The key on the tenant itself takes the policies away before the accounts they name are checked.
ALTER TABLE "erp_accounting_policies" ADD CONSTRAINT "erp_accounting_policies_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_accounting_policies" ADD CONSTRAINT "erp_accounting_policies_organizationId_legalEntityId_fkey"
  FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
-- An account a record names is not deleted from the chart.
ALTER TABLE "erp_accounting_policies" ADD CONSTRAINT "erp_accounting_policies_costAccount_fkey"
  FOREIGN KEY ("organizationId", "costAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_accounting_policies" ADD CONSTRAINT "erp_accounting_policies_vatAccount_fkey"
  FOREIGN KEY ("organizationId", "vatAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE TRIGGER erp_tax_settings_delete_guard BEFORE DELETE ON "erp_tax_settings"
  FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();
CREATE TRIGGER erp_accounting_policies_delete_guard BEFORE DELETE ON "erp_accounting_policies"
  FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();

ALTER TABLE "erp_tax_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_tax_settings" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_accounting_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_accounting_policies" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "erp_tax_settings"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_accounting_policies"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

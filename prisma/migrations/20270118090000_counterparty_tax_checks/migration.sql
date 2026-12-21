-- The counterparty check (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»;
-- src/lib/companies/az-taxpayer-check.ts): the last check of a VÖEN in the State Tax Service's public registry by
-- this organization — the facts as read, how many questions they raise, who asked and when. One row per VÖEN:
-- a new check replaces it. The counterparty card and list show its date.
--
-- Additive: a new table the previous build neither reads nor writes.
CREATE TABLE "counterparty_tax_checks" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "voen" TEXT NOT NULL,
  "facts" JSONB NOT NULL,
  "questions" INTEGER NOT NULL,
  "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checkedBy" TEXT,
  CONSTRAINT "counterparty_tax_checks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "counterparty_tax_checks_voen_check" CHECK ("voen" ~ '^[0-9]{10}$'),
  CONSTRAINT "counterparty_tax_checks_questions_check" CHECK ("questions" >= 0 AND "questions" <= 6),
  CONSTRAINT "counterparty_tax_checks_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "counterparty_tax_checks_organizationId_voen_key" ON "counterparty_tax_checks"("organizationId", "voen");

ALTER TABLE "counterparty_tax_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "counterparty_tax_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "counterparty_tax_checks"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

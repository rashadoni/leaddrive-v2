-- ERP card 047d (rules D-11.1–D-11.9): wages in the books. Which entry a month of pay approved in «Кадры» stands by; sums by unit, no names and no salaries.
CREATE TABLE "erp_wage_months" (
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "people" INTEGER NOT NULL,
    "expense" DECIMAL(18,2) NOT NULL,
    "toPeople" DECIMAL(18,2) NOT NULL,
    "toState" DECIMAL(18,2) NOT NULL,
    "toOthers" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "units" JSONB NOT NULL,
    "sentById" TEXT NOT NULL DEFAULT '',
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenBackAt" TIMESTAMP(3),

    CONSTRAINT "erp_wage_months_pkey" PRIMARY KEY ("organizationId", "month"),
    CONSTRAINT "erp_wage_months_month_check" CHECK ("month" = date_trunc('month', "month")::date),
    CONSTRAINT "erp_wage_months_sums_check" CHECK ("people" > 0 AND "expense" > 0 AND "toPeople" >= 0 AND "toState" >= 0 AND "toOthers" >= 0),
    CONSTRAINT "erp_wage_months_units_check" CHECK (jsonb_typeof("units") = 'array'),
    CONSTRAINT "erp_wage_months_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_wage_months_document_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "erp_wage_months_organizationId_documentId_key" ON "erp_wage_months" ("organizationId", "documentId");
ALTER TABLE "erp_wage_months" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_wage_months" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_wage_months" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

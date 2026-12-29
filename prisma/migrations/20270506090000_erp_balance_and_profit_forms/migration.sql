-- ERP card 047o (rules D-16.4, D-16.6): what the official balance sheet and profit report need and the books do not have — the lines of a year from the report of the
-- program before, and the head of the form.
ALTER TABLE "erp_legal_entities" ADD COLUMN "activity" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_legal_entities" ADD COLUMN "ownership" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_legal_entities" ADD COLUMN "email" TEXT NOT NULL DEFAULT '';

CREATE TABLE "erp_form_figures" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "form" TEXT NOT NULL,
    "line" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "setById" TEXT NOT NULL DEFAULT '',
    "setByName" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_form_figures_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "year", "form", "line"),
    CONSTRAINT "erp_form_figures_check" CHECK ("year" BETWEEN 1990 AND 2200 AND "form" IN ('balance', 'profit', 'nature') AND "line" ~ '^[a-z0-9]{1,20}$'),
    CONSTRAINT "erp_form_figures_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_form_figures_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_form_figures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_form_figures" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_form_figures" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

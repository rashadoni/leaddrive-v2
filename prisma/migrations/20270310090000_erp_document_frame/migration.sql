-- ERP card 014 (scripts/erp/README.md): what every document of the books shares — its head (organization, kind,
-- number, date with the time, state, price mode, author), its lines with «% НДС», «НДС», «Всего», the counter of
-- numbers, and the general setting «Способ расчёта НДС» of the tenant. Four new tables; no existing table changes.
--
-- No Prisma relation to "organizations": the foreign key lives here, so the generated client does not grow.
SET LOCAL lock_timeout = '3s';

-- «Параметры учёта» that are one for the whole tenant, without a history.
CREATE TABLE "erp_accounting_parameters" (
    "organizationId" TEXT NOT NULL,
    "vatCalculation" TEXT NOT NULL DEFAULT 'on_top',
    "updatedById" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_accounting_parameters_pkey" PRIMARY KEY ("organizationId"),
    CONSTRAINT "erp_accounting_parameters_vat_check" CHECK ("vatCalculation" IN ('on_top', 'in_sum'))
);

-- One counter a year for each organization and kind of document: the number is given in the transaction that first
-- writes the document.
CREATE TABLE "erp_document_counters" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "erp_document_counters_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "kind", "year"),
    CONSTRAINT "erp_document_counters_last_check" CHECK ("last" >= 0 AND "last" <= 999999)
);

CREATE TABLE "erp_documents" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    -- The year whose counter gave the number: a date moved to another year keeps the number.
    "numberYear" INTEGER NOT NULL,
    -- The organization's wall clock, to the second, as the program keeps it.
    "date" TIMESTAMP(0) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'draft',
    "priceMode" TEXT NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "authorId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_documents_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_documents_kind_check" CHECK ("kind" ~ '^[a-z_]{1,40}$'),
    CONSTRAINT "erp_documents_number_check" CHECK ("number" ~ '^.{2}00-[0-9]{6}$'),
    CONSTRAINT "erp_documents_state_check" CHECK ("state" IN ('draft', 'posted', 'marked')),
    CONSTRAINT "erp_documents_price_mode_check" CHECK ("priceMode" IN ('on_top', 'in_sum'))
);
CREATE UNIQUE INDEX "erp_documents_number_key"
  ON "erp_documents"("organizationId", "legalEntityId", "kind", "numberYear", "number");
CREATE INDEX "erp_documents_list_idx" ON "erp_documents"("organizationId", "kind", "date" DESC);

CREATE TABLE "erp_document_lines" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "price" DECIMAL(18,6) NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "vatRate" TEXT NOT NULL,
    "vat" DECIMAL(17,4) NOT NULL,
    "total" DECIMAL(15,2) NOT NULL,

    CONSTRAINT "erp_document_lines_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_document_lines_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_document_lines_figures_check" CHECK ("quantity" >= 0 AND "price" >= 0 AND "amount" >= 0 AND "vat" >= 0 AND "total" >= 0),
    CONSTRAINT "erp_document_lines_rate_check" CHECK ("vatRate" IN ('18', '0', 'none')),
    CONSTRAINT "erp_document_lines_no_vat_check" CHECK ("vatRate" = '18' OR "vat" = 0)
);

ALTER TABLE "erp_accounting_parameters" ADD CONSTRAINT "erp_accounting_parameters_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_document_counters" ADD CONSTRAINT "erp_document_counters_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_document_counters" ADD CONSTRAINT "erp_document_counters_legal_entity_fkey"
  FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- An organization with documents stays.
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_legal_entity_fkey"
  FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
-- An item a document names is not deleted from the catalog.
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_item_fkey"
  FOREIGN KEY ("organizationId", "itemId") REFERENCES "products"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- A document is never deleted: it is marked (rule D-1.5); physical removal of the marked is not in the first version.
CREATE TRIGGER erp_documents_delete_guard BEFORE DELETE ON "erp_documents"
  FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();
CREATE TRIGGER erp_document_counters_delete_guard BEFORE DELETE ON "erp_document_counters"
  FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();

ALTER TABLE "erp_accounting_parameters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_accounting_parameters" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_document_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_document_counters" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_documents" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_document_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_document_lines" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "erp_accounting_parameters"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_document_counters"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_documents"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_document_lines"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

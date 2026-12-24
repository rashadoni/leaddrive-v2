-- ERP card 024a (scripts/erp/README.md): «Поступление» from an incoming e-qaimə. What a supplier calls an item and how
-- many of our units are in one of theirs is said once and kept; one invoice is one receipt that is not marked for deletion.
--
-- No Prisma relation to "organizations": the foreign keys live here, so the generated client does not grow.
SET LOCAL lock_timeout = '3s';

-- «Соответствие товаров поставщика» (rule E-12a)
CREATE TABLE "erp_supplier_items" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    -- The supplier: the VÖEN of the invoice, or the name where it has none. A card of the company may come later.
    "supplierKey" TEXT NOT NULL,
    -- The supplier's words and unit without their case and extra spaces; beside them — as they are written.
    "nameKey" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT '',
    -- The item of «Номенклатура»; empty — the line is not put on a shelf (rule E-12b).
    "itemId" TEXT,
    -- How many units of storage are in one unit of the invoice.
    "factor" DECIMAL(15,6) NOT NULL DEFAULT 1,
    "authorId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_supplier_items_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_supplier_items_keys_check" CHECK ("supplierKey" <> '' AND "nameKey" <> ''),
    CONSTRAINT "erp_supplier_items_factor_check" CHECK ("factor" > 0 AND ("itemId" IS NOT NULL OR "factor" = 1))
);
CREATE UNIQUE INDEX "erp_supplier_items_words_key" ON "erp_supplier_items"("organizationId", "supplierKey", "nameKey", "unitKey");
CREATE INDEX "erp_supplier_items_item_idx" ON "erp_supplier_items"("organizationId", "itemId");

ALTER TABLE "erp_supplier_items" ADD CONSTRAINT "erp_supplier_items_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- An item that is deleted takes what was remembered of it along: the supplier's line is asked again.
ALTER TABLE "erp_supplier_items" ADD CONSTRAINT "erp_supplier_items_item_fkey"
  FOREIGN KEY ("organizationId", "itemId") REFERENCES "products"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The invoice a receipt was made from (rules E-12, E-12v), and what each of its lines was said to be on that day:
-- [{"line": 1, "itemId": "…" | null, "factor": "12"}]. A later answer for the next invoices does not change it.
CREATE UNIQUE INDEX "e_qaime_invoices_organizationId_id_key" ON "e_qaime_invoices"("organizationId", "id");
ALTER TABLE "erp_documents" ADD COLUMN "eqaimeId" TEXT;
ALTER TABLE "erp_documents" ADD COLUMN "eqaimeLines" JSONB;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_eqaime_check" CHECK ("eqaimeId" IS NULL OR "kind" = 'receipt');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_eqaime_fkey"
  FOREIGN KEY ("organizationId", "eqaimeId") REFERENCES "e_qaime_invoices"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "erp_documents_eqaime_key" ON "erp_documents"("organizationId", "eqaimeId") WHERE "eqaimeId" IS NOT NULL AND "state" <> 'marked';

ALTER TABLE "erp_supplier_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_supplier_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_supplier_items"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

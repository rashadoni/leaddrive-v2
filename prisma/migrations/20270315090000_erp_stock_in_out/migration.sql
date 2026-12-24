-- ERP card 017 (scripts/erp/README.md): «Оприходование товаров», «Списание товаров», «Требование-накладная» and «Ввод
-- остатков» of goods, by quantity. No new table: the documents' head gets «Основание» and the tick «Счета затрат на
-- закладке «Материалы»», a line of the opening stock its own warehouse. The posting of the opening stock is of the
-- kind `opening`, which the books have known since card 015.
SET LOCAL lock_timeout = '3s';

ALTER TABLE "erp_documents"
  ADD COLUMN "basis" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "costAccountsInLines" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_basis_check" CHECK (length("basis") <= 200);

ALTER TABLE "erp_document_lines" ADD COLUMN "warehouseId" TEXT;
-- A warehouse a line names stays, as one the head names does.
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_warehouse_fkey"
  FOREIGN KEY ("organizationId", "warehouseId") REFERENCES "erp_warehouses"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE INDEX "erp_document_lines_warehouse_idx" ON "erp_document_lines"("organizationId", "warehouseId") WHERE "warehouseId" IS NOT NULL;

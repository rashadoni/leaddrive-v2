-- ERP card 018 (scripts/erp/README.md): «Перемещение товаров» posted — the head names the warehouse the goods go to —
-- and «Инвентаризация товаров»: who counted, and in each line the quantity of the books beside the counted one. No new
-- table; the stocktaking writes nothing into the books.
SET LOCAL lock_timeout = '3s';

ALTER TABLE "erp_documents"
  ADD COLUMN "toWarehouseId" TEXT,
  ADD COLUMN "responsible" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_responsible_check" CHECK (length("responsible") <= 150);
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_to_warehouse_check" CHECK ("toWarehouseId" IS NULL OR "kind" = 'transfer');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_to_warehouse_fkey"
  FOREIGN KEY ("organizationId", "toWarehouseId") REFERENCES "erp_warehouses"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "erp_document_lines" ADD COLUMN "accountedQuantity" DECIMAL(15,3);
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_accounted_check" CHECK ("accountedQuantity" IS NULL OR "accountedQuantity" >= 0);

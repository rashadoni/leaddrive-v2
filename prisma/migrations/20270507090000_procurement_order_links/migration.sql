-- «Təchizat», stage 2 (docs/module-plans/procurement-merge.md): the supplier confirms an order at a link of their own, a posted
-- «Поступление» says what of it has arrived, and the supplier's bill is checked against both before it is paid.

ALTER TABLE "purchase_orders"
  ADD COLUMN "supplierToken" TEXT,
  ADD COLUMN "supplierOpenedAt" TIMESTAMP(3),
  ADD COLUMN "supplierAnswer" TEXT,
  ADD COLUMN "supplierAnsweredAt" TIMESTAMP(3),
  ADD COLUMN "supplierDay" DATE,
  ADD COLUMN "supplierContact" TEXT,
  ADD COLUMN "supplierNote" TEXT,
  ADD COLUMN "shippedAt" TIMESTAMP(3);
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_answer_check"
  CHECK ("supplierAnswer" IS NULL OR ("supplierAnswer" IN ('confirmed', 'other_day', 'refused') AND "supplierAnsweredAt" IS NOT NULL AND ("supplierAnswer" <> 'other_day' OR "supplierDay" IS NOT NULL)));
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_token_check" CHECK ("supplierToken" IS NULL OR "supplierToken" ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX "purchase_orders_supplierToken_key" ON "purchase_orders"("supplierToken");

-- The item of the warehouse a line is, and how much of what has arrived came by posted documents.
ALTER TABLE "purchase_order_items"
  ADD COLUMN "productId" TEXT,
  ADD COLUMN "stockQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0;
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_stock_check" CHECK ("stockQuantity" >= 0 AND "stockQuantity" <= "receivedQuantity");

CREATE TABLE "purchase_order_receipts" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "purchase_order_receipts_pkey" PRIMARY KEY ("organizationId", "documentId")
);
CREATE INDEX "purchase_order_receipts_organizationId_orderId_idx" ON "purchase_order_receipts"("organizationId", "orderId");
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_documentId_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_order_receipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_order_receipts"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

-- A file the supplier sent with an order: their invoice, a waybill.
ALTER TABLE "procurement_files" ADD COLUMN "orderId" TEXT;
ALTER TABLE "procurement_files" DROP CONSTRAINT "procurement_files_owner_check";
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_one_owner_check" CHECK (num_nonnulls("requestId", "inviteId", "quoteId", "orderId") = 1);
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "procurement_files_organizationId_orderId_idx" ON "procurement_files"("organizationId", "orderId");

-- The order a bill is for, and the word of the person who let it be paid although it does not agree with the order.
ALTER TABLE "bills"
  ADD COLUMN "purchaseOrderId" TEXT,
  ADD COLUMN "orderOkAt" TIMESTAMP(3),
  ADD COLUMN "orderOkBy" TEXT,
  ADD COLUMN "orderOkReason" TEXT,
  ADD COLUMN "orderOkExcess" DECIMAL(18,4);
ALTER TABLE "bills" ADD CONSTRAINT "bills_order_ok_check"
  CHECK (num_nonnulls("orderOkAt", "orderOkBy", "orderOkReason", "orderOkExcess") IN (0, 4) AND ("orderOkAt" IS NULL OR length(btrim("orderOkReason")) > 0));
ALTER TABLE "bills" ADD CONSTRAINT "bills_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "bills_organizationId_purchaseOrderId_idx" ON "bills"("organizationId", "purchaseOrderId");

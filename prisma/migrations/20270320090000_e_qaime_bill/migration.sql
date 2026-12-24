-- The supplier's bill made from an incoming e-qaimə, or tied to it by a person (src/lib/finance/e-qaime-bill.ts).
-- One invoice is one bill; deleting the bill frees the invoice. No backfill: nothing was tied before.
ALTER TABLE "e_qaime_invoices" ADD COLUMN "billId" TEXT;
CREATE UNIQUE INDEX "e_qaime_invoices_billId_key" ON "e_qaime_invoices"("billId");
ALTER TABLE "e_qaime_invoices" ADD CONSTRAINT "e_qaime_invoices_billId_fkey"
  FOREIGN KEY ("billId") REFERENCES "bills"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "e_qaime_invoices" ADD CONSTRAINT "e_qaime_invoices_bill_direction_check"
  CHECK ("billId" IS NULL OR "direction" = 'inbox');

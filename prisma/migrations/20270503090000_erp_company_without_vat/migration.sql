-- ERP card 047m (rules A-13, A-13a): a company that pays no VAT. «Əlavə ƏDV, ƏDV dəyərə daxil»: the VAT of a supplier's invoice lies in the cost of what was bought and never waits to be
-- offset. Said by the document itself: a receipt, a paper of carriage and customs, and what is given back or corrected of such a receipt. The tax record of the month only puts it there
-- in a new document.
ALTER TABLE "erp_documents" ADD COLUMN "vatInCost" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_vat_in_cost_check" CHECK (NOT "vatInCost" OR "kind" IN ('receipt', 'landed_cost', 'supplier_return', 'receipt_correction'));

-- «Счёт НДС» of a return to a supplier is asked for where there is a VAT to restore (rule V-04a): bought in one sum, the goods go back in one sum.
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_return_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_return_check"
  CHECK (CASE WHEN "kind" IN ('customer_return', 'supplier_return', 'receipt_correction')
              THEN "basedOnId" IS NOT NULL AND "counterpartyId" IS NOT NULL AND "contractId" IS NOT NULL AND ("vatAccount" IS NULL OR "kind" <> 'receipt_correction')
               AND ("vatAccount" IS NOT NULL OR "vatInCost" OR "kind" = 'receipt_correction' OR "state" <> 'posted') AND (NOT "restoreVat" OR "kind" = 'receipt_correction')
              ELSE "confirmedOn" IS NULL AND "vatAccount" IS NULL AND NOT "restoreVat" END);

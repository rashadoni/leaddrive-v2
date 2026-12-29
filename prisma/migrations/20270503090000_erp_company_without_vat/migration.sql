-- ERP card 047m (rules A-13, A-13a): a company that pays no VAT. «Əlavə ƏDV, ƏDV dəyərə daxil»: the VAT of a supplier's invoice lies in the cost of what was bought and never waits to be
-- offset. Said by the document itself, a receipt or a paper of carriage and customs; the tax record of the month only puts it there in a new document.
ALTER TABLE "erp_documents" ADD COLUMN "vatInCost" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_vat_in_cost_check" CHECK (NOT "vatInCost" OR "kind" IN ('receipt', 'landed_cost'));

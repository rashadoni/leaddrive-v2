-- ERP card 047n (rule D-31a): a buyer's payment may come to two of our accounts, the goods to the bank account, the VAT to the deposit one. As of our
-- own payment to a supplier, the line of the deposit account's statement is tied to the same payment, so that it is not written a second time.
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_deposit_line_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_deposit_line_check"
  CHECK ("depositLineId" IS NULL OR "kind" IN ('bank_in', 'bank_out') AND "vatFromDeposit" AND "otherBankAccountId" IS NOT NULL);

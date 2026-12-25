-- ERP card 034a (rules D-37a–D-37g): a line of the bank's statement becomes one payment of the books. The lines are the ones
-- «Finance» already keeps (20270221090000_bank_statements): a file is read once, by one reader, whoever uploads it.
CREATE UNIQUE INDEX "bank_statement_lines_org_id_account_key" ON "bank_statement_lines"("organizationId", "id", "bankAccountId");
ALTER TABLE "erp_documents" ADD COLUMN "statementLineId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_statement_line_check"
  CHECK ("statementLineId" IS NULL OR "kind" IN ('bank_in', 'bank_out') AND "bankAccountId" IS NOT NULL);
-- The payment stands on the account the bank wrote the line for, and a statement does not go while a payment holds its line.
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_statement_line_fkey"
  FOREIGN KEY ("organizationId", "statementLineId", "bankAccountId") REFERENCES "bank_statement_lines"("organizationId", "id", "bankAccountId") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- One line, one payment; marked for deletion, a payment lets its line go.
CREATE UNIQUE INDEX "erp_documents_statement_line_key" ON "erp_documents"("organizationId", "statementLineId") WHERE "statementLineId" IS NOT NULL AND "state" <> 'marked';

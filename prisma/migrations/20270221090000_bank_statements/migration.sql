-- Bank statements (owner 2026-12-15, «Да, начни»; src/lib/finance/bank-statement). A statement is read from the file the
-- bank gives; each movement becomes a line that a person confirms as the payment of an invoice or a bill, links to a
-- payment already recorded, or names (fee, salary, tax…). The closing balance is the money on the account.
--
-- Safe for the previous build: new tables and a column it does not read.
ALTER TABLE "bank_accounts" ADD COLUMN "statementColumns" JSONB;

CREATE TABLE "bank_statements" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "bankAccountId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileKey" TEXT NOT NULL,
  "format" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "periodFrom" TIMESTAMP(3),
  "periodTo" TIMESTAMP(3),
  "openingBalance" DECIMAL(18,4),
  "closingBalance" DECIMAL(18,4),
  "lineCount" INTEGER NOT NULL,
  "addedCount" INTEGER NOT NULL,
  "uploadedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bank_statements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bank_statements_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_statements_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_statements_format_check" CHECK ("format" IN ('mt940', '1c', 'table')),
  CONSTRAINT "bank_statements_counts_check" CHECK ("lineCount" > 0 AND "addedCount" >= 0 AND "addedCount" <= "lineCount")
);
CREATE INDEX "bank_statements_organizationId_idx" ON "bank_statements"("organizationId");
CREATE INDEX "bank_statements_bankAccountId_periodTo_idx" ON "bank_statements"("bankAccountId", "periodTo");

CREATE TABLE "bank_statement_lines" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "bankAccountId" TEXT NOT NULL,
  "statementId" TEXT NOT NULL,
  "lineKey" TEXT NOT NULL,
  "bookedAt" DATE NOT NULL,
  "direction" TEXT NOT NULL,
  "amount" DECIMAL(18,4) NOT NULL,
  "currency" TEXT NOT NULL,
  "counterpartyName" TEXT,
  "counterpartyTaxId" TEXT,
  "counterpartyAccount" TEXT,
  "purpose" TEXT,
  "bankReference" TEXT,
  "status" TEXT NOT NULL DEFAULT 'new',
  "outcome" TEXT,
  "invoicePaymentId" TEXT,
  "billPaymentId" TEXT,
  "paymentOrderId" TEXT,
  "registryEntryId" TEXT,
  "category" TEXT,
  "decidedBy" TEXT,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bank_statement_lines_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_statement_lines_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_statement_lines_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "bank_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- A payment deleted elsewhere (the invoice's screen, a bill deleted with its payments) lets its line go: the trigger
  -- below makes the line «new» again instead of «done» with nothing behind it.
  CONSTRAINT "bank_statement_lines_invoicePaymentId_fkey" FOREIGN KEY ("invoicePaymentId") REFERENCES "invoice_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "bank_statement_lines_billPaymentId_fkey" FOREIGN KEY ("billPaymentId") REFERENCES "bill_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "bank_statement_lines_paymentOrderId_fkey" FOREIGN KEY ("paymentOrderId") REFERENCES "payment_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "bank_statement_lines_registryEntryId_fkey" FOREIGN KEY ("registryEntryId") REFERENCES "payment_registry_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "bank_statement_lines_direction_check" CHECK ("direction" IN ('in', 'out')),
  CONSTRAINT "bank_statement_lines_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "bank_statement_lines_status_check" CHECK ("status" IN ('new', 'done', 'ignored')),
  CONSTRAINT "bank_statement_lines_outcome_check" CHECK (
    ("status" = 'done') = ("outcome" IS NOT NULL)
    AND ("outcome" IS NULL OR "outcome" IN ('invoice_payment', 'bill_payment', 'order', 'linked_invoice_payment', 'linked_bill_payment', 'linked_order', 'other'))
    AND ("outcome" IS DISTINCT FROM 'other' OR "category" IN ('fee', 'salary', 'tax', 'transfer', 'refund', 'income', 'expense'))
  )
);
CREATE UNIQUE INDEX "bank_statement_lines_bankAccountId_lineKey_key" ON "bank_statement_lines"("bankAccountId", "lineKey");
CREATE UNIQUE INDEX "bank_statement_lines_invoicePaymentId_key" ON "bank_statement_lines"("invoicePaymentId");
CREATE UNIQUE INDEX "bank_statement_lines_billPaymentId_key" ON "bank_statement_lines"("billPaymentId");
CREATE UNIQUE INDEX "bank_statement_lines_paymentOrderId_key" ON "bank_statement_lines"("paymentOrderId");
CREATE UNIQUE INDEX "bank_statement_lines_registryEntryId_key" ON "bank_statement_lines"("registryEntryId");
CREATE INDEX "bank_statement_lines_organizationId_status_idx" ON "bank_statement_lines"("organizationId", "status");
CREATE INDEX "bank_statement_lines_statementId_idx" ON "bank_statement_lines"("statementId");

-- The thing a line stands for is gone: the line is to be looked at again.
CREATE FUNCTION bank_statement_line_lost_its_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'done' AND (
       (NEW."outcome" IN ('invoice_payment', 'linked_invoice_payment') AND NEW."invoicePaymentId" IS NULL)
    OR (NEW."outcome" IN ('bill_payment', 'linked_bill_payment') AND NEW."billPaymentId" IS NULL)
    OR (NEW."outcome" IN ('order', 'linked_order') AND NEW."paymentOrderId" IS NULL)
    OR (NEW."outcome" = 'other' AND NEW."registryEntryId" IS NULL)
  ) THEN
    NEW."status" := 'new';
    NEW."outcome" := NULL;
    NEW."category" := NULL;
    NEW."invoicePaymentId" := NULL;
    NEW."billPaymentId" := NULL;
    NEW."paymentOrderId" := NULL;
    NEW."registryEntryId" := NULL;
    NEW."decidedBy" := NULL;
    NEW."decidedAt" := NULL;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bank_statement_line_lost_its_payment BEFORE UPDATE ON "bank_statement_lines"
  FOR EACH ROW EXECUTE FUNCTION bank_statement_line_lost_its_payment();

ALTER TABLE "bank_statements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bank_statements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bank_statements"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "bank_statement_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bank_statement_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bank_statement_lines"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

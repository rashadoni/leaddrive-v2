-- One bank transfer for several invoices or bills (owner 2026-12-28, docs/mockups/bank-many — «Давай, строй»;
-- src/lib/finance/bank-statement/split.ts). Each part of the line is a payment of its own, or the rest of the money with
-- its name: an advance, a surplus to be returned, another income or expense.
--
-- Safe for the previous build: a new table and one more word in a check. A line answered this way it reads as answered.
CREATE TABLE "bank_line_parts" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "lineId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(18,4) NOT NULL,
  "invoicePaymentId" TEXT,
  "billPaymentId" TEXT,
  "registryEntryId" TEXT,
  "category" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bank_line_parts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bank_line_parts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_line_parts_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "bank_statement_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- A payment deleted elsewhere takes its part with it; the trigger below makes the line wait for a word about that sum.
  CONSTRAINT "bank_line_parts_invoicePaymentId_fkey" FOREIGN KEY ("invoicePaymentId") REFERENCES "invoice_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_line_parts_billPaymentId_fkey" FOREIGN KEY ("billPaymentId") REFERENCES "bill_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_line_parts_registryEntryId_fkey" FOREIGN KEY ("registryEntryId") REFERENCES "payment_registry_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bank_line_parts_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "bank_line_parts_target_check" CHECK (
    ("kind" IN ('invoice_payment', 'linked_invoice_payment') AND "invoicePaymentId" IS NOT NULL AND "billPaymentId" IS NULL AND "registryEntryId" IS NULL AND "category" IS NULL)
    OR ("kind" IN ('bill_payment', 'linked_bill_payment') AND "billPaymentId" IS NOT NULL AND "invoicePaymentId" IS NULL AND "registryEntryId" IS NULL AND "category" IS NULL)
    OR ("kind" = 'other' AND "registryEntryId" IS NOT NULL AND "invoicePaymentId" IS NULL AND "billPaymentId" IS NULL AND "category" IS NOT NULL AND "category" IN ('advance', 'surplus', 'income', 'expense'))
  )
);
CREATE UNIQUE INDEX "bank_line_parts_invoicePaymentId_key" ON "bank_line_parts"("invoicePaymentId");
CREATE UNIQUE INDEX "bank_line_parts_billPaymentId_key" ON "bank_line_parts"("billPaymentId");
CREATE UNIQUE INDEX "bank_line_parts_registryEntryId_key" ON "bank_line_parts"("registryEntryId");
CREATE INDEX "bank_line_parts_lineId_idx" ON "bank_line_parts"("lineId");
CREATE INDEX "bank_line_parts_organizationId_category_idx" ON "bank_line_parts"("organizationId", "category");

ALTER TABLE "bank_statement_lines" DROP CONSTRAINT "bank_statement_lines_outcome_check";
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_outcome_check" CHECK (
  ("status" = 'done') = ("outcome" IS NOT NULL)
  AND ("outcome" IS NULL OR "outcome" IN ('invoice_payment', 'bill_payment', 'order', 'linked_invoice_payment', 'linked_bill_payment', 'linked_order', 'other', 'split'))
  AND ("outcome" IS DISTINCT FROM 'other' OR "category" IN ('fee', 'salary', 'tax', 'transfer', 'refund', 'income', 'expense'))
);

-- The parts never say more than the bank did.
CREATE FUNCTION bank_line_parts_within_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT SUM(p."amount") FROM "bank_line_parts" p WHERE p."lineId" = NEW."lineId") > (SELECT l."amount" FROM "bank_statement_lines" l WHERE l."id" = NEW."lineId") THEN
    RAISE EXCEPTION 'BANK_LINE_PARTS_OVER_LINE' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER bank_line_parts_within_line AFTER INSERT OR UPDATE ON "bank_line_parts"
  FOR EACH ROW EXECUTE FUNCTION bank_line_parts_within_line();

-- A part is gone: what it said of the money is to be said again, the other parts stand.
CREATE FUNCTION bank_line_lost_a_part() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "bank_statement_lines" SET "status" = 'new', "outcome" = NULL, "decidedBy" = NULL, "decidedAt" = NULL
  WHERE "id" = OLD."lineId" AND "outcome" = 'split';
  RETURN NULL;
END
$$;
CREATE TRIGGER bank_line_lost_a_part AFTER DELETE ON "bank_line_parts"
  FOR EACH ROW EXECUTE FUNCTION bank_line_lost_a_part();

ALTER TABLE "bank_line_parts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bank_line_parts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bank_line_parts"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

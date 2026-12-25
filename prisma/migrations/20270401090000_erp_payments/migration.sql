-- ERP card 032 (rules D-04–D-08, D-10–D-12, D-25, D-27, D-28, D-34, D-35, D-37): the four documents of money — their fields,
-- what each payment is divided into, what it pays off. The entries of a payment are the next card's: here a document moves the
-- book of money and the debts.

-- «Прочие расчеты с контрагентами» take a contract of the kind «Прочее» (rule D-25).
ALTER TABLE "erp_contracts" DROP CONSTRAINT "erp_contracts_kind_check";
ALTER TABLE "erp_contracts" ADD CONSTRAINT "erp_contracts_kind_check" CHECK ("kind" IN ('supplier', 'customer', 'other'));

-- The head of a payment: the other place of our own money («Счёт получателя» of a transfer, the bank of a cash order), «Счёт
-- учёта» a person named, the marks of VAT, «Подтверждено выпиской банка», the words of the printed cash order. «Счёт дебета» or
-- «Счёт кредита» of the operations without a debt stands in "costAccount", its article in "costItemId".
ALTER TABLE "erp_documents" ADD COLUMN "otherBankAccountId" TEXT;
ALTER TABLE "erp_documents" ADD COLUMN "moneyAccount" TEXT;
ALTER TABLE "erp_documents" ADD COLUMN "vatDue" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD COLUMN "vatPayment" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD COLUMN "vatFromDeposit" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD COLUMN "bankConfirmed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD COLUMN "orderWords" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_other_bank_check"
  CHECK ("otherBankAccountId" IS NULL
         OR "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out') AND "otherBankAccountId" IS DISTINCT FROM "bankAccountId");
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_payment_marks_check"
  CHECK ("kind" IN ('bank_in', 'bank_out')
         OR NOT "vatDue" AND NOT "vatPayment" AND NOT "vatFromDeposit" AND NOT "bankConfirmed");
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_payment_words_check"
  CHECK (jsonb_typeof("orderWords") = 'object' AND ("moneyAccount" IS NULL AND "orderWords" = '{}'::jsonb OR "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out')));
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_cost_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_check"
  CHECK (("costAccount" IS NULL OR "kind" IN ('requisition', 'writeoff', 'surplus', 'bank_in', 'bank_out', 'cash_in', 'cash_out'))
         AND ("costItemId" IS NULL OR "kind" IN ('requisition', 'writeoff', 'bank_in', 'bank_out', 'cash_in', 'cash_out')));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_other_bank_account_fkey"
  FOREIGN KEY ("otherBankAccountId") REFERENCES "bank_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_money_account_fkey"
  FOREIGN KEY ("organizationId", "moneyAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- «Разбить платёж»: one line, or as many as the payment has contracts, invoices and rates. The sum of the document is theirs.
CREATE TABLE "erp_payment_lines" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "contractId" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    -- «Ставка НДС»: a rate of the program, or "none" — «Без НДС».
    "vatRate" TEXT NOT NULL DEFAULT 'none',
    -- «Вид оплаты» («Ödəniş növü»): empty until a person says it; the payment is not posted without it (rule D-27).
    "vatKind" TEXT NOT NULL DEFAULT '',
    "vatAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    -- «Погашение задолженности» (rule D-28).
    "repay" TEXT NOT NULL DEFAULT 'auto',
    "settlementDocumentId" TEXT,
    "debtAccount" TEXT,
    "advanceAccount" TEXT,
    -- Empty — the article of the head.
    "cashFlowItemId" TEXT,

    CONSTRAINT "erp_payment_lines_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_payment_lines_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_payment_lines_amount_check" CHECK ("amount" >= 0 AND "vatAmount" >= 0 AND "vatAmount" <= "amount"),
    CONSTRAINT "erp_payment_lines_vat_kind_check" CHECK ("vatKind" IN ('', 'vat18', 'vat0', 'exempt')),
    CONSTRAINT "erp_payment_lines_repay_check" CHECK ("repay" IN ('auto', 'document', 'none')),
    CONSTRAINT "erp_payment_lines_document_named_check" CHECK ("settlementDocumentId" IS NULL OR "repay" = 'document')
);
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_contract_fkey"
  FOREIGN KEY ("organizationId", "contractId") REFERENCES "erp_contracts"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_settlement_document_fkey"
  FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_debt_account_fkey"
  FOREIGN KEY ("organizationId", "debtAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_advance_account_fkey"
  FOREIGN KEY ("organizationId", "advanceAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_cash_flow_item_fkey"
  FOREIGN KEY ("organizationId", "cashFlowItemId") REFERENCES "erp_cash_flow_items"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE INDEX "erp_payment_lines_settlement_document_idx" ON "erp_payment_lines" ("organizationId", "settlementDocumentId");

ALTER TABLE "erp_payment_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_payment_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_payment_lines"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

-- A payment takes from a debt in its own ordinary posting: its lines of settlement may stand below zero.
CREATE OR REPLACE FUNCTION erp_money_line_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  head RECORD;
BEGIN
  SELECT p."kind", p."txid", p."documentId", d."kind" AS document_kind INTO head
    FROM public."erp_postings" p JOIN public."erp_documents" d ON d."organizationId" = p."organizationId" AND d."id" = p."documentId"
   WHERE p."organizationId" = NEW."organizationId" AND p."id" = NEW."postingId";
  IF NOT FOUND OR head."txid" <> pg_current_xact_id() OR NEW."txid" <> pg_current_xact_id() THEN
    RAISE EXCEPTION 'A line of % is taken only to a posting of its own transaction', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF head."documentId" <> NEW."documentId" THEN
    RAISE EXCEPTION 'A line of % names another document than its posting', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."amount" < 0 OR COALESCE((to_jsonb(NEW) ->> 'vat')::numeric, 0) < 0) AND head."kind" NOT IN ('storno', 'document_storno', 'cost_adjustment', 'return')
     AND NOT (TG_TABLE_NAME = 'erp_settlements' AND head.document_kind IN ('bank_in', 'bank_out', 'cash_in', 'cash_out')) THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- What a posting owes and is owed. Of goods — as before: the debt is the goods with their VAT. Of money — what left the debts and
-- the advances of suppliers and customers is what left our accounts, or the payment is about no debt at all.
CREATE OR REPLACE FUNCTION erp_posting_money_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fact RECORD; v_owed RECORD; v_vat RECORD; v_cash RECORD;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.goods'), 0) AS goods, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.vat'), 0) AS goods_vat,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.revenue'), 0) AS revenue, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.vat'), 0) AS revenue_vat
    INTO v_fact FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'supplier'), 0) AS supplier,
         COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'customer'), 0) AS customer, COUNT(*) AS lines
    INTO v_owed FROM public."erp_settlements" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END), 0) AS came, COUNT(*) AS lines
    INTO v_cash FROM public."erp_cash_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM("amount") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought, COALESCE(SUM("vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due_vat
    INTO v_vat FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF v_cash.lines > 0 THEN
    -- Paid to a supplier, the debt falls or the advance grows by what left; received from a customer, by what came.
    IF v_owed.lines > 0 AND v_owed.supplier - v_owed.customer <> v_cash.came OR v_fact.goods <> 0 OR v_fact.goods_vat <> 0 OR v_fact.revenue <> 0 OR v_fact.revenue_vat <> 0 THEN
      RAISE EXCEPTION 'The money of posting % does not agree with its settlements', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  IF v_owed.supplier <> v_fact.goods + v_fact.goods_vat OR v_vat.bought <> v_fact.goods OR v_vat.bought_vat <> v_fact.goods_vat
     OR v_owed.customer <> v_vat.sold + v_vat.sold_vat OR v_fact.revenue_vat <> v_vat.sold_vat OR v_fact.revenue <> v_vat.sold + v_vat.due_vat
     OR (v_vat.due <> 0 OR v_vat.due_vat <> 0) AND (v_vat.due <> v_vat.sold OR v_vat.due_vat <> v_vat.sold_vat) THEN
    RAISE EXCEPTION 'The books of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
  END IF;
  RETURN NULL;
END;
$$;

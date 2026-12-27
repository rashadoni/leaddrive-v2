-- ERP card 040a (rules D-30, D-31, D-31b, D-31v, P-13, P-14, P-14a): the VAT of a payment to a supplier leaves the deposit account of the VAT — the second
-- account of the payment, "otherBankAccountId", which is there already — and «Списание НДС», made from a receipt by the accountant's decision.

-- One payment, two lines at the bank: the statement of the payment's own account has the goods, the one of the deposit account the VAT. Each is
-- tied to the payment, so that neither is written a second time (rule D-37b).
ALTER TABLE "erp_documents" ADD COLUMN "depositLineId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_deposit_line_check" CHECK ("depositLineId" IS NULL OR "kind" = 'bank_out' AND "vatFromDeposit" AND "otherBankAccountId" IS NOT NULL);
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_deposit_line_fkey"
  FOREIGN KEY ("organizationId", "depositLineId", "otherBankAccountId") REFERENCES "bank_statement_lines"("organizationId", "id", "bankAccountId") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "erp_documents_deposit_line_key" ON "erp_documents"("organizationId", "depositLineId") WHERE "depositLineId" IS NOT NULL AND "state" <> 'marked';

-- «Счёт списания» and its article stand in "costAccount" and "costItemId", the receipt in "basedOnId".
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_cost_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_check"
  CHECK (("costAccount" IS NULL OR "kind" IN ('requisition', 'writeoff', 'surplus', 'bank_in', 'bank_out', 'cash_in', 'cash_out', 'vat_writeoff') OR "kind" = 'debt_adjustment' AND "operation" = 'writeoff')
         AND ("costItemId" IS NULL OR "kind" IN ('requisition', 'writeoff', 'bank_in', 'bank_out', 'cash_in', 'cash_out', 'vat_writeoff') OR "kind" = 'debt_adjustment' AND "operation" = 'writeoff'));
-- The article of 731.10 is one of «Прочие доходы и расходы».
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_other_income_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_other_income_check" CHECK ("otherIncomeId" IS NULL OR "kind" IN ('surplus', 'vat_writeoff'));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_vat_writeoff_check"
  CHECK ("kind" <> 'vat_writeoff' OR "basedOnId" IS NOT NULL AND "counterpartyId" IS NOT NULL AND "contractId" IS NOT NULL AND ("costAccount" IS NOT NULL OR "state" <> 'posted'));

-- The table of the document (rule P-14): the invoice, the kind of value, «Счёт НДС», the sum, the rate and the VAT of it, the day it was paid.
CREATE TABLE "erp_vat_writeoff_lines" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "settlementDocumentId" TEXT NOT NULL,
    "itemKind" TEXT NOT NULL DEFAULT 'goods',
    "vatAccount" TEXT NOT NULL,
    "vatRate" TEXT NOT NULL DEFAULT '18',
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vat" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidOn" DATE,

    CONSTRAINT "erp_vat_writeoff_lines_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_vat_writeoff_lines_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_vat_writeoff_lines_sum_check" CHECK ("amount" >= 0 AND "vat" >= 0),
    CONSTRAINT "erp_vat_writeoff_lines_account_check" CHECK ("vatAccount" <> '')
);
ALTER TABLE "erp_vat_writeoff_lines" ADD CONSTRAINT "erp_vat_writeoff_lines_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_vat_writeoff_lines" ADD CONSTRAINT "erp_vat_writeoff_lines_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_vat_writeoff_lines" ADD CONSTRAINT "erp_vat_writeoff_lines_settlement_fkey"
  FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE INDEX "erp_vat_writeoff_lines_settlement_idx" ON "erp_vat_writeoff_lines" ("organizationId", "settlementDocumentId");

ALTER TABLE "erp_vat_writeoff_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_vat_writeoff_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_vat_writeoff_lines"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

-- «Списан НДС»: Дт the account of the costs Кт the account the VAT of the invoice waits on; in the register it is an event of its own, so that the
-- offset of a month takes it no more, paid or not.
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check"
  CHECK ("kind" IN ('purchase.goods', 'purchase.service', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods',
                    'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense',
                    'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset',
                    'advance.customer', 'advance.supplier', 'advance.vat', 'adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'adjust.writeoff',
                    'return.vat', 'return.vatExpense', 'return.owed', 'return.cost', 'return.supplierVat', 'return.difference', 'return.debt', 'return.advance', 'return.restore', 'vat.restore', 'vat.writeoff'));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check"
  CHECK ("account" = '' AND "costItemId" = ''
         OR "kind" IN ('sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'vat.restore', 'vat.writeoff', 'purchase.service', 'adjust.writeoff')
         OR "kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%' OR "kind" LIKE 'return.%');
-- "placeAccount": of money the account of our place, of a write-off «Счёт НДС» the document names.
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_place_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_place_check"
  CHECK (("placeId" <> '') = ("kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%' OR "kind" = 'transfer.money')
         AND ("otherPlaceId" <> '') = ("kind" = 'transfer.money') AND ("placeAccount" = '' OR "placeId" <> '' OR "kind" = 'vat.writeoff') AND ("kind" <> 'vat.writeoff' OR "placeAccount" <> ''));
ALTER TABLE "erp_vat_events" DROP CONSTRAINT "erp_vat_events_event_check";
ALTER TABLE "erp_vat_events" ADD CONSTRAINT "erp_vat_events_event_check" 
  CHECK ("event" IN ('charged', 'paid', 'recognized') OR "event" IN ('settled', 'written') AND "side" = 'purchase');

-- The entries of the open days: as before, with the VAT written off.
CREATE OR REPLACE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "kind" TEXT, "itemId" TEXT, "itemKind" TEXT, "amount" NUMERIC, "quantity" NUMERIC,
               "debitRole" TEXT, "creditRole" TEXT, "debit" TEXT, "credit" TEXT, "layerId" TEXT, "costItemId" TEXT, "vatRate" TEXT,
               "placeId" TEXT, "otherPlaceId" TEXT, "contractId" TEXT, "settlementDocumentId" TEXT, "cashFlowItemId" TEXT, "otherContractId" TEXT, "otherDocumentId" TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH roles(kind, debit_role, credit_role, debit_of_goods, credit_of_goods, own_side) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', true, false, ''), ('purchase.vat', 'inputVat', 'supplier', true, false, ''),
    ('purchase.service', 'ownCost', 'supplier', false, false, 'debit'),
    ('sale.cost', 'expense', 'stock', true, true, ''), ('transfer.goods', 'stock', 'stock', true, true, ''),
    ('sale.revenue', 'customer', 'income', false, true, ''), ('sale.vat', 'customer', 'splitVat', false, false, 'credit'),
    ('surplus.goods', 'stock', 'ownIncome', true, false, 'credit'), ('opening.goods', 'stock', 'opening', true, false, 'credit'),
    ('writeoff.cost', 'ownCost', 'stock', false, true, 'debit'), ('requisition.cost', 'ownCost', 'stock', false, true, 'debit'),
    ('return.cost', 'claim', 'stock', false, true, 'debit')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate",
           f."settlementDocumentId", COALESCE(p."erpKind", 'goods') AS item_kind, SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date), f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", f."settlementDocumentId", p."erpKind"
    HAVING SUM(f."amount") <> 0 OR COALESCE(SUM(f."quantity"), 0) <> 0
  ),
  side AS (
    SELECT DISTINCT fact."legalEntityId" AS entity, fact.item_kind, fact.day, fact."account" AS own, r.*
      FROM fact JOIN roles r ON r.kind = fact."kind"
  ),
  account AS (
    SELECT side.*,
           CASE side.own_side WHEN 'debit' THEN NULLIF(side.own, '')
             ELSE public.acc_account_for(p_org, side.debit_role, side.entity, CASE WHEN side.debit_of_goods THEN side.item_kind ELSE '' END, side.day) END AS debit,
           CASE WHEN side.own_side <> 'credit' THEN public.acc_account_for(p_org, side.credit_role, side.entity, CASE WHEN side.credit_of_goods THEN side.item_kind ELSE '' END, side.day)
             WHEN side.own = '' AND side.kind = 'sale.vat' THEN public.acc_split_vat_account(p_org, side.entity, side.day)
             ELSE NULLIF(side.own, '') END AS credit
      FROM side
  ),
  moved AS (
    SELECT m."documentId", m."itemId", m."date", SUM(m."quantity") AS quantity
      FROM public."wh_stock_moves" m
     WHERE m."organizationId" = p_org AND m."date" >= p_from AND m."date" < p_to + 1 AND (p_document IS NULL OR m."documentId" = p_document)
     GROUP BY m."documentId", m."itemId", m."date"
  )
  SELECT fact."documentId", fact."legalEntityId", fact."date"::timestamp, fact."kind", fact."itemId", fact.item_kind, fact.amount,
         CASE WHEN fact."kind" = 'purchase.goods' THEN moved.quantity ELSE NULLIF(fact.quantity, 0) END,
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate", '', '', '', fact."settlementDocumentId", '', '', ''
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact.day AND account.kind = fact."kind" AND account.own = fact."account"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
  UNION ALL
  SELECT c."documentId", c."legalEntityId", c."date"::timestamp, c."kind", NULL, c.item_kind, c.amount, NULL, r.debit_role, r.credit_role,
         CASE r.debit_role
           WHEN 'money' THEN CASE WHEN c."kind" = 'transfer.money' THEN COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."otherPlaceId", c.day))
                                  ELSE COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day)) END
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           -- An offset has two sides of settlements: each by the rules of the day.
           WHEN 'customer' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day)
           -- «Претензии поставщикам»: the program's own account, as it stands in the form of a return (rule V-04).
           WHEN 'claim' THEN '177.02.1'
           WHEN 'saleVat' THEN public.acc_account_for(p_org, 'saleVat', c."legalEntityId", c.item_kind, c.day)
           WHEN 'inputVat' THEN public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day)
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.debit_role, c."legalEntityId", '', c.day)) END,
         CASE WHEN c."kind" = 'adjust.writeoff' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day) ELSE CASE r.credit_role
           WHEN 'money' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day))
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'returnVat' THEN NULLIF(c."account", '')
           -- «Списание НДС»: «Счёт НДС» is the document's own, as «Счёт дебета» is (rules P-14, P-14a).
           WHEN 'ownVat' THEN NULLIF(c."placeAccount", '')
           WHEN 'ownIncome' THEN NULLIF(c."account", '')
           WHEN 'claim' THEN '177.02.1'
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           -- «Зачёт НДС» takes the VAT off the account the invoice put it on: by its goods and the rules of its own day (rules P-05, P-08).
           WHEN 'inputVat' THEN public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day)
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.credit_role, c."legalEntityId", '', c.day)) END END,
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId", c."otherContractId", c."otherDocumentId"
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", CASE WHEN f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') THEN COALESCE(p."erpKind", 'goods') ELSE '' END AS item_kind, SUM(f."amount") AS amount
            FROM public."erp_facts" f LEFT JOIN public."products" p ON f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') AND p."organizationId" = f."organizationId" AND p."id" = f."itemId"
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%' OR f."kind" LIKE 'return.%' AND f."kind" <> 'return.cost')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'), ('vat.offset', 'budgetVat', 'inputVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                 ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer'),
                 ('return.vat', 'customer', 'returnVat'), ('return.vatExpense', 'saleVat', 'returnVat'), ('return.owed', 'advanceIn', 'customer'), ('return.supplierVat', 'claim', 'returnVat'), ('return.difference', 'claim', 'ownIncome'),
                 ('return.debt', 'supplier', 'claim'), ('return.advance', 'advanceOut', 'supplier'), ('return.restore', 'inputVat', 'budgetVat'), ('vat.restore', 'inputVat', 'budgetVat'), ('vat.writeoff', 'counter', 'ownVat')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$$;

-- The books of a posting agree: as before, with the VAT written off.
CREATE OR REPLACE FUNCTION erp_posting_money_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fact RECORD; v_owed RECORD; v_vat RECORD; v_cash RECORD;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('purchase.goods', 'purchase.service')), 0) AS goods, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.vat'), 0) AS goods_vat,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.revenue'), 0) AS revenue, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.vat'), 0) AS revenue_vat,
         COALESCE(SUM(CASE "kind" WHEN 'vat.due' THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" IN ('vat.due', 'vat.back')), 0) AS due,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.advance'), 0) AS set_in, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.advanceOut'), 0) AS set_out,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.debts'), 0) AS crossed, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'adjust.writeoff'), 0) AS lost, COUNT(*) FILTER (WHERE "kind" LIKE 'adjust.%') AS adjusted, COUNT(*) AS lines,
         COALESCE(SUM(CASE "kind" WHEN 'vat.offset' THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" IN ('vat.offset', 'vat.restore')), 0) AS offset_vat, COUNT(*) FILTER (WHERE "kind" IN ('vat.offset', 'vat.restore')) AS offsets,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'vat.writeoff'), 0) AS lost_vat, COUNT(*) FILTER (WHERE "kind" = 'vat.writeoff') AS lost_vats,
         COUNT(*) FILTER (WHERE "kind" LIKE 'return.%') AS returned, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.vat'), 0) AS back_vat, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.vatExpense'), 0) AS back_vat_cost,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.owed'), 0) AS owed_back, COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('return.cost', 'return.difference')), 0) AS claimed, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.supplierVat'), 0) AS claimed_vat,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.debt'), 0) AS debt_down, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.advance'), 0) AS paid_over, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.restore'), 0) AS restored,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'advance.vat'), 0) AS advance_vat, COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('advance.customer', 'advance.supplier')), 0) AS taken,
         COALESCE(SUM(CASE WHEN "kind" LIKE 'receipt.%' THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" LIKE 'receipt.%' OR "kind" LIKE 'payment.%'), 0) AS came
    INTO v_fact FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'supplier'), 0) AS supplier,
         COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'customer'), 0) AS customer, COUNT(*) AS lines,
         COALESCE(SUM("amount") FILTER (WHERE "debtKind" = 'advance'), 0) AS advance,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'customer' AND "debtKind" = 'debt'), 0) AS customer_debt, COALESCE(SUM("amount") FILTER (WHERE "side" = 'customer' AND "debtKind" = 'advance'), 0) AS customer_advance,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'supplier' AND "debtKind" = 'debt'), 0) AS supplier_debt, COALESCE(SUM("amount") FILTER (WHERE "side" = 'supplier' AND "debtKind" = 'advance'), 0) AS supplier_advance
    INTO v_owed FROM public."erp_settlements" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END), 0) AS came, COUNT(*) AS lines
    INTO v_cash FROM public."erp_cash_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM("amount") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought, COALESCE(SUM("vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due_vat,
         COALESCE(SUM("amount" + "vat") FILTER (WHERE "side" = 'sale' AND "event" = 'paid'), 0) AS paid_by_customer, COALESCE(SUM("amount" + "vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'settled'), 0) AS paid_to_supplier,
         COALESCE(SUM("vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'recognized'), 0) AS offset_vat, COUNT(*) FILTER (WHERE "side" = 'purchase' AND "event" = 'recognized') AS offsets, COUNT(*) AS lines,
         COALESCE(SUM("vat") FILTER (WHERE "event" = 'written'), 0) AS lost_vat, COUNT(*) FILTER (WHERE "event" = 'written') AS lost_vats,
         COUNT(*) FILTER (WHERE "event" IN ('paid', 'settled')) AS paid_lines, COUNT(*) FILTER (WHERE "event" = 'recognized') AS due_lines
    INTO v_vat FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  -- A return and a correction (rules V-01a, V-04, B-475): the debt of the invoice falls by what was not paid, and the rest stands on the document
  -- itself — our debt to the buyer, our claim, an advance; what was paid moves with it, and the VAT that was charged is so much less.
  IF v_fact.returned > 0 THEN
    IF v_fact.came <> 0 OR v_cash.lines > 0 OR v_fact.taken <> 0 OR v_fact.adjusted > 0 OR v_fact.offsets > 0 OR v_fact.due <> 0 OR v_vat.due_vat <> 0 OR v_vat.paid_by_customer <> 0 OR v_vat.paid_to_supplier <> 0
       OR v_owed.customer <> v_fact.revenue + v_fact.back_vat OR v_owed.customer_advance <> -v_fact.owed_back OR v_vat.sold + v_vat.sold_vat <> v_owed.customer OR v_vat.sold_vat <> v_fact.back_vat + v_fact.back_vat_cost
       OR v_owed.supplier <> v_vat.bought + v_vat.bought_vat OR v_vat.bought <> v_fact.goods - v_fact.claimed OR v_vat.bought_vat <> v_fact.goods_vat - v_fact.claimed_vat
       OR v_owed.supplier_debt <> v_fact.goods + v_fact.goods_vat + v_fact.paid_over - v_fact.debt_down OR v_vat.offset_vat <> -v_fact.restored THEN
      RAISE EXCEPTION 'The books of the return of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- «Списание НДС»: the VAT that will not be taken leaves the register for the costs, and nothing else moves (rule P-14a).
  IF v_fact.lost_vats > 0 OR v_vat.lost_vats > 0 THEN
    IF v_fact.lost_vat <> v_vat.lost_vat OR v_fact.lost_vats <> v_fact.lines OR v_vat.lost_vats <> v_vat.lines OR v_owed.lines > 0 OR v_cash.lines > 0 THEN
      RAISE EXCEPTION 'The VAT written off by posting % does not agree with its entries', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- «Взаимозачет НДС»: the register loses what the entries take, and nothing else moves (rules P-05, P-07); no other document takes from it.
  IF v_fact.offsets > 0 OR v_vat.offsets > 0 THEN
    IF v_fact.offset_vat <> v_vat.offset_vat OR v_fact.offsets <> v_fact.lines OR v_vat.offsets <> v_vat.lines OR v_owed.lines > 0 OR v_cash.lines > 0 THEN
      RAISE EXCEPTION 'The VAT offset of posting % does not agree with its entries', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  IF v_cash.lines > 0 THEN
    -- Paid to a supplier, the debt falls or the advance grows by what left; received from a customer, by what came.
    IF v_fact.came <> v_cash.came OR v_owed.lines > 0 AND v_owed.supplier - v_owed.customer <> v_cash.came OR v_fact.goods <> 0 OR v_fact.goods_vat <> 0 OR v_fact.revenue <> 0 OR v_fact.revenue_vat <> 0 THEN
      RAISE EXCEPTION 'The money of posting % does not agree with its settlements', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    -- What was paid off by cost and by VAT is what was paid off; what went to the budget is what the entries say went there. A payment posted
    -- before this card has neither, and its storno has none either.
    IF v_vat.bought <> 0 OR v_vat.bought_vat <> 0 OR v_vat.sold <> 0 OR v_vat.sold_vat <> 0 OR v_vat.due_lines > 0 AND v_vat.due_vat <> v_fact.due
       OR v_vat.paid_lines > 0 AND (v_vat.paid_by_customer <> -v_owed.customer OR v_vat.paid_to_supplier <> -v_owed.supplier) THEN
      RAISE EXCEPTION 'The VAT of posting % does not agree with its money', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- «Корректировка долга»: the debts and the advances fall by what the entries say, each on its own side; the VAT that was paid moves with them,
  -- a counter debt pays both invoices, and a debt written off is not paid (rules R-05, R-06a).
  IF v_fact.adjusted > 0 THEN
    IF v_fact.adjusted <> v_fact.lines OR v_owed.customer_debt <> -(v_fact.set_in + v_fact.crossed + v_fact.lost) OR v_owed.customer_advance <> -v_fact.set_in
       OR v_owed.supplier_debt <> -(v_fact.set_out + v_fact.crossed) OR v_owed.supplier_advance <> -v_fact.set_out
       OR v_vat.bought <> 0 OR v_vat.sold <> 0 OR v_vat.due_lines > 0 OR v_vat.paid_by_customer <> v_fact.crossed OR v_vat.paid_to_supplier <> v_fact.crossed THEN
      RAISE EXCEPTION 'The debts of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- «Счёт-фактура на аванс» charges the VAT of an advance once more, and does nothing else.
  IF v_fact.due <> 0 THEN
    IF v_fact.due <> v_vat.due_vat OR v_owed.lines > 0 OR v_vat.sold <> 0 OR v_vat.bought <> 0 OR v_fact.goods <> 0 OR v_fact.revenue <> 0 OR v_fact.taken <> 0 THEN
      RAISE EXCEPTION 'The VAT of posting % does not agree with its money', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
  -- An invoice (cards 024–026) and the advance it takes (card 035): what it took from the advances is what its debt fell by; the VAT of the advance
  -- it brings back makes the debt larger, and leaves the invoice the rest of its own — or none, when the advance had more.
  IF v_fact.came <> 0 OR v_owed.advance <> -v_fact.taken OR v_owed.supplier <> v_fact.goods + v_fact.goods_vat OR v_vat.bought <> v_fact.goods OR v_vat.bought_vat <> v_fact.goods_vat
     OR v_owed.customer <> v_fact.revenue + (CASE WHEN v_vat.due_vat = 0 THEN v_fact.revenue_vat + v_fact.advance_vat ELSE 0 END)
     OR v_fact.revenue_vat <> (CASE WHEN v_vat.sold_vat >= 0 THEN GREATEST(v_vat.sold_vat - v_fact.advance_vat, 0) ELSE LEAST(v_vat.sold_vat - v_fact.advance_vat, 0) END) OR v_fact.revenue <> v_vat.sold + v_vat.due_vat
     OR (v_vat.due <> 0 OR v_vat.due_vat <> 0) AND (v_vat.due <> v_vat.sold OR v_vat.due_vat <> v_vat.sold_vat) OR v_vat.paid_by_customer <> 0 OR v_vat.paid_to_supplier <> 0 THEN
    RAISE EXCEPTION 'The books of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
  END IF;
  RETURN NULL;
END;
$$;

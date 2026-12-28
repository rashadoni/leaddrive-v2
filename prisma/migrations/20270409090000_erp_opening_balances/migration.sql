-- ERP card 042 (rules A-77, A-77a, A-78, A-79, A-80, A-81, A-83, A-84, A-85, A-86, CH-08): «Помощник ввода остатков» — the day of the opening balances of an
-- organization and the documents «Ввод остатков» of its sections. Goods stay the document they were (card 017).

-- One day for the organization: the last one of a month, for the VAT is counted by whole months.
ALTER TABLE "erp_legal_entities" ADD COLUMN "openingOn" DATE;
ALTER TABLE "erp_legal_entities" ADD CONSTRAINT "erp_legal_entities_opening_check"
  CHECK ("openingOn" IS NULL OR "openingOn" = (date_trunc('month', "openingOn"::timestamp) + interval '1 month - 1 day')::date);

-- «Ввод остатков» of a section ("opening_balance", the section in "operation"), dated the last second of that day; and «Документ расчётов с контрагентом»
-- ("settlement"), the card the program makes for each row: later payments and invoices name it.
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check" CHECK (
  CASE WHEN "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out') THEN COALESCE("operation" ~ '^[a-z_]{1,40}$', false)
       WHEN "kind" = 'operation' THEN "operation" IS NULL OR "operation" IN ('manual', 'reversal')
       WHEN "kind" = 'debt_adjustment' THEN COALESCE("operation" IN ('customer_advances', 'supplier_advances', 'debts', 'writeoff'), false)
       WHEN "kind" = 'opening_balance' THEN COALESCE("operation" IN ('suppliers', 'customers', 'vat', 'advances_vat', 'sales_vat', 'money', 'budget'), false)
       WHEN "kind" = 'receipt' THEN "operation" IS NULL OR "operation" IN ('goods', 'services')
       ELSE "operation" IS NULL OR "operation" = 'goods' END);
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_purpose_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_purpose_check"
  CHECK (length("purpose") <= 500 AND length("paperNumber") <= 40 AND "amount" >= 0
         AND ("kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out')
              OR "purpose" = '' AND "cashFlowItemId" IS NULL AND ("amount" = 0 OR "kind" IN ('advance_invoice', 'settlement', 'opening_balance')) AND ("paperNumber" = '' AND "paperDate" IS NULL OR "kind" = 'settlement')));
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_invoice_kind_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_invoice_kind_check" CHECK ("invoiceId" IS NULL OR "kind" IN ('sale', 'bank_in', 'cash_in', 'settlement'));
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_takes_payment_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_takes_payment_check" CHECK ("takesPaymentId" IS NULL OR "kind" IN ('bank_in', 'cash_in', 'settlement'));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_opening_check"
  CHECK (CASE "kind" WHEN 'opening_balance' THEN "counterpartyId" IS NULL AND "contractId" IS NULL AND "date" = date_trunc('month', "date") + interval '1 month - 1 second'
                     WHEN 'settlement' THEN "basedOnId" IS NOT NULL AND ("state" <> 'posted' OR "counterpartyId" IS NOT NULL AND "contractId" IS NOT NULL) ELSE true END);
-- One document of a section, however many times its button is pressed.
CREATE UNIQUE INDEX "erp_documents_opening_key" ON "erp_documents"("organizationId", "legalEntityId", "operation") WHERE "kind" = 'opening_balance' AND "state" <> 'marked';

-- The table of the document: each section fills its own columns (rules A-79, A-81, A-83, A-84, A-85). "amount" — the balance, of the VAT «без НДС».
CREATE TABLE "erp_opening_lines" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "settlementDocumentId" TEXT,
    "debtKind" TEXT,
    "counterpartyId" TEXT,
    "contractId" TEXT,
    "paperNumber" TEXT NOT NULL DEFAULT '',
    "paperDate" DATE,
    "vatKind" TEXT,
    "includesVat" BOOLEAN NOT NULL DEFAULT false,
    "wholeVat" BOOLEAN NOT NULL DEFAULT false,
    "itemKind" TEXT,
    "vatAccount" TEXT,
    "vatRate" TEXT,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vat" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "place" TEXT,
    "bankAccountId" TEXT,
    "budgetKind" TEXT,
    "takesPaymentId" TEXT,

    CONSTRAINT "erp_opening_lines_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_opening_lines_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_opening_lines_sum_check" CHECK ("amount" >= 0 AND "vat" >= 0),
    CONSTRAINT "erp_opening_lines_debt_check" CHECK ("debtKind" IS NULL OR "debtKind" IN ('debt', 'advance')),
    CONSTRAINT "erp_opening_lines_vat_check" CHECK (("vatKind" IS NULL OR "vatKind" IN ('vat18', 'vat0', 'exempt')) AND NOT ("includesVat" AND "wholeVat")),
    CONSTRAINT "erp_opening_lines_place_check" CHECK (COALESCE("place" IN ('cash', 'bank', 'owed', 'overpaid'), true) AND ("bankAccountId" IS NOT NULL) = COALESCE("place" = 'bank', false)),
    CONSTRAINT "erp_opening_lines_budget_check" CHECK (COALESCE("budgetKind" IN ('tax', 'interest', 'fine'), true)),
    CONSTRAINT "erp_opening_lines_paper_check" CHECK (length("paperNumber") <= 40)
);
ALTER TABLE "erp_opening_lines" ADD CONSTRAINT "erp_opening_lines_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_opening_lines" ADD CONSTRAINT "erp_opening_lines_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_opening_lines" ADD CONSTRAINT "erp_opening_lines_settlement_fkey"
  FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE INDEX "erp_opening_lines_settlement_idx" ON "erp_opening_lines" ("organizationId", "settlementDocumentId");

ALTER TABLE "erp_opening_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_opening_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_opening_lines"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

-- The balances against «Вспомогательный счёт» 000; the VAT an invoice of those days still has to be taken is an event of its own in the register.
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check"
  CHECK ("kind" IN ('purchase.goods', 'purchase.service', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods',
                    'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense',
                    'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset',
                    'advance.customer', 'advance.supplier', 'advance.vat', 'adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'adjust.writeoff',
                    'return.vat', 'return.vatExpense', 'return.owed', 'return.cost', 'return.supplierVat', 'return.difference', 'return.debt', 'return.advance', 'return.restore', 'vat.restore', 'vat.writeoff',
                    'opening.supplier', 'opening.supplierAdvance', 'opening.customer', 'opening.customerAdvance', 'opening.inputVat', 'opening.splitVat', 'opening.money', 'opening.budget', 'opening.budgetOver'));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check"
  CHECK ("account" = '' AND "costItemId" = ''
         OR "kind" IN ('sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'vat.restore', 'vat.writeoff', 'purchase.service', 'adjust.writeoff')
         OR "kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%' OR "kind" LIKE 'return.%' OR "kind" IN ('opening.inputVat', 'opening.splitVat', 'opening.budget', 'opening.budgetOver'));
-- "placeAccount": of money the account of our place, of a write-off «Счёт НДС» the document names, of an offset the account its opening balance names.
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_place_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_place_check"
  CHECK (("placeId" <> '') = ("kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%' OR "kind" IN ('transfer.money', 'opening.money'))
         AND ("otherPlaceId" <> '') = ("kind" = 'transfer.money') AND ("placeAccount" = '' OR "placeId" <> '' OR "kind" IN ('vat.writeoff', 'vat.offset', 'vat.restore')) AND ("kind" <> 'vat.writeoff' OR "placeAccount" <> ''));
ALTER TABLE "erp_vat_events" DROP CONSTRAINT "erp_vat_events_event_check";
ALTER TABLE "erp_vat_events" ADD CONSTRAINT "erp_vat_events_event_check"
  CHECK ("event" IN ('charged', 'paid', 'recognized') OR "event" IN ('settled', 'written', 'claimed') AND "side" = 'purchase');

-- The entries of the open days: as before, with the opening balances.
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
           WHEN 'opening' THEN '000'
           -- An offset has two sides of settlements: each by the rules of the day.
           WHEN 'customer' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day)
           -- «Претензии поставщикам»: the program's own account, as it stands in the form of a return (rule V-04).
           WHEN 'claim' THEN '177.02.1'
           WHEN 'saleVat' THEN public.acc_account_for(p_org, 'saleVat', c."legalEntityId", c.item_kind, c.day)
           WHEN 'inputVat' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day))
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.debit_role, c."legalEntityId", '', c.day)) END,
         CASE WHEN c."kind" = 'adjust.writeoff' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day) ELSE CASE r.credit_role
           WHEN 'money' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day))
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'returnVat' THEN NULLIF(c."account", '')
           WHEN 'opening' THEN '000'
           -- «Списание НДС»: «Счёт НДС» is the document's own, as «Счёт дебета» is (rules P-14, P-14a).
           WHEN 'ownVat' THEN NULLIF(c."placeAccount", '')
           WHEN 'ownIncome' THEN NULLIF(c."account", '')
           WHEN 'claim' THEN '177.02.1'
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           -- «Зачёт НДС» takes the VAT off the account the invoice put it on: by its goods and the rules of its own day (rules P-05, P-08).
           WHEN 'inputVat' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day))
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.credit_role, c."legalEntityId", '', c.day)) END END,
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId", c."otherContractId", c."otherDocumentId"
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", CASE WHEN f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') THEN COALESCE(p."erpKind", 'goods') ELSE '' END AS item_kind, SUM(f."amount") AS amount
            FROM public."erp_facts" f LEFT JOIN public."products" p ON f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') AND p."organizationId" = f."organizationId" AND p."id" = f."itemId"
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%' OR f."kind" LIKE 'return.%' AND f."kind" <> 'return.cost' OR f."kind" LIKE 'opening.%' AND f."kind" <> 'opening.goods')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'), ('vat.offset', 'budgetVat', 'inputVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                 ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer'),
                 ('return.vat', 'customer', 'returnVat'), ('return.vatExpense', 'saleVat', 'returnVat'), ('return.owed', 'advanceIn', 'customer'), ('return.supplierVat', 'claim', 'returnVat'), ('return.difference', 'claim', 'ownIncome'),
                 ('return.debt', 'supplier', 'claim'), ('return.advance', 'advanceOut', 'supplier'), ('return.restore', 'inputVat', 'budgetVat'), ('vat.restore', 'inputVat', 'budgetVat'), ('vat.writeoff', 'counter', 'ownVat'),
                 ('opening.supplier', 'opening', 'supplier'), ('opening.supplierAdvance', 'advanceOut', 'opening'), ('opening.customer', 'customer', 'opening'), ('opening.customerAdvance', 'opening', 'advanceIn'),
                 ('opening.inputVat', 'counter', 'opening'), ('opening.splitVat', 'counter', 'opening'), ('opening.money', 'money', 'opening'), ('opening.budget', 'opening', 'budgetVat'), ('opening.budgetOver', 'budgetVat', 'opening')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$$;

-- The books of a posting agree: as before, with the opening balances.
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
         COUNT(*) FILTER (WHERE "kind" LIKE 'opening.%' AND "kind" <> 'opening.goods') AS opened, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'opening.supplier'), 0) AS open_debt_out, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'opening.supplierAdvance'), 0) AS open_advance_out,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'opening.customer'), 0) AS open_debt_in, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'opening.customerAdvance'), 0) AS open_advance_in,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'opening.money'), 0) AS open_money, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'opening.inputVat'), 0) AS open_vat,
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
         COALESCE(SUM("vat") FILTER (WHERE "event" = 'claimed'), 0) AS claimed_vat, COALESCE(SUM("vat") FILTER (WHERE "event" = 'written'), 0) AS lost_vat, COUNT(*) FILTER (WHERE "event" = 'written') AS lost_vats,
         COUNT(*) FILTER (WHERE "event" IN ('paid', 'settled')) AS paid_lines, COUNT(*) FILTER (WHERE "event" = 'recognized') AS due_lines
    INTO v_vat FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  -- «Ввод остатков» (rules A-79, A-83, A-85, A-86): each book has what the entries against 000 say, and nothing else moves with them.
  IF v_fact.opened > 0 OR v_vat.claimed_vat <> 0 THEN
    IF v_fact.opened <> v_fact.lines OR v_owed.supplier_debt <> v_fact.open_debt_out OR v_owed.supplier_advance <> v_fact.open_advance_out OR v_owed.customer_debt <> v_fact.open_debt_in OR v_owed.customer_advance <> v_fact.open_advance_in
       OR v_cash.came <> v_fact.open_money OR v_vat.bought + v_vat.bought_vat <> v_fact.open_debt_out OR v_vat.sold + v_vat.sold_vat <> v_fact.open_debt_in OR v_vat.paid_by_customer <> v_fact.open_advance_in
       OR v_vat.paid_to_supplier <> v_fact.open_advance_out OR v_vat.claimed_vat <> v_fact.open_vat OR v_vat.due_lines > 0 THEN
      RAISE EXCEPTION 'The opening balances of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
    END IF;
    RETURN NULL;
  END IF;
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

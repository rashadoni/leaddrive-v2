-- ERP card 039 (rules P-03–P-12, I-01, I-06, I-07, A-68): «Взаимозачет НДС» — one document of an organization a month, whose lines are the supplier's
-- invoices with the VAT that was paid and is not taken yet.

-- «Дата остатков», and the number of this document: eleven digits and no prefix.
ALTER TABLE "erp_documents" ADD COLUMN "balancesOn" DATE;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_vat_offset_check"
  CHECK (CASE WHEN "kind" = 'vat_offset' THEN "balancesOn" IS NOT NULL AND "counterpartyId" IS NULL AND "contractId" IS NULL AND "date" = date_trunc('month', "date") + interval '1 month' - interval '12 hours'
              ELSE "balancesOn" IS NULL END);
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_number_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_number_check"
  CHECK (CASE WHEN "kind" = 'vat_offset' THEN "number" ~ '^[0-9]{11}$' ELSE "number" ~ '^.{2}00-[0-9]{6}$' END);
-- Its date is always the last day of the month at noon, so one date is one month.
CREATE UNIQUE INDEX "erp_documents_vat_offset_key" ON "erp_documents" ("organizationId", "legalEntityId", "date") WHERE "kind" = 'vat_offset' AND "state" <> 'marked';

-- The table of the document, as it was filled or written by hand. The supplier, the contract, «Номер Вх.» and «Дата вх.» are the invoice's own.
CREATE TABLE "erp_vat_offset_lines" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "settlementDocumentId" TEXT NOT NULL,
    "charged" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "chargedVat" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paid" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidVat" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,

    CONSTRAINT "erp_vat_offset_lines_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_vat_offset_lines_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_vat_offset_lines_amount_check" CHECK ("amount" >= 0)
);
ALTER TABLE "erp_vat_offset_lines" ADD CONSTRAINT "erp_vat_offset_lines_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_vat_offset_lines" ADD CONSTRAINT "erp_vat_offset_lines_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_vat_offset_lines" ADD CONSTRAINT "erp_vat_offset_lines_settlement_fkey"
  FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "erp_vat_offset_lines_once_key" ON "erp_vat_offset_lines" ("organizationId", "documentId", "settlementDocumentId");
CREATE INDEX "erp_vat_offset_lines_settlement_idx" ON "erp_vat_offset_lines" ("organizationId", "settlementDocumentId");

ALTER TABLE "erp_vat_offset_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_vat_offset_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_vat_offset_lines"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

-- «Зачёт НДС»: Дт 521.02 Кт the account the VAT of the invoice waits on.
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check"
  CHECK ("kind" IN ('purchase.goods', 'purchase.service', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods',
                    'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense',
                    'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset',
                    'advance.customer', 'advance.supplier', 'advance.vat', 'adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'adjust.writeoff'));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check"
  CHECK ("account" = '' AND "costItemId" = ''
         OR "kind" IN ('sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'purchase.service', 'adjust.writeoff')
         OR "kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%');

-- The entries of the open days: as before, with the offset of the VAT.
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
    ('writeoff.cost', 'ownCost', 'stock', false, true, 'debit'), ('requisition.cost', 'ownCost', 'stock', false, true, 'debit')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate",
           COALESCE(p."erpKind", 'goods') AS item_kind, SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date), f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", p."erpKind"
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
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate", '', '', '', '', '', '', ''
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
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.debit_role, c."legalEntityId", '', c.day)) END,
         CASE WHEN c."kind" = 'adjust.writeoff' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day) ELSE CASE r.credit_role
           WHEN 'money' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day))
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           -- «Зачёт НДС» takes the VAT off the account the invoice put it on: by its goods and the rules of its own day (rules P-05, P-08).
           WHEN 'inputVat' THEN public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day)
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.credit_role, c."legalEntityId", '', c.day)) END END,
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId", c."otherContractId", c."otherDocumentId"
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", CASE WHEN f."kind" = 'vat.offset' THEN COALESCE(p."erpKind", 'goods') ELSE '' END AS item_kind, SUM(f."amount") AS amount
            FROM public."erp_facts" f LEFT JOIN public."products" p ON f."kind" = 'vat.offset' AND p."organizationId" = f."organizationId" AND p."id" = f."itemId"
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'), ('vat.offset', 'budgetVat', 'inputVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                 ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$$;

-- What a posting owes and is owed: as before; an offset moves nothing but the VAT.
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
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'vat.offset'), 0) AS offset_vat, COUNT(*) FILTER (WHERE "kind" = 'vat.offset') AS offsets,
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
         COUNT(*) FILTER (WHERE "event" IN ('paid', 'settled')) AS paid_lines, COUNT(*) FILTER (WHERE "event" = 'recognized') AS due_lines
    INTO v_vat FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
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

-- ERP card 035 (rules R-02–R-04, C-06, C-06a, D-19, D-19a, D-1.10): an invoice takes the advance that stands on its counterparty and contract, and
-- money given back takes the VAT of the advance out of the budget.

-- «Способ зачёта аванса» of «Поступление» and «Реализация»: by itself, by the documents a person names, or not at all.
ALTER TABLE "erp_documents" ADD COLUMN "advanceMode" TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_advance_mode_check"
  CHECK ("advanceMode" = 'auto' OR "advanceMode" IN ('document', 'none') AND "kind" IN ('receipt', 'sale'));

-- «По документу»: which advances an invoice takes and how much of each.
CREATE TABLE "erp_document_advances" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "advanceDocumentId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "erp_document_advances_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_document_advances_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_document_advances_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "erp_document_advances_other_check" CHECK ("advanceDocumentId" <> "documentId")
);
ALTER TABLE "erp_document_advances" ADD CONSTRAINT "erp_document_advances_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_document_advances" ADD CONSTRAINT "erp_document_advances_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_document_advances" ADD CONSTRAINT "erp_document_advances_advance_fkey"
  FOREIGN KEY ("organizationId", "advanceDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE UNIQUE INDEX "erp_document_advances_once_key" ON "erp_document_advances" ("organizationId", "documentId", "advanceDocumentId");
CREATE INDEX "erp_document_advances_advance_idx" ON "erp_document_advances" ("organizationId", "advanceDocumentId");

ALTER TABLE "erp_document_advances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_document_advances" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_document_advances"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

-- «Счёт-фактура на аванс» (rule C-06b): made from the payment that became an advance, one for each. It has a sum and none of the words of a payment.
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_purpose_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_purpose_check"
  CHECK (length("purpose") <= 500 AND length("paperNumber") <= 40 AND "amount" >= 0
         AND ("purpose" = '' AND "cashFlowItemId" IS NULL AND ("amount" = 0 OR "kind" = 'advance_invoice') AND "paperNumber" = '' AND "paperDate" IS NULL
              OR "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out')));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_advance_invoice_check"
  CHECK ("kind" <> 'advance_invoice' OR "basedOnId" IS NOT NULL AND "counterpartyId" IS NOT NULL AND "amount" > 0);
CREATE UNIQUE INDEX "erp_documents_advance_invoice_key" ON "erp_documents" ("organizationId", "basedOnId") WHERE "kind" = 'advance_invoice' AND "state" <> 'marked';

ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check"
  CHECK ("kind" IN ( 'purchase.goods', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods',
                    'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense',
                    'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back',
                    'advance.customer', 'advance.supplier', 'advance.vat'));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check"
  CHECK ("account" = '' AND "costItemId" = ''
         OR "kind" IN ('sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back') OR "kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%');

-- An invoice takes from the advances in its own ordinary posting, money given back takes from what was paid.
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
     AND NOT (TG_TABLE_NAME = 'erp_settlements' AND head.document_kind IN ('bank_in', 'bank_out', 'cash_in', 'cash_out', 'receipt', 'sale'))
     AND NOT (TG_TABLE_NAME = 'erp_vat_events' AND to_jsonb(NEW) ->> 'event' <> 'charged' AND head.document_kind IN ('bank_out', 'cash_out', 'bank_in', 'cash_in', 'receipt')) THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- The entries of the open days: as before, with the advance an invoice takes, the VAT of that advance and the VAT that comes back out of
-- the budget with the money.
CREATE OR REPLACE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "kind" TEXT, "itemId" TEXT, "itemKind" TEXT, "amount" NUMERIC, "quantity" NUMERIC,
               "debitRole" TEXT, "creditRole" TEXT, "debit" TEXT, "credit" TEXT, "layerId" TEXT, "costItemId" TEXT, "vatRate" TEXT,
               "placeId" TEXT, "otherPlaceId" TEXT, "contractId" TEXT, "settlementDocumentId" TEXT, "cashFlowItemId" TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH roles(kind, debit_role, credit_role, debit_of_goods, credit_of_goods, own_side) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', true, false, ''), ('purchase.vat', 'inputVat', 'supplier', true, false, ''),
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
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate", '', '', '', '', ''
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact.day AND account.kind = fact."kind" AND account.own = fact."account"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
  UNION ALL
  SELECT c."documentId", c."legalEntityId", c."date"::timestamp, c."kind", NULL, '', c.amount, NULL, r.debit_role, r.credit_role,
         CASE r.debit_role
           WHEN 'money' THEN CASE WHEN c."kind" = 'transfer.money' THEN COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."otherPlaceId", c.day))
                                  ELSE COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day)) END
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           -- An offset has two sides of settlements: each by the rules of the day.
           WHEN 'customer' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day)
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.debit_role, c."legalEntityId", '', c.day)) END,
         CASE r.credit_role
           WHEN 'money' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day))
           WHEN 'counter' THEN NULLIF(c."account", '')
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.credit_role, c."legalEntityId", '', c.day)) END,
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId"
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", SUM(f."amount") AS amount
            FROM public."erp_facts" f
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$$;

-- What a posting owes and is owed. Of money — as before; what comes back out of the budget is taken off what went there.
CREATE OR REPLACE FUNCTION erp_posting_money_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fact RECORD; v_owed RECORD; v_vat RECORD; v_cash RECORD;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.goods'), 0) AS goods, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.vat'), 0) AS goods_vat,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.revenue'), 0) AS revenue, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.vat'), 0) AS revenue_vat,
         COALESCE(SUM(CASE "kind" WHEN 'vat.due' THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" IN ('vat.due', 'vat.back')), 0) AS due,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'advance.vat'), 0) AS advance_vat, COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('advance.customer', 'advance.supplier')), 0) AS taken,
         COALESCE(SUM(CASE WHEN "kind" LIKE 'receipt.%' THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" LIKE 'receipt.%' OR "kind" LIKE 'payment.%'), 0) AS came
    INTO v_fact FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'supplier'), 0) AS supplier,
         COALESCE(SUM(CASE "debtKind" WHEN 'debt' THEN "amount" ELSE -"amount" END) FILTER (WHERE "side" = 'customer'), 0) AS customer, COUNT(*) AS lines,
         COALESCE(SUM("amount") FILTER (WHERE "debtKind" = 'advance'), 0) AS advance
    INTO v_owed FROM public."erp_settlements" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END), 0) AS came, COUNT(*) AS lines
    INTO v_cash FROM public."erp_cash_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM("amount") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought, COALESCE(SUM("vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due_vat,
         COALESCE(SUM("amount" + "vat") FILTER (WHERE "side" = 'sale' AND "event" = 'paid'), 0) AS paid_by_customer, COALESCE(SUM("amount" + "vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'settled'), 0) AS paid_to_supplier,
         COUNT(*) FILTER (WHERE "event" IN ('paid', 'settled')) AS paid_lines, COUNT(*) FILTER (WHERE "event" = 'recognized') AS due_lines
    INTO v_vat FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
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

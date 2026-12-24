-- What a posted document writes to the accounts (ERP card 026; rules C-01, C-01a, C-03, B-443, B-453, B-463, A-86, D-1.9):
-- the revenue and the VAT of a sale, and the entries of the documents that name an account of their own.

SET LOCAL lock_timeout = '10s';

-- «Счёт доходов» of «Оприходование» and «Счёт расходов» of «Списание» stand in the document, as «Счёт затрат» of
-- «Требование-накладная» does. A new «Списание» starts with 731.09 and a new «Требование-накладная» with 721.05; the ones
-- written before the account was kept get it here, as their cards already say it.
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_cost_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_check"
  CHECK (("costAccount" IS NULL OR "kind" IN ('requisition', 'writeoff', 'surplus')) AND ("costItemId" IS NULL OR "kind" IN ('requisition', 'writeoff')));
ALTER TABLE "erp_documents" ADD COLUMN "otherIncomeId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_other_income_check" CHECK ("otherIncomeId" IS NULL OR "kind" = 'surplus');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_other_income_fkey"
  FOREIGN KEY ("organizationId", "otherIncomeId") REFERENCES "erp_other_income_expenses"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- One tenant at a time: the tables have no way around it.
DO $$
DECLARE
  tenant TEXT;
  was TEXT := COALESCE(current_setting('app.org_id', true), '');
BEGIN
  FOR tenant IN SELECT "id" FROM public."organizations" ORDER BY "id" LOOP
    PERFORM set_config('app.org_id', tenant, true);
    UPDATE public."erp_documents" SET "costAccount" = '731.09'
     WHERE "organizationId" = tenant AND "kind" = 'writeoff' AND "costAccount" IS NULL
       AND EXISTS (SELECT 1 FROM public."erp_accounts" a WHERE a."organizationId" = tenant AND a."code" = '731.09');
    UPDATE public."erp_documents" SET "costAccount" = '721.05'
     WHERE "organizationId" = tenant AND "kind" = 'requisition' AND "costAccount" IS NULL AND NOT "costAccountsInLines"
       AND EXISTS (SELECT 1 FROM public."erp_accounts" a WHERE a."organizationId" = tenant AND a."code" = '721.05');
  END LOOP;
  PERFORM set_config('app.org_id', was, true);
END $$;

-- A fact names the account only where the document or the policy of its month says it: such an entry stays what it was
-- until the document is posted again (rule A-16). The rest is asked of the rules of accounts at every reading.
ALTER TABLE "erp_facts" ADD COLUMN "account" TEXT NOT NULL DEFAULT '', ADD COLUMN "vatRate" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_facts" ALTER COLUMN "costItemId" TYPE TEXT USING COALESCE("costItemId", '');
ALTER TABLE "erp_facts" ALTER COLUMN "costItemId" SET DEFAULT '';
ALTER TABLE "erp_facts" ALTER COLUMN "costItemId" SET NOT NULL;
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check" CHECK ("kind" IN (
  'purchase.goods', 'purchase.vat', 'sale.cost', 'transfer.goods',
  'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods'));
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check" CHECK (
  ("account" = '' AND "costItemId" = '') OR "kind" IN ('sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods'));

-- When the transaction ends, the debt and the VAT of a posting are what its facts say. A sale's customer owes the invoice
-- once, VAT and all; its revenue stands with VAT when the VAT is not split off, and then it is recognized the same day.
CREATE OR REPLACE FUNCTION erp_posting_money_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fact RECORD; v_owed RECORD; v_vat RECORD;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.goods'), 0) AS goods, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.vat'), 0) AS goods_vat,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.revenue'), 0) AS revenue, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'sale.vat'), 0) AS revenue_vat
    INTO v_fact FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM("amount") FILTER (WHERE "side" = 'supplier'), 0) AS supplier, COALESCE(SUM("amount") FILTER (WHERE "side" = 'customer'), 0) AS customer
    INTO v_owed FROM public."erp_settlements" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "debtKind" = 'debt';
  SELECT COALESCE(SUM("amount") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought, COALESCE(SUM("vat") FILTER (WHERE "side" = 'purchase' AND "event" = 'charged'), 0) AS bought_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'charged'), 0) AS sold_vat,
         COALESCE(SUM("amount") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due, COALESCE(SUM("vat") FILTER (WHERE "side" = 'sale' AND "event" = 'recognized'), 0) AS due_vat
    INTO v_vat FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF v_owed.supplier <> v_fact.goods + v_fact.goods_vat OR v_vat.bought <> v_fact.goods OR v_vat.bought_vat <> v_fact.goods_vat
     OR v_owed.customer <> v_vat.sold + v_vat.sold_vat OR v_fact.revenue_vat <> v_vat.sold_vat OR v_fact.revenue <> v_vat.sold + v_vat.due_vat
     OR (v_vat.due <> 0 OR v_vat.due_vat <> 0) AND (v_vat.due <> v_vat.sold OR v_vat.due_vat <> v_vat.sold_vat) THEN
    RAISE EXCEPTION 'The books of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
  END IF;
  RETURN NULL;
END;
$$;

-- The value of a posting and its facts, now of every document that moves goods. A document posted while the four named
-- last wrote no facts has none to take back: the storno of its value alone passes.
CREATE OR REPLACE FUNCTION erp_posting_value_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_kind TEXT;
  v_in numeric; v_out numeric; v_goods numeric; v_cost numeric; v_facts bigint;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('purchase.goods', 'surplus.goods', 'opening.goods')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost')), 0),
         COUNT(*) FILTER (WHERE "kind" IN ('surplus.goods', 'opening.goods', 'writeoff.cost', 'requisition.cost'))
    INTO v_goods, v_cost, v_facts FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF NOT EXISTS (SELECT 1 FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id") THEN
    IF EXISTS (SELECT 1 FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost')) THEN
      RAISE EXCEPTION 'The cost of posting % left no batch', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
    END IF;
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM (
      SELECT "legalEntityId", "itemId", CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END AS quantity FROM public."wh_stock_moves" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id"
      UNION ALL
      SELECT "legalEntityId", "itemId", CASE "direction" WHEN 'in' THEN -"quantity" ELSE "quantity" END FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id"
    ) both_books GROUP BY "legalEntityId", "itemId" HAVING SUM(quantity) <> 0
  ) THEN
    RAISE EXCEPTION 'The value of posting % moves other goods than its warehouses', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  SELECT "kind" INTO v_kind FROM public."erp_documents" WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."documentId";
  IF NEW."kind" = 'storno' AND v_facts = 0 AND v_kind IN ('surplus', 'opening', 'writeoff', 'requisition') THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM("amount") FILTER (WHERE "direction" = 'in'), 0), COALESCE(SUM("amount") FILTER (WHERE "direction" = 'out'), 0)
    INTO v_in, v_out FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF (v_kind IN ('receipt', 'surplus', 'opening') AND v_in <> v_goods) OR (v_kind IN ('sale', 'transfer', 'writeoff', 'requisition') AND v_out <> v_cost)
     OR (v_kind = 'transfer' AND v_in <> v_out) THEN
    RAISE EXCEPTION 'The value of posting % does not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  RETURN NULL;
END;
$$;

-- «Счёт НДС для раздельного расчёта» of the policy a day falls under (rule A-22): asked when the sale was posted before
-- the account was written there.
CREATE FUNCTION acc_split_vat_account(p_org TEXT, p_legal_entity TEXT, p_day DATE) RETURNS TEXT
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT "vatAccount" FROM public."erp_accounting_policies"
   WHERE "organizationId" = p_org AND "legalEntityId" = p_legal_entity AND "validFrom" <= p_day ORDER BY "validFrom" DESC LIMIT 1
$$;

-- The entries of the open days. `own_side` — the side whose account the fact itself names; none named — the row waits, as
-- one the rules know nothing for (rule D-1.9). Three more columns, so the function is made anew; its readers ask by name.
DROP FUNCTION acc_reflection(TEXT, DATE, DATE, TEXT);
CREATE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "kind" TEXT, "itemId" TEXT, "itemKind" TEXT, "amount" NUMERIC, "quantity" NUMERIC,
               "debitRole" TEXT, "creditRole" TEXT, "debit" TEXT, "credit" TEXT, "layerId" TEXT, "costItemId" TEXT, "vatRate" TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH roles(kind, debit_role, credit_role, debit_of_goods, credit_of_goods, own_side) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', true, false, ''), ('purchase.vat', 'inputVat', 'supplier', true, false, ''),
    ('sale.cost', 'expense', 'stock', true, true, ''), ('transfer.goods', 'stock', 'stock', true, true, ''),
    ('sale.revenue', 'customer', 'income', false, true, ''), ('sale.vat', 'customer', 'splitVat', false, false, 'credit'),
    ('surplus.goods', 'stock', 'ownIncome', true, false, 'credit'), ('opening.goods', 'stock', 'opening', true, false, 'credit'),
    ('writeoff.cost', 'ownCost', 'stock', false, true, 'debit'), ('requisition.cost', 'ownCost', 'stock', false, true, 'debit')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", COALESCE(p."erpKind", 'goods') AS item_kind,
           SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", p."erpKind"
    HAVING SUM(f."amount") <> 0 OR COALESCE(SUM(f."quantity"), 0) <> 0
  ),
  side AS (
    SELECT DISTINCT fact."legalEntityId" AS entity, fact.item_kind, fact."date"::date AS day, fact."account" AS own, r.*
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
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate"
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact."date"::date AND account.kind = fact."kind" AND account.own = fact."account"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
$$;

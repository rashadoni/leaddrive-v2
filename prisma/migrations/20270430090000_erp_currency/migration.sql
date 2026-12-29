-- ERP card 047j (rules D-13.1–D-13.9): foreign currency — the rates of the Central Bank, a contract and a bank account in currency, what we owe and what we have in it, the
-- difference a new rate makes, and currency bought and sold.

-- 1. The rate of a day for one unit, in manats: as the bank published it, or as a person wrote it.
CREATE TABLE "erp_currency_rates" (
    "organizationId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'bank',
    "authorId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_currency_rates_pkey" PRIMARY KEY ("organizationId", "currency", "day"),
    CONSTRAINT "erp_currency_rates_check" CHECK ("currency" ~ '^[A-Z]{3}$' AND "currency" <> 'AZN' AND "rate" > 0 AND "source" IN ('bank', 'hand')),
    CONSTRAINT "erp_currency_rates_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE public."erp_currency_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."erp_currency_rates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public."erp_currency_rates" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- 2. A contract has its currency, a document — its own and the rate it stands at; a line keeps what was typed in currency, its manats follow from the rate.
ALTER TABLE "erp_contracts" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'AZN';
ALTER TABLE "erp_contracts" ADD CONSTRAINT "erp_contracts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$' AND ("currency" = 'AZN' OR "kind" = 'supplier' AND NOT "without"));
ALTER TABLE "erp_documents" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'AZN';
ALTER TABLE "erp_documents" ADD COLUMN "rate" DECIMAL(18,6) NOT NULL DEFAULT 1;
ALTER TABLE "erp_documents" ADD COLUMN "rateByHand" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD COLUMN "currencyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_currency_check" CHECK (
  "currency" ~ '^[A-Z]{3}$' AND "rate" > 0 AND "currencyAmount" >= 0
  AND CASE WHEN "currency" = 'AZN' THEN "rate" = 1 AND "currencyAmount" = 0 AND NOT "rateByHand" AND "operation" IS DISTINCT FROM 'currency_buy' AND "operation" IS DISTINCT FROM 'currency_sell' ELSE "kind" IN ('receipt', 'bank_out') END);
ALTER TABLE "erp_document_lines" ADD COLUMN "currencyPrice" DECIMAL(20,6);
ALTER TABLE "erp_document_lines" ADD COLUMN "currencyAmount" DECIMAL(18,2);
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_currency_check" CHECK (("currencyPrice" IS NULL) = ("currencyAmount" IS NULL) AND COALESCE("currencyPrice", 0) >= 0 AND COALESCE("currencyAmount", 0) >= 0 AND ("currencyPrice" IS NULL OR "vatRate" = 'none'));
ALTER TABLE "erp_payment_lines" ADD COLUMN "currencyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "erp_payment_lines" ADD CONSTRAINT "erp_payment_lines_currency_check" CHECK ("currencyAmount" >= 0);

-- 3. The books: every line of money and of debt says its currency and how much of it, '' — manats. A difference of rates moves manats alone.
ALTER TABLE "erp_facts" ADD COLUMN "currency" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_facts" ADD COLUMN "currencyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "erp_settlements" ADD COLUMN "currency" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_settlements" ADD COLUMN "currencyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "erp_cash_entries" ADD COLUMN "currency" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_cash_entries" ADD COLUMN "currencyAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
DO $$
DECLARE book TEXT;
BEGIN
  FOREACH book IN ARRAY ARRAY['erp_facts', 'erp_settlements', 'erp_cash_entries'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK ("currency" = '''' AND "currencyAmount" = 0 OR "currency" ~ ''^[A-Z]{3}$'' AND "currency" <> ''AZN'')', book, book || '_currency_check');
  END LOOP;
END $$;
CREATE INDEX "erp_settlements_currency_idx" ON "erp_settlements"("organizationId", "legalEntityId", "currency") WHERE "currency" <> '';
CREATE INDEX "erp_cash_entries_currency_idx" ON "erp_cash_entries"("organizationId", "legalEntityId", "currency") WHERE "currency" <> '';

ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check" CHECK ((kind = ANY (ARRAY['rate.moneyUp', 'rate.moneyDown', 'rate.debtUp', 'rate.debtDown', 'rate.advanceUp', 'rate.advanceDown', 'exchange.out', 'exchange.in', 'exchange.gain', 'exchange.loss', 'payment.accountable', 'receipt.accountable', 'accountable.goods', 'accountable.vat', 'accountable.vatLost', 'accountable.expense', 'accountable.supplier', 'accountable.supplierAdvance', 'purchase.goods', 'purchase.service', 'purchase.vat', 'sale.cost', 'transfer.goods', 'sale.revenue', 'sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'payment.supplier', 'payment.supplierAdvance', 'payment.customer', 'payment.customerAdvance', 'payment.expense', 'receipt.customer', 'receipt.customerAdvance', 'receipt.supplier', 'receipt.supplierAdvance', 'receipt.income', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'advance.customer', 'advance.supplier', 'advance.vat', 'adjust.advance', 'adjust.advanceOut', 'adjust.debts', 'adjust.writeoff', 'return.vat', 'return.vatExpense', 'return.owed', 'return.cost', 'return.supplierVat', 'return.difference', 'return.debt', 'return.advance', 'return.restore', 'vat.restore', 'vat.writeoff', 'opening.supplier', 'opening.supplierAdvance', 'opening.customer', 'opening.customerAdvance', 'opening.inputVat', 'opening.splitVat', 'opening.money', 'opening.budget', 'opening.budgetOver', 'production.output', 'production.material', 'production.waste', 'asset.taken', 'asset.back', 'asset.opening', 'asset.openingWear', 'asset.wear', 'asset.wearOff', 'asset.rest'])));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_account_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_account_check" CHECK ((((account = '') AND ("costItemId" = '')) OR (kind = ANY (ARRAY['sale.vat', 'surplus.goods', 'writeoff.cost', 'requisition.cost', 'opening.goods', 'transfer.money', 'vat.due', 'vat.back', 'vat.offset', 'vat.restore', 'vat.writeoff', 'purchase.service', 'adjust.writeoff'])) OR (kind ~~ 'payment.%') OR (kind ~~ 'receipt.%') OR (kind ~~ 'return.%') OR (kind ~~ 'production.%') OR (kind ~~ 'asset.%') OR (kind ~~ 'accountable.%') OR (kind ~~ 'exchange.%') OR (kind = ANY (ARRAY['rate.moneyUp', 'rate.moneyDown'])) OR (kind = ANY (ARRAY['opening.inputVat', 'opening.splitVat', 'opening.budget', 'opening.budgetOver']))));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_place_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_place_check"
  CHECK (("placeId" <> '') = ("kind" LIKE 'payment.%' OR "kind" LIKE 'receipt.%' OR "kind" IN ('transfer.money', 'opening.money', 'rate.moneyUp', 'rate.moneyDown', 'exchange.out', 'exchange.in'))
         AND ("otherPlaceId" <> '') = ("kind" = 'transfer.money') AND ("placeAccount" = '' OR "placeId" <> '' OR "kind" IN ('vat.writeoff', 'vat.offset', 'vat.restore') OR "kind" LIKE 'asset.%' OR "kind" LIKE 'accountable.%' OR "kind" LIKE 'rate.%' OR "kind" LIKE 'exchange.%') AND ("kind" <> 'vat.writeoff' OR "placeAccount" <> '')
         AND ("kind" NOT IN ('asset.openingWear', 'asset.wear', 'asset.wearOff', 'asset.rest', 'accountable.expense', 'accountable.supplier', 'accountable.supplierAdvance', 'rate.debtUp', 'rate.debtDown', 'rate.advanceUp', 'rate.advanceDown', 'exchange.gain', 'exchange.loss') OR "placeAccount" <> ''));

-- «Переоценка валюты» is an operation of the month.
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check" CHECK (CASE
  WHEN "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out') THEN COALESCE("operation" ~ '^[a-z_]{1,40}$', false)
  WHEN "kind" = 'operation' THEN "operation" IS NULL OR "operation" IN ('manual', 'reversal')
  WHEN "kind" = 'debt_adjustment' THEN COALESCE("operation" IN ('customer_advances', 'supplier_advances', 'debts', 'writeoff'), false)
  WHEN "kind" = 'opening_balance' THEN COALESCE("operation" IN ('suppliers', 'customers', 'vat', 'advances_vat', 'sales_vat', 'money', 'budget'), false)
  WHEN "kind" = 'month_operation' THEN COALESCE("operation" IN ('cost_adjustment', 'wear', 'rates', 'output_cost'), false)
  WHEN "kind" = 'asset_in' THEN COALESCE("operation" IN ('warehouse', 'owned'), false)
  WHEN "kind" = 'asset_out' THEN COALESCE("operation" IN ('broken', 'lost', 'sold'), false)
  WHEN "kind" = 'receipt' THEN "operation" IS NULL OR "operation" IN ('goods', 'services')
  ELSE "operation" IS NULL OR "operation" = 'goods' END);
ALTER TABLE "erp_month_operations" DROP CONSTRAINT "erp_month_operations_operation_check";
ALTER TABLE "erp_month_operations" ADD CONSTRAINT "erp_month_operations_operation_check" CHECK ("operation" IN ('repost', 'cost_adjustment', 'wear', 'rates', 'output_cost') AND ("operation" = 'repost') = ("documentId" IS NULL));
ALTER TABLE "erp_month_runs" DROP CONSTRAINT "erp_month_runs_month_check";
ALTER TABLE "erp_month_runs" ADD CONSTRAINT "erp_month_runs_month_check"
    CHECK (EXTRACT(DAY FROM "month") = 1 AND ("operation" IS NULL OR "operation" IN ('repost', 'cost_adjustment', 'wear', 'rates', 'output_cost')) AND jsonb_typeof("problems") = 'array');

-- 4. The checks of the books, as before, with the rates.
CREATE OR REPLACE FUNCTION public.erp_money_line_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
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
     AND NOT (TG_TABLE_NAME = 'erp_facts' AND to_jsonb(NEW) ->> 'kind' = 'production.waste')
     AND NOT (TG_TABLE_NAME = 'erp_settlements' AND head.document_kind IN ('bank_in', 'bank_out', 'cash_in', 'cash_out', 'receipt', 'sale', 'debt_adjustment', 'expense_report', 'month_operation'))
     AND NOT (TG_TABLE_NAME = 'erp_vat_events' AND to_jsonb(NEW) ->> 'event' <> 'charged' AND head.document_kind IN ('bank_out', 'cash_out', 'bank_in', 'cash_in', 'receipt', 'debt_adjustment', 'vat_offset', 'expense_report')) THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.erp_posting_money_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_fact RECORD; v_owed RECORD; v_vat RECORD; v_cash RECORD;
  -- What a new rate alone did: to our money, to the debts less the advances, to the advances.
  v_rate RECORD;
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
         COUNT(*) FILTER (WHERE "kind" LIKE 'accountable.%') AS reported, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'accountable.supplier'), 0) AS reported_debt, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'accountable.supplierAdvance'), 0) AS reported_advance,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'accountable.vat'), 0) AS reported_vat, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'accountable.vatLost'), 0) AS reported_lost,
         COUNT(*) FILTER (WHERE "kind" LIKE 'return.%') AS returned, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.vat'), 0) AS back_vat, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.vatExpense'), 0) AS back_vat_cost,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.owed'), 0) AS owed_back, COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('return.cost', 'return.difference')), 0) AS claimed, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.supplierVat'), 0) AS claimed_vat,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.debt'), 0) AS debt_down, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.advance'), 0) AS paid_over, COALESCE(SUM("amount") FILTER (WHERE "kind" = 'return.restore'), 0) AS restored,
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'advance.vat'), 0) AS advance_vat, COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('advance.customer', 'advance.supplier')), 0) AS taken,
         COALESCE(SUM(CASE WHEN "kind" LIKE 'receipt.%' OR "kind" IN ('exchange.in', 'rate.moneyUp') THEN "amount" ELSE -"amount" END) FILTER (WHERE "kind" LIKE 'receipt.%' OR "kind" LIKE 'payment.%' OR "kind" IN ('exchange.in', 'exchange.out', 'rate.moneyUp', 'rate.moneyDown')), 0) AS came
    INTO v_fact FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM(CASE "kind" WHEN 'rate.moneyUp' THEN "amount" WHEN 'rate.moneyDown' THEN -"amount" END), 0) AS money,
         COALESCE(SUM(CASE WHEN "kind" IN ('rate.debtUp', 'rate.advanceDown') THEN "amount" WHEN "kind" IN ('rate.debtDown', 'rate.advanceUp') THEN -"amount" END), 0) AS owed,
         COALESCE(SUM(CASE "kind" WHEN 'rate.advanceUp' THEN "amount" WHEN 'rate.advanceDown' THEN -"amount" END), 0) AS advance,
         COALESCE(SUM(CASE "kind" WHEN 'exchange.in' THEN "amount" WHEN 'exchange.out' THEN -"amount" WHEN 'exchange.gain' THEN -"amount" WHEN 'exchange.loss' THEN "amount" END), 0) AS exchange
    INTO v_rate FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  -- Currency bought or sold: what left one place is what came to the other, and what was gained or lost on the bank's own rate.
  IF v_rate.exchange <> 0 THEN
    RAISE EXCEPTION 'The exchange of posting % does not agree with itself', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
  END IF;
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
  -- «Avans hesabatı» (card 047i): what an employee paid to a supplier is our debt that fell or an advance; the VAT of what was bought through him is never taken, so
  -- the register hears of nothing but the supplier's own invoice; and no money moves — it left when it was given.
  IF v_fact.reported > 0 THEN
    IF v_fact.reported <> v_fact.lines OR v_cash.lines > 0 OR v_fact.reported_vat <> v_fact.reported_lost OR v_owed.supplier_debt <> -v_fact.reported_debt OR v_owed.supplier_advance <> v_fact.reported_advance
       OR v_owed.customer_debt <> 0 OR v_owed.customer_advance <> 0 OR v_vat.bought <> 0 OR v_vat.bought_vat <> 0 OR v_vat.sold <> 0 OR v_vat.due_lines > 0 OR v_vat.paid_by_customer <> 0 OR v_vat.paid_to_supplier <> v_fact.reported_debt + v_fact.reported_advance THEN
      RAISE EXCEPTION 'The books of the report of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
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
    IF v_fact.came <> v_cash.came OR v_owed.lines > 0 AND v_owed.supplier - v_owed.customer - v_rate.owed <> v_cash.came - v_rate.money OR v_fact.goods <> 0 OR v_fact.goods_vat <> 0 OR v_fact.revenue <> 0 OR v_fact.revenue_vat <> 0 THEN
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
  IF v_fact.came <> 0 OR v_owed.advance <> v_rate.advance - v_fact.taken OR v_owed.supplier <> v_fact.goods + v_fact.goods_vat + v_rate.owed OR v_vat.bought <> v_fact.goods OR v_vat.bought_vat <> v_fact.goods_vat
     OR v_owed.customer <> v_fact.revenue + (CASE WHEN v_vat.due_vat = 0 THEN v_fact.revenue_vat + v_fact.advance_vat ELSE 0 END)
     OR v_fact.revenue_vat <> (CASE WHEN v_vat.sold_vat >= 0 THEN GREATEST(v_vat.sold_vat - v_fact.advance_vat, 0) ELSE LEAST(v_vat.sold_vat - v_fact.advance_vat, 0) END) OR v_fact.revenue <> v_vat.sold + v_vat.due_vat
     OR (v_vat.due <> 0 OR v_vat.due_vat <> 0) AND (v_vat.due <> v_vat.sold OR v_vat.due_vat <> v_vat.sold_vat) OR v_vat.paid_by_customer <> 0 OR v_vat.paid_to_supplier <> 0 THEN
    RAISE EXCEPTION 'The books of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
  END IF;
  RETURN NULL;
END;
$$;

-- 5. The entries: what is in currency stands on the account of currency, which has the same number with «2» in it.
CREATE FUNCTION acc_in_currency(p_account TEXT, p_currency TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_currency = '' THEN p_account ELSE CASE p_account WHEN '223.01' THEN '223.21' WHEN '531.01' THEN '531.21' WHEN '243.01' THEN '243.21' WHEN '211.01' THEN '211.21' WHEN '543.01' THEN '543.21' ELSE p_account END END
$$;
CREATE OR REPLACE FUNCTION public.acc_reflection_live(p_org text, p_from date, p_to date, p_document text DEFAULT NULL::text)
 RETURNS TABLE("documentId" text, "legalEntityId" text, date timestamp without time zone, kind text, "itemId" text, "itemKind" text, amount numeric, quantity numeric, "debitRole" text, "creditRole" text, debit text, credit text, "layerId" text, "costItemId" text, "vatRate" text, "placeId" text, "otherPlaceId" text, "contractId" text, "settlementDocumentId" text, "cashFlowItemId" text, "otherContractId" text, "otherDocumentId" text, "itemGroupId" text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  WITH roles(kind, debit_role, credit_role, debit_of_goods, credit_of_goods, own_side) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', true, false, ''), ('purchase.vat', 'inputVat', 'supplier', true, false, ''),
    ('purchase.service', 'ownCost', 'supplier', false, false, 'debit'),
    ('sale.cost', 'expense', 'stock', true, true, ''), ('transfer.goods', 'stock', 'stock', true, true, ''),
    ('sale.revenue', 'customer', 'income', false, true, ''), ('sale.vat', 'customer', 'splitVat', false, false, 'credit'),
    ('surplus.goods', 'stock', 'ownIncome', true, false, 'credit'), ('opening.goods', 'stock', 'opening', true, false, 'credit'),
    ('writeoff.cost', 'ownCost', 'stock', false, true, 'debit'), ('requisition.cost', 'ownCost', 'stock', false, true, 'debit'),
    ('return.cost', 'claim', 'stock', false, true, 'debit'),
    ('production.output', 'stock', 'ownCost', true, false, 'credit'), ('production.material', 'ownCost', 'stock', false, true, 'debit'), ('production.waste', 'ownCost', 'stock', false, true, 'debit'),
    ('asset.taken', 'ownCost', 'stock', false, true, 'debit'), ('asset.back', 'stock', 'ownCost', true, false, 'credit'),
    -- Bought by an employee with the money he was given (card 047i): the goods on the account of their kind, against him.
    ('accountable.goods', 'stock', 'ownCost', true, false, 'credit')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate",
           f."settlementDocumentId", f."otherDocumentId", f."itemGroupId", f."currency", COALESCE(p."erpKind", 'goods') AS item_kind, SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date), f."kind", f."itemId", f."layerId", f."account", f."costItemId", f."vatRate", f."settlementDocumentId", f."otherDocumentId", f."itemGroupId", f."currency", p."erpKind"
    HAVING SUM(f."amount") <> 0 OR COALESCE(SUM(f."quantity"), 0) <> 0
  ),
  side AS (
    SELECT DISTINCT fact."legalEntityId" AS entity, fact.item_kind, fact.day, fact."account" AS own, fact."currency" AS currency, r.*
      FROM fact JOIN roles r ON r.kind = fact."kind"
  ),
  account AS (
    SELECT side.*,
           CASE side.own_side WHEN 'debit' THEN NULLIF(side.own, '')
             ELSE public.acc_account_for(p_org, side.debit_role, side.entity, CASE WHEN side.debit_of_goods THEN side.item_kind ELSE '' END, side.day) END AS debit,
           CASE WHEN side.own_side <> 'credit' THEN public.acc_in_currency(public.acc_account_for(p_org, side.credit_role, side.entity, CASE WHEN side.credit_of_goods THEN side.item_kind ELSE '' END, side.day), side.currency)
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
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate", '', '', '', fact."settlementDocumentId", '', '', fact."otherDocumentId", fact."itemGroupId"
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact.day AND account.kind = fact."kind" AND account.own = fact."account" AND account.currency = fact."currency"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
  UNION ALL
  SELECT c."documentId", c."legalEntityId", c."date"::timestamp, c."kind", NULL, c.item_kind, c.amount, NULL, r.debit_role, r.credit_role,
         public.acc_in_currency(CASE r.debit_role
           WHEN 'money' THEN CASE WHEN c."kind" = 'transfer.money' THEN COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."otherPlaceId", c.day))
                                  ELSE COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'money', c."legalEntityId", c."placeId", c.day)) END
           WHEN 'counter' THEN NULLIF(c."account", '')
           -- Lost on a new rate: the account of the expense is the fact's own, the debt stands by the rules (card 047j).
           WHEN 'ownVat' THEN NULLIF(c."placeAccount", '')
           WHEN 'splitVat' THEN public.acc_split_vat_account(p_org, c."legalEntityId", c.day)
           WHEN 'budgetVat' THEN NULLIF(c."account", '')
           WHEN 'opening' THEN '000'
           -- An offset has two sides of settlements: each by the rules of the day.
           WHEN 'customer' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day)
           -- «Претензии поставщикам»: the program's own account, as it stands in the form of a return (rule V-04).
           WHEN 'claim' THEN '177.02.1'
           WHEN 'saleVat' THEN public.acc_account_for(p_org, 'saleVat', c."legalEntityId", c.item_kind, c.day)
           WHEN 'inputVat' THEN COALESCE(NULLIF(c."placeAccount", ''), public.acc_account_for(p_org, 'inputVat', c."legalEntityId", c.item_kind, c.day))
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.debit_role, c."legalEntityId", '', c.day)) END, c."currency"),
         public.acc_in_currency(CASE WHEN c."kind" = 'adjust.writeoff' THEN public.acc_account_for(p_org, 'customer', c."legalEntityId", '', c.day) ELSE CASE r.credit_role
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
           ELSE COALESCE(NULLIF(c."account", ''), public.acc_account_for(p_org, r.credit_role, c."legalEntityId", '', c.day)) END END, c."currency"),
         '', c."costItemId", c."vatRate", c."placeId", c."otherPlaceId", c."contractId", c."settlementDocumentId", c."cashFlowItemId", c."otherContractId", c."otherDocumentId", c."itemGroupId"
    FROM (SELECT f."documentId", f."legalEntityId", f."date", COALESCE(NULLIF(f."rulesDay", '')::date, f."date"::date) AS day, f."kind", f."account", f."costItemId", f."vatRate", f."placeId", f."placeAccount", f."otherPlaceId",
                 f."contractId", f."settlementDocumentId", f."cashFlowItemId", f."otherContractId", f."otherDocumentId", CASE WHEN f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense') THEN COALESCE(p."erpKind", 'goods') WHEN f."kind" IN ('accountable.vat', 'accountable.vatLost') THEN CASE WHEN f."itemId" = '' THEN 'services' ELSE COALESCE(p."erpKind", 'goods') END ELSE '' END AS item_kind, CASE WHEN f."kind" LIKE 'asset.%' OR f."kind" = 'accountable.expense' THEN f."itemGroupId" ELSE '' END AS "itemGroupId", f."currency", SUM(f."amount") AS amount
            FROM public."erp_facts" f LEFT JOIN public."products" p ON f."kind" IN ('vat.offset', 'vat.restore', 'return.restore', 'return.vatExpense', 'accountable.vat', 'accountable.vatLost') AND p."organizationId" = f."organizationId" AND p."id" = f."itemId"
           WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document) AND (f."placeId" <> '' OR f."kind" LIKE 'vat.%' OR f."kind" LIKE 'advance.%' OR f."kind" LIKE 'adjust.%' OR f."kind" LIKE 'return.%' AND f."kind" <> 'return.cost' OR f."kind" LIKE 'rate.%' OR f."kind" LIKE 'exchange.%' OR f."kind" LIKE 'asset.%' AND f."kind" NOT IN ('asset.taken', 'asset.back') OR f."kind" LIKE 'accountable.%' AND f."kind" <> 'accountable.goods' OR f."kind" LIKE 'opening.%' AND f."kind" <> 'opening.goods')
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 HAVING SUM(f."amount") <> 0) c
    JOIN (VALUES ('payment.supplier', 'supplier', 'money'), ('payment.supplierAdvance', 'advanceOut', 'money'), ('payment.customer', 'customer', 'money'), ('payment.customerAdvance', 'advanceIn', 'money'), ('payment.expense', 'counter', 'money'), ('payment.accountable', 'counter', 'money'),
                 ('receipt.customer', 'money', 'customer'), ('receipt.customerAdvance', 'money', 'advanceIn'), ('receipt.supplier', 'money', 'supplier'), ('receipt.supplierAdvance', 'money', 'advanceOut'), ('receipt.income', 'money', 'counter'), ('receipt.accountable', 'money', 'counter'),
                 ('transfer.money', 'money', 'money'), ('vat.due', 'splitVat', 'budgetVat'), ('vat.back', 'budgetVat', 'splitVat'), ('vat.offset', 'budgetVat', 'inputVat'),
                 ('advance.customer', 'advanceIn', 'customer'), ('advance.supplier', 'supplier', 'advanceOut'), ('advance.vat', 'customer', 'splitVat'),
                 ('adjust.advance', 'advanceIn', 'customer'), ('adjust.advanceOut', 'supplier', 'advanceOut'), ('adjust.debts', 'supplier', 'customer'), ('adjust.writeoff', 'counter', 'customer'),
                 ('return.vat', 'customer', 'returnVat'), ('return.vatExpense', 'saleVat', 'returnVat'), ('return.owed', 'advanceIn', 'customer'), ('return.supplierVat', 'claim', 'returnVat'), ('return.difference', 'claim', 'ownIncome'),
                 ('return.debt', 'supplier', 'claim'), ('return.advance', 'advanceOut', 'supplier'), ('return.restore', 'inputVat', 'budgetVat'), ('vat.restore', 'inputVat', 'budgetVat'), ('vat.writeoff', 'counter', 'ownVat'),
                 ('opening.supplier', 'opening', 'supplier'), ('opening.supplierAdvance', 'advanceOut', 'opening'), ('opening.customer', 'customer', 'opening'), ('opening.customerAdvance', 'opening', 'advanceIn'),
                 ('opening.inputVat', 'counter', 'opening'), ('opening.splitVat', 'counter', 'opening'), ('opening.money', 'money', 'opening'), ('opening.budget', 'opening', 'budgetVat'), ('opening.budgetOver', 'budgetVat', 'opening'),
                 -- Both accounts of a thing the company works with are its own (card 047h): what it costs, what it has worn, whose expense that is.
                 ('asset.opening', 'counter', 'opening'), ('asset.openingWear', 'opening', 'ownVat'), ('asset.wear', 'counter', 'ownVat'), ('asset.wearOff', 'counter', 'ownVat'), ('asset.rest', 'counter', 'ownVat'),
                 -- The report of an employee (card 047i): his account is the document's own; the VAT of what he bought goes to the costs at once.
                 ('accountable.vat', 'inputVat', 'counter'), ('accountable.vatLost', 'counter', 'inputVat'), ('accountable.expense', 'counter', 'ownVat'), ('accountable.supplier', 'supplier', 'ownVat'), ('accountable.supplierAdvance', 'advanceOut', 'ownVat'),
                 -- A new rate (card 047j): a gain is an income, a loss an expense; currency goes through the account of money on its way.
                 ('rate.moneyUp', 'money', 'counter'), ('rate.moneyDown', 'counter', 'money'), ('rate.debtUp', 'ownVat', 'supplier'), ('rate.debtDown', 'supplier', 'ownVat'), ('rate.advanceUp', 'advanceOut', 'ownVat'), ('rate.advanceDown', 'ownVat', 'advanceOut'),
                 ('exchange.out', 'counter', 'money'), ('exchange.in', 'money', 'counter'), ('exchange.gain', 'counter', 'ownVat'), ('exchange.loss', 'counter', 'ownVat')) r(kind, debit_role, credit_role) ON r.kind = c."kind"
$$;

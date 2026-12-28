-- ERP card 047b (rules B-511–B-518, D-5.16–D-5.18): the month brings what the workshop made from its planned price to what it cost. The third operation of a month
-- has entries of its own — sums without a quantity on the last second —, and what stays in work at the end of a month is a word of a person.

-- 1. «Закрытие счетов 202» among the operations of a month and among its documents.
ALTER TABLE "erp_month_operations" DROP CONSTRAINT "erp_month_operations_operation_check";
ALTER TABLE "erp_month_operations" ADD CONSTRAINT "erp_month_operations_operation_check"
  CHECK ("operation" IN ('repost', 'cost_adjustment', 'output_cost') AND ("operation" = 'repost') = ("documentId" IS NULL));
ALTER TABLE "erp_month_runs" DROP CONSTRAINT "erp_month_runs_month_check";
ALTER TABLE "erp_month_runs" ADD CONSTRAINT "erp_month_runs_month_check"
  CHECK (EXTRACT(DAY FROM "month") = 1 AND ("operation" IS NULL OR "operation" IN ('repost', 'cost_adjustment', 'output_cost')) AND jsonb_typeof("problems") = 'array');
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check" CHECK (
  CASE WHEN "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out') THEN COALESCE("operation" ~ '^[a-z_]{1,40}$', false)
       WHEN "kind" = 'operation' THEN "operation" IS NULL OR "operation" IN ('manual', 'reversal')
       WHEN "kind" = 'debt_adjustment' THEN COALESCE("operation" IN ('customer_advances', 'supplier_advances', 'debts', 'writeoff'), false)
       WHEN "kind" = 'opening_balance' THEN COALESCE("operation" IN ('suppliers', 'customers', 'vat', 'advances_vat', 'sales_vat', 'money', 'budget'), false)
       WHEN "kind" = 'month_operation' THEN COALESCE("operation" IN ('cost_adjustment', 'output_cost'), false)
       WHEN "kind" = 'receipt' THEN "operation" IS NULL OR "operation" IN ('goods', 'services')
       ELSE "operation" IS NULL OR "operation" = 'goods' END);

-- 2. A month whose costs go into batches is closed before the next one counts them: a closing of several goes month after month. "through" — the month this part
--    of it goes to, "seen" — NULL until the part begins.
ALTER TABLE "erp_month_runs" ADD COLUMN "through" DATE;

-- 3. «Инвентаризация незавершённого производства»: how much of a group's costs stays in work at the end of a month (rule B-513). "txid" — a word said after the
--    closing makes it «Необходимо повторить».
CREATE TABLE "erp_unfinished_work" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "account" TEXT NOT NULL,
    "itemGroupId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_unfinished_work_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "month", "account", "itemGroupId"),
    CONSTRAINT "erp_unfinished_work_check" CHECK (EXTRACT(DAY FROM "month") = 1 AND "amount" >= 0 AND "account" <> '' AND "itemGroupId" <> ''),
    CONSTRAINT "erp_unfinished_work_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_unfinished_work_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_unfinished_work" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_unfinished_work" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_unfinished_work" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- 4. The difference of a batch and the shares of it that left are the same sums in the entries.
CREATE OR REPLACE FUNCTION public.erp_posting_value_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_kind TEXT;
  v_in numeric; v_out numeric; v_goods numeric; v_cost numeric; v_moved numeric; v_facts bigint; v_all bigint;
BEGIN
  SELECT COALESCE(SUM(CASE "kind" WHEN 'production.waste' THEN -"amount" ELSE "amount" END) FILTER (WHERE "kind" IN ('purchase.goods', 'surplus.goods', 'opening.goods', 'production.output', 'production.waste')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost', 'return.cost', 'production.material')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'transfer.goods'), 0),
         COUNT(*) FILTER (WHERE "kind" IN ('surplus.goods', 'opening.goods', 'writeoff.cost', 'requisition.cost')), COUNT(*)
    INTO v_goods, v_cost, v_moved, v_facts, v_all FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF NOT EXISTS (SELECT 1 FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id") THEN
    IF EXISTS (SELECT 1 FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost', 'production.output', 'production.material', 'production.waste')) THEN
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
  -- A document posted before its facts were kept has none to take back: the storno of its value alone passes.
  IF NEW."kind" = 'storno' AND v_facts = 0 AND v_kind IN ('surplus', 'opening', 'writeoff', 'requisition') OR v_kind = 'operation' AND v_all = 0 THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM("amount") FILTER (WHERE "direction" = 'in'), 0), COALESCE(SUM("amount") FILTER (WHERE "direction" = 'out'), 0)
    INTO v_in, v_out FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF (v_kind IN ('receipt', 'surplus', 'opening', 'receipt_correction', 'production') AND v_in <> v_goods) OR (v_kind IN ('sale', 'transfer', 'writeoff', 'requisition', 'customer_return', 'supplier_return', 'production') AND v_out <> v_cost)
     OR (v_kind = 'transfer' AND v_in <> v_out) OR (v_kind = 'operation' AND (v_out <> v_cost OR v_in <> v_goods + v_moved)) OR (v_kind = 'month_operation' AND (v_in <> v_goods OR v_out <> v_cost)) THEN
    RAISE EXCEPTION 'The value of posting % does not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  RETURN NULL;
END;
$function$;

-- 5. The trial goes with what was in work.
CREATE OR REPLACE FUNCTION public.erp_erase_trial(entity text, keep_opening boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  org TEXT := public.erp_require_org();
  now_state TEXT;
  doomed TEXT[];
  made INTEGER;
BEGIN
  SELECT e."state" INTO now_state FROM public."erp_legal_entities" e WHERE e."organizationId" = org AND e."id" = entity FOR UPDATE;
  IF now_state IS NULL THEN
    RAISE EXCEPTION 'Organization % is not here', entity USING ERRCODE = 'no_data_found';
  END IF;
  IF now_state <> 'setup' THEN
    RAISE EXCEPTION 'Organization % works already; its books are not erased', entity USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_trial_only_in_setup';
  END IF;
  PERFORM 1 FROM public."erp_documents" d WHERE d."organizationId" = org AND d."legalEntityId" = entity ORDER BY d."id" FOR UPDATE;
  SELECT COALESCE(array_agg(d."id"), '{}'), COUNT(*) FILTER (WHERE d."kind" NOT IN ('settlement', 'month_operation')) INTO doomed, made
    FROM public."erp_documents" d WHERE d."organizationId" = org AND d."legalEntityId" = entity AND NOT (keep_opening AND d."kind" IN ('opening', 'opening_balance', 'settlement'));
  PERFORM set_config('app.erp_trial_reset', entity, true);

  -- The closings of the trial go with its documents: a month begins open.
  DELETE FROM public."erp_change_bans" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_change_ban_log" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."acc_pinned_months" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_figures" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_signatures" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_goods_tolerances" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_vat_filings" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_balances" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_unfinished_work" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_runs" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_operations" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;

  DELETE FROM public."acc_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_facts" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_settlements" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_vat_events" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_cash_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."wh_stock_moves" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."wh_value_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_eqaime_entries" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_posting_receipts" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_postings" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  UPDATE public."invoice_payments" x SET "erpDocumentId" = NULL WHERE x."organizationId" = org AND x."erpDocumentId" = ANY(doomed);
  -- The lines that name the document of another line go before the documents: a card of settlement is held by the rows that stand on it.
  DELETE FROM public."erp_opening_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_payment_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_document_advances" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_adjustment_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_vat_offset_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_vat_writeoff_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
  DELETE FROM public."erp_documents" d WHERE d."organizationId" = org AND d."id" = ANY(doomed);

  DELETE FROM public."wh_balances" b WHERE b."organizationId" = org AND b."legalEntityId" = entity;
  INSERT INTO public."wh_balances" ("organizationId", "legalEntityId", "itemId", "warehouseId", "quantity")
  SELECT "organizationId", "legalEntityId", "itemId", "warehouseId", SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END)
    FROM public."wh_stock_moves" WHERE "organizationId" = org AND "legalEntityId" = entity GROUP BY 1, 2, 3, 4;
  DELETE FROM public."wh_value_balances" b WHERE b."organizationId" = org AND b."legalEntityId" = entity;
  INSERT INTO public."wh_value_balances" ("organizationId", "legalEntityId", "itemId", "costScopeId", "layerId", "quantity", "amount")
  SELECT "organizationId", "legalEntityId", "itemId", "costScopeId", "layerId", SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END), SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)
    FROM public."wh_value_entries" WHERE "organizationId" = org AND "legalEntityId" = entity GROUP BY 1, 2, 3, 4, 5;
  DELETE FROM public."erp_cash_balances" b WHERE b."organizationId" = org AND b."legalEntityId" = entity;
  INSERT INTO public."erp_cash_balances" ("organizationId", "legalEntityId", "bankAccountId", "amount")
  SELECT "organizationId", "legalEntityId", "bankAccountId", SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)
    FROM public."erp_cash_entries" WHERE "organizationId" = org AND "legalEntityId" = entity GROUP BY 1, 2, 3;

  -- The numbers begin anew, after the documents that stayed.
  UPDATE public."erp_document_counters" c
     SET "last" = COALESCE((SELECT MAX(substring(d."number" FROM '([0-9]{1,6})$')::integer) FROM public."erp_documents" d
                             WHERE d."organizationId" = org AND d."legalEntityId" = entity AND d."kind" = c."kind" AND d."numberYear" = c."year"), 0)
   WHERE c."organizationId" = org AND c."legalEntityId" = entity;
  UPDATE public."erp_legal_entities" e SET "resetNumber" = e."resetNumber" + 1, "updatedAt" = CURRENT_TIMESTAMP WHERE e."organizationId" = org AND e."id" = entity;
  PERFORM set_config('app.erp_trial_reset', '', true);
  RETURN made;
END;
$function$;

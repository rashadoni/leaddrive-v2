-- ERP card 047l (rules D-15.1–D-15.8): the profit of a month, the profit tax and the closing of the year. The last operation of a month carries income and expense to 801 and
-- counts the tax from January; in December it carries 801 away. Its entries stand in the book of entries, beside the ones written by hand and told apart from them.

CREATE TABLE "erp_profit_settings" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "from" DATE NOT NULL,
    "rates" JSONB NOT NULL DEFAULT '{}',
    "retained" TEXT NOT NULL DEFAULT '342',
    "earlierProfit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "earlierTax" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "setById" TEXT NOT NULL DEFAULT '',
    "setByName" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_profit_settings_pkey" PRIMARY KEY ("organizationId", "legalEntityId"),
    CONSTRAINT "erp_profit_settings_check" CHECK (EXTRACT(DAY FROM "from") = 1 AND jsonb_typeof("rates") = 'object' AND "retained" IN ('341', '342', '343') AND "earlierTax" >= 0),
    CONSTRAINT "erp_profit_settings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_profit_settings_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- What does not lower the tax, and the losses of earlier years: a person says it of a month (rule D-15.4).
CREATE TABLE "erp_profit_notes" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "notDeducted" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "losses" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "setById" TEXT NOT NULL DEFAULT '',
    "setByName" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_profit_notes_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "month"),
    CONSTRAINT "erp_profit_notes_check" CHECK (EXTRACT(DAY FROM "month") = 1 AND "notDeducted" >= 0 AND "losses" >= 0),
    CONSTRAINT "erp_profit_notes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_profit_notes_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_profit_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_profit_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_profit_settings" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
ALTER TABLE "erp_profit_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_profit_notes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_profit_notes" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- The operation, its document and its posting.
ALTER TABLE "erp_month_operations" DROP CONSTRAINT "erp_month_operations_operation_check";
ALTER TABLE "erp_month_operations" ADD CONSTRAINT "erp_month_operations_operation_check" CHECK ("operation" IN ('repost', 'cost_adjustment', 'wear', 'rates', 'output_cost', 'profit') AND ("operation" = 'repost') = ("documentId" IS NULL));
ALTER TABLE "erp_month_runs" DROP CONSTRAINT "erp_month_runs_month_check";
ALTER TABLE "erp_month_runs" ADD CONSTRAINT "erp_month_runs_month_check"
    CHECK (EXTRACT(DAY FROM "month") = 1 AND ("operation" IS NULL OR "operation" IN ('repost', 'cost_adjustment', 'wear', 'rates', 'output_cost', 'profit')) AND jsonb_typeof("problems") = 'array');
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check" CHECK (
CASE
    WHEN (kind = ANY (ARRAY['bank_in'::text, 'bank_out'::text, 'cash_in'::text, 'cash_out'::text])) THEN COALESCE((operation ~ '^[a-z_]{1,40}$'::text), false)
    WHEN (kind = 'operation'::text) THEN ((operation IS NULL) OR (operation = ANY (ARRAY['manual'::text, 'reversal'::text])))
    WHEN (kind = 'debt_adjustment'::text) THEN COALESCE((operation = ANY (ARRAY['customer_advances'::text, 'supplier_advances'::text, 'debts'::text, 'writeoff'::text])), false)
    WHEN (kind = 'opening_balance'::text) THEN COALESCE((operation = ANY (ARRAY['suppliers'::text, 'customers'::text, 'vat'::text, 'advances_vat'::text, 'sales_vat'::text, 'money'::text, 'budget'::text])), false)
    WHEN (kind = 'month_operation'::text) THEN COALESCE((operation = ANY (ARRAY['cost_adjustment'::text, 'wear'::text, 'rates'::text, 'output_cost'::text, 'profit'::text])), false)
    WHEN (kind = 'asset_in'::text) THEN COALESCE((operation = ANY (ARRAY['warehouse'::text, 'owned'::text])), false)
    WHEN (kind = 'asset_out'::text) THEN COALESCE((operation = ANY (ARRAY['broken'::text, 'lost'::text, 'sold'::text])), false)
    WHEN (kind = 'landed_cost'::text) THEN COALESCE((operation = ANY (ARRAY['customs'::text, 'carriage'::text])), false)
    WHEN (kind = 'receipt'::text) THEN ((operation IS NULL) OR (operation = ANY (ARRAY['goods'::text, 'services'::text])))
    ELSE ((operation IS NULL) OR (operation = 'goods'::text))
END);
ALTER TABLE "erp_postings" DROP CONSTRAINT "erp_postings_kind_check";
ALTER TABLE "erp_postings" ADD CONSTRAINT "erp_postings_kind_check" CHECK ("kind" IN ('regular', 'storno', 'opening', 'cost_adjustment', 'vat_offset', 'manual', 'closing', 'document_storno', 'return'));

CREATE OR REPLACE FUNCTION public.acc_entry_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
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
  IF head."kind" NOT IN ('manual', 'closing', 'document_storno', 'storno') THEN
    RAISE EXCEPTION 'A posting of kind % keeps no entries of its own', head."kind" USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."amount" < 0 OR NEW."debitQuantity" < 0 OR NEW."creditQuantity" < 0) AND head."kind" NOT IN ('storno', 'document_storno', 'closing') THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  -- What the closing of a month writes is no entry by hand, and goes to the result or from it (rules D-15.2, D-15.6).
  IF NEW."manual" = (head.document_kind = 'month_operation') THEN
    RAISE EXCEPTION 'An entry of a document of kind % says it was written otherwise', head.document_kind USING ERRCODE = 'check_violation';
  END IF;
  IF NOT NEW."manual" AND NOT (NEW."debit" ~ '^(801|901|34[123])$' OR NEW."credit" ~ '^(801|901|34[123])$') THEN
    RAISE EXCEPTION 'The closing of a month carries % to %, which is no result', NEW."credit", NEW."debit" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

-- What a person said of the months of the trial goes with it.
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
    FROM public."erp_documents" d WHERE d."organizationId" = org AND d."legalEntityId" = entity AND NOT (keep_opening AND (d."kind" IN ('opening', 'opening_balance', 'settlement') OR d."kind" = 'asset_in' AND d."operation" = 'owned'));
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
  DELETE FROM public."erp_profit_notes" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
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
  DELETE FROM public."erp_report_lines" x WHERE x."organizationId" = org AND x."documentId" = ANY(doomed);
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

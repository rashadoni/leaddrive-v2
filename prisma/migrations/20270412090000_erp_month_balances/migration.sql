-- «Остаток по выписке на конец месяца» (ERP card 045, rule D-5.10.5): what the bank's statement, or the money counted in the cash desk, says on the last day of a month.
-- A person writes it; the program compares it with its own and changes nothing.
CREATE TABLE "erp_month_balances" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "bankAccountId" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(18,2) NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_month_balances_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "month", "bankAccountId"),
    CONSTRAINT "erp_month_balances_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "erp_month_balances_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_month_balances_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_month_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_month_balances" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_month_balances" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- The trial is erased with what was said of its months (card 042a): the function anew.
CREATE OR REPLACE FUNCTION erp_erase_trial(entity TEXT, keep_opening BOOLEAN)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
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
  DELETE FROM public."erp_month_balances" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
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
$$;

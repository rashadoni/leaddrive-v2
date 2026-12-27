-- A month beside the previous program (ERP card 048; rules D-8.1–D-8.7, A-38). What that program says of an account, and what of it was never entered here, are written by a
-- person or taken out of its turnover sheet; the program compares and evens nothing. Opening and closing are the debit less the credit.

-- 1. The figures: «said» — of the previous program; «outside» — of what is not kept here, on the accounts such operations reach (rule D-8.4).
CREATE TABLE "erp_month_figures" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "account" TEXT NOT NULL,
    "line" TEXT NOT NULL,
    "opening" DECIMAL(18,2),
    "debit" DECIMAL(18,2),
    "credit" DECIMAL(18,2),
    "closing" DECIMAL(18,2),
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_month_figures_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "month", "account", "line"),
    CONSTRAINT "erp_month_figures_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "erp_month_figures_line_check" CHECK ("line" = 'said' OR ("line" = 'outside' AND "account" IN ('521.02', '241.03', '241.04', '531.01'))),
    CONSTRAINT "erp_month_figures_said_check" CHECK (COALESCE("opening", "debit", "credit", "closing") IS NOT NULL),
    CONSTRAINT "erp_month_figures_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_month_figures_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_month_figures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_month_figures" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_month_figures" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- 2. The tolerance of the goods, set in writing before the month it is used in (rule D-8.5): the list of what was set is only added to.
CREATE TABLE "erp_goods_tolerances" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "setOn" DATE NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_goods_tolerances_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_goods_tolerances_amount_check" CHECK ("amount" >= 0),
    CONSTRAINT "erp_goods_tolerances_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_goods_tolerances_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_goods_tolerances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_goods_tolerances" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_goods_tolerances" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE INDEX "erp_goods_tolerances_entity_idx" ON "erp_goods_tolerances"("organizationId", "legalEntityId", "createdAt");
CREATE TRIGGER erp_goods_tolerances_append_only BEFORE UPDATE OR DELETE ON "erp_goods_tolerances" FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_goods_tolerances_no_truncate BEFORE TRUNCATE ON "erp_goods_tolerances" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- 3. An account of the client's own and ours it is compared with (rule A-38).
CREATE TABLE "erp_client_accounts" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "theirs" TEXT NOT NULL,
    "ours" TEXT NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_client_accounts_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "theirs"),
    CONSTRAINT "erp_client_accounts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_client_accounts_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_client_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_client_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_client_accounts" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- 4. «Месяц сверен»: who, when, under what figures and with what reason (rule D-8.7). It holds while the figures are the same.
CREATE TABLE "erp_month_signatures" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "compared" INTEGER NOT NULL DEFAULT 0,
    "differences" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT '',
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_month_signatures_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_month_signatures_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "erp_month_signatures_reason_check" CHECK ("differences" = 0 OR length(btrim("reason")) > 0),
    CONSTRAINT "erp_month_signatures_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_month_signatures_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "erp_month_signatures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_month_signatures" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_month_signatures" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE INDEX "erp_month_signatures_month_idx" ON "erp_month_signatures"("organizationId", "legalEntityId", "month", "createdAt");
CREATE TRIGGER erp_month_signatures_append_only BEFORE UPDATE OR DELETE ON "erp_month_signatures" FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_month_signatures_no_truncate BEFORE TRUNCATE ON "erp_month_signatures" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- 5. The trial is erased with what was said of its months (card 042a): both functions anew.
CREATE OR REPLACE FUNCTION public.erp_trial_goes(tab text, gone jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  entity TEXT := COALESCE(current_setting('app.erp_trial_reset', true), '');
  own TEXT := gone ->> 'legalEntityId';
BEGIN
  IF entity = '' OR tab NOT IN ('acc_entries', 'erp_cash_balances', 'erp_cash_entries', 'erp_documents', 'erp_eqaime_entries', 'erp_facts', 'erp_posting_receipts', 'erp_postings',
                                'erp_change_ban_log', 'erp_goods_tolerances', 'erp_month_signatures', 'erp_settlements', 'erp_vat_events', 'wh_balances', 'wh_stock_moves', 'wh_value_balances', 'wh_value_entries') THEN
    RETURN false;
  END IF;
  IF own IS NULL THEN
    SELECT d."legalEntityId" INTO own FROM public."erp_documents" d WHERE d."organizationId" = gone ->> 'organizationId' AND d."id" = gone ->> 'documentId';
  END IF;
  RETURN own = entity AND EXISTS (SELECT 1 FROM public."erp_legal_entities" e WHERE e."organizationId" = gone ->> 'organizationId' AND e."id" = entity AND e."state" = 'setup');
END;
$function$;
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
  DELETE FROM public."erp_change_bans" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_change_ban_log" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."acc_pinned_months" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_figures" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_month_signatures" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_goods_tolerances" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
  DELETE FROM public."erp_vat_filings" x WHERE x."organizationId" = org AND x."legalEntityId" = entity;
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

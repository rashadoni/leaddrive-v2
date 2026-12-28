-- ERP card 042a (rules A-03, A-76, O-03, I-09): the balances compared with the previous program, the signature under them, the VAT a person
-- decides on, and the way from the trial to the work.

-- What the previous program says of each account on the evening before the books begin: the debit less the credit.
CREATE TABLE "erp_opening_checks" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "balance" DECIMAL(18,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_opening_checks_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "account"),
    CONSTRAINT "erp_opening_checks_account_check" CHECK (btrim("account") <> '' AND length("account") <= 20),
    CONSTRAINT "erp_opening_checks_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_opening_checks_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- «Остатки сверены», «Сбросить пробные данные», «Начать работу»: who and when. Nothing here is changed or taken back; a signature holds
-- while the balances are what they were — `fingerprint`.
CREATE TABLE "erp_trial_steps" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "openingOn" DATE,
    "fingerprint" TEXT NOT NULL DEFAULT '',
    "compared" INTEGER NOT NULL DEFAULT 0,
    "differences" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT '',
    "documents" INTEGER NOT NULL DEFAULT 0,
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_trial_steps_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_trial_steps_step_check" CHECK ("step" IN ('checked', 'erased', 'started')),
    CONSTRAINT "erp_trial_steps_checked_check" CHECK ("step" <> 'checked' OR ("openingOn" IS NOT NULL AND "fingerprint" <> '' AND ("differences" = 0 OR btrim("reason") <> ''))),
    CONSTRAINT "erp_trial_steps_reason_check" CHECK (length("reason") <= 500),
    CONSTRAINT "erp_trial_steps_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_trial_steps_entity_idx" ON "erp_trial_steps"("organizationId", "legalEntityId", "createdAt" DESC);

-- The VAT of the previous program a person decides on (rule I-09): of an invoice paid before the books began, or a difference no invoice stands for.
CREATE TABLE "erp_vat_decisions" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "settlementDocumentId" TEXT,
    "account" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "decision" TEXT NOT NULL,
    "month" DATE,
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_vat_decisions_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_vat_decisions_decision_check" CHECK ("decision" IN ('take', 'filed')),
    CONSTRAINT "erp_vat_decisions_one_thing_check" CHECK (("settlementDocumentId" IS NULL) <> ("account" IS NULL)),
    CONSTRAINT "erp_vat_decisions_month_check" CHECK (("decision" = 'take') = ("month" IS NOT NULL) AND ("month" IS NULL OR EXTRACT(DAY FROM "month") = 1)),
    -- Only an invoice is taken into a month: «Взаимозачет НДС» stands on documents.
    CONSTRAINT "erp_vat_decisions_take_check" CHECK ("decision" = 'filed' OR "settlementDocumentId" IS NOT NULL),
    CONSTRAINT "erp_vat_decisions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_vat_decisions_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_vat_decisions_settlement_fkey" FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "erp_vat_decisions_card_key" ON "erp_vat_decisions"("organizationId", "settlementDocumentId") WHERE "settlementDocumentId" IS NOT NULL;
CREATE UNIQUE INDEX "erp_vat_decisions_account_key" ON "erp_vat_decisions"("organizationId", "legalEntityId", "account") WHERE "account" IS NOT NULL;

ALTER TABLE "erp_opening_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_opening_checks" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_trial_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_trial_steps" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_vat_decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_vat_decisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_opening_checks" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "erp_trial_steps" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "erp_vat_decisions" USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

CREATE TRIGGER erp_trial_steps_append_only BEFORE UPDATE OR DELETE ON "erp_trial_steps"
  FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_trial_steps_no_truncate BEFORE TRUNCATE ON "erp_trial_steps"
  FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- Whether a row of the books goes with the trial: the reset has named its organization, the row is of that organization, and the
-- organization is seen in «setup» by the guard itself. The directories, the rules and the policies are not among the tables.
CREATE OR REPLACE FUNCTION erp_trial_goes(tab TEXT, gone JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  entity TEXT := COALESCE(current_setting('app.erp_trial_reset', true), '');
  own TEXT := gone ->> 'legalEntityId';
BEGIN
  IF entity = '' OR tab NOT IN ('acc_entries', 'erp_cash_balances', 'erp_cash_entries', 'erp_documents', 'erp_eqaime_entries', 'erp_facts', 'erp_posting_receipts', 'erp_postings',
                                'erp_settlements', 'erp_vat_events', 'wh_balances', 'wh_stock_moves', 'wh_value_balances', 'wh_value_entries') THEN
    RETURN false;
  END IF;
  IF own IS NULL THEN
    SELECT d."legalEntityId" INTO own FROM public."erp_documents" d WHERE d."organizationId" = gone ->> 'organizationId' AND d."id" = gone ->> 'documentId';
  END IF;
  RETURN own = entity AND EXISTS (SELECT 1 FROM public."erp_legal_entities" e WHERE e."organizationId" = gone ->> 'organizationId' AND e."id" = entity AND e."state" = 'setup');
END;
$$;

CREATE OR REPLACE FUNCTION erp_goes_with_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF COALESCE(current_setting('app.erp_ledger_purge', true), '') = 'on'
     AND pg_trigger_depth() > 1
     AND NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = OLD."organizationId") THEN
    RETURN OLD;
  END IF;
  IF COALESCE(current_setting('app.erp_trial_reset', true), '') <> '' AND public.erp_trial_goes(TG_TABLE_NAME, to_jsonb(OLD)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'A row of % is deleted only together with its tenant', TG_TABLE_NAME;
END;
$$;

CREATE OR REPLACE FUNCTION erp_book_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is append-only; UPDATE rejected', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF COALESCE(current_setting('app.erp_ledger_purge', true), '') = 'on'
     AND pg_trigger_depth() > 1
     AND NOT EXISTS (SELECT 1 FROM public."organizations" WHERE "id" = OLD."organizationId") THEN
    RETURN OLD;
  END IF;
  IF COALESCE(current_setting('app.erp_trial_reset', true), '') <> '' AND public.erp_trial_goes(TG_TABLE_NAME, to_jsonb(OLD)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only; DELETE rejected', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

-- «Сбросить пробные данные» (rule A-03): the documents of one organization and all they wrote; with `keep_opening` the balances of the
-- beginning stay with their entries. The totals are counted anew from what is left. Answers how many documents a person had made are gone.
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
  SELECT COALESCE(array_agg(d."id"), '{}'), COUNT(*) FILTER (WHERE d."kind" <> 'settlement') INTO doomed, made
    FROM public."erp_documents" d WHERE d."organizationId" = org AND d."legalEntityId" = entity AND NOT (keep_opening AND d."kind" IN ('opening', 'opening_balance', 'settlement'));
  PERFORM set_config('app.erp_trial_reset', entity, true);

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

-- The work begins once and is not taken back; without a signature under the balances of its day it does not begin (rules A-03, A-76).
CREATE OR REPLACE FUNCTION erp_legal_entity_state_check()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW."state" = OLD."state" THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'live' THEN
    RAISE EXCEPTION 'Organization % works already', OLD."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_legal_entities_state_forward';
  END IF;
  IF NEW."openingOn" IS NULL OR NOT EXISTS (SELECT 1 FROM public."erp_trial_steps" s WHERE s."organizationId" = NEW."organizationId" AND s."legalEntityId" = NEW."id" AND s."step" = 'checked' AND s."openingOn" = NEW."openingOn") THEN
    RAISE EXCEPTION 'The balances of organization % are not signed', OLD."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_legal_entities_balances_signed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER erp_legal_entities_state_check BEFORE UPDATE OF "state" ON "erp_legal_entities"
  FOR EACH ROW EXECUTE FUNCTION erp_legal_entity_state_check();

-- The steps are written and not changed by the application; the reset is the function's alone.
DO $$
DECLARE
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  IF app_owner IS NOT NULL AND app_owner <> current_user THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."erp_trial_steps" FROM %I', app_owner);
  END IF;
END $$;

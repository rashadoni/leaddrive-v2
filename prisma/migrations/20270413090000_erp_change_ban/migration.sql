-- «Даты запрета изменения» (ERP card 046; rules D-1.6, D-3.5, D-6.1–D-6.6, D-7.10): up to which day nobody changes the documents of an organization, and the entries of its
-- closed months as they stand. The date is held here, by the database: whatever path a document is written by, it is asked.

-- 1. The dates. `section` '' — every document, 'operations' and 'accounting' — the two sections; `scope` 'all' — everyone, 'others' — everyone but whoever closes the
--    months, 'user' — one person.
CREATE TABLE "erp_change_bans" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "section" TEXT NOT NULL DEFAULT '',
    "scope" TEXT NOT NULL,
    "userId" TEXT NOT NULL DEFAULT '',
    "until" DATE NOT NULL,
    "setById" TEXT NOT NULL DEFAULT '',
    "setByName" TEXT NOT NULL DEFAULT '',
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_change_bans_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "section", "scope", "userId"),
    CONSTRAINT "erp_change_bans_shape_check" CHECK ("section" IN ('', 'operations', 'accounting') AND "scope" IN ('all', 'others', 'user') AND ("scope" = 'user') = ("userId" <> '') AND ("scope" <> 'others' OR "section" = '')),
    CONSTRAINT "erp_change_bans_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_change_bans_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 2. Who moved a date, when, from which day to which; moved back or taken away — why (rule D-6.10). Only added to.
CREATE TABLE "erp_change_ban_log" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "userId" TEXT NOT NULL DEFAULT '',
    "userName" TEXT NOT NULL DEFAULT '',
    "before" DATE,
    "after" DATE,
    "reason" TEXT NOT NULL DEFAULT '',
    "authorId" TEXT NOT NULL DEFAULT '',
    "authorName" TEXT NOT NULL DEFAULT '',
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_change_ban_log_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_change_ban_log_reason_check" CHECK (("after" IS NOT NULL AND ("before" IS NULL OR "after" >= "before")) OR btrim("reason") <> ''),
    CONSTRAINT "erp_change_ban_log_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "erp_change_ban_log_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "erp_change_ban_log_at_idx" ON "erp_change_ban_log" ("organizationId", "legalEntityId", "at" DESC);

-- 3. The entries of a month under the general date of the books, as they stood when it was set: a rule of accounts changed afterwards does not reach them (D-3.5, D-6.5).
CREATE TABLE "acc_pinned_months" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "pinnedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acc_pinned_months_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "month"),
    CONSTRAINT "acc_pinned_months_month_check" CHECK (EXTRACT(DAY FROM "month") = 1),
    CONSTRAINT "acc_pinned_months_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "acc_pinned_months_legal_entity_fkey" FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "acc_pinned_entries" (
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "itemId" TEXT,
    "itemKind" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "quantity" DECIMAL(18,3),
    "debitRole" TEXT,
    "creditRole" TEXT,
    "debit" TEXT,
    "credit" TEXT,
    "layerId" TEXT,
    "costItemId" TEXT,
    "vatRate" TEXT,
    "placeId" TEXT,
    "otherPlaceId" TEXT,
    "contractId" TEXT,
    "settlementDocumentId" TEXT,
    "cashFlowItemId" TEXT,
    "otherContractId" TEXT,
    "otherDocumentId" TEXT,

    CONSTRAINT "acc_pinned_entries_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "month", "lineNo"),
    CONSTRAINT "acc_pinned_entries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "acc_pinned_entries_month_fkey" FOREIGN KEY ("organizationId", "legalEntityId", "month") REFERENCES "acc_pinned_months"("organizationId", "legalEntityId", "month") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "acc_pinned_entries_document_idx" ON "acc_pinned_entries" ("organizationId", "documentId");
CREATE INDEX "acc_pinned_entries_date_idx" ON "acc_pinned_entries" ("organizationId", "date");

DO $$
DECLARE one TEXT;
BEGIN
  FOREACH one IN ARRAY ARRAY['erp_change_bans', 'erp_change_ban_log', 'acc_pinned_months', 'acc_pinned_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', one);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', one);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org())', one);
  END LOOP;
END $$;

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
                                'erp_change_ban_log', 'erp_settlements', 'erp_vat_events', 'wh_balances', 'wh_stock_moves', 'wh_value_balances', 'wh_value_entries') THEN
    RETURN false;
  END IF;
  IF own IS NULL THEN
    SELECT d."legalEntityId" INTO own FROM public."erp_documents" d WHERE d."organizationId" = gone ->> 'organizationId' AND d."id" = gone ->> 'documentId';
  END IF;
  RETURN own = entity AND EXISTS (SELECT 1 FROM public."erp_legal_entities" e WHERE e."organizationId" = gone ->> 'organizationId' AND e."id" = entity AND e."state" = 'setup');
END;
$function$;
CREATE TRIGGER erp_change_ban_log_append_only BEFORE UPDATE OR DELETE ON "erp_change_ban_log" FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_change_ban_log_no_truncate BEFORE TRUNCATE ON "erp_change_ban_log" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- 4. Which section a document is of: one list in one place (rule D-6.2a waits for a look; till then — the row of rule D-6.4).
CREATE FUNCTION erp_ban_section(p_kind TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT CASE WHEN p_kind IN ('vat_offset', 'operation', 'month_operation') THEN 'accounting' ELSE 'operations' END $$;

-- The last closed day for a document of a section and the person who writes it; the latest of what is set is what holds (rule D-6.3 waits for a look). The general date of the
-- books closes the documents of both sections: the entries of its months do not change (rule D-6.5).
CREATE FUNCTION erp_banned_until(p_org TEXT, p_entity TEXT, p_section TEXT, p_user TEXT) RETURNS DATE
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT MAX(b."until") FROM public."erp_change_bans" b
   WHERE b."organizationId" = p_org AND b."legalEntityId" = p_entity
     AND CASE b."scope"
           WHEN 'all' THEN b."section" IN ('', 'accounting', p_section)
           WHEN 'user' THEN b."section" IN ('', p_section) AND b."userId" = p_user
           ELSE p_user <> '' AND p_user <> b."setById" AND NOT EXISTS (
             SELECT 1 FROM public."users" u WHERE u."id" = p_user AND u."organizationId" = p_org AND (u."role" IN ('admin', 'superadmin') OR u."erpProfile" = 'chief')) END
$$;

-- What is asked of every document. A date being moved waits for whoever is writing, and whoever writes waits for the date: both take the same lock.
CREATE FUNCTION erp_refuse_banned(p_org TEXT, p_entity TEXT, p_kind TEXT, p_day DATE, p_user TEXT) RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  -- The closing posts the documents of its month again while only their own section is closed (rule D-6.6): of them the date of the books is asked.
  own TEXT := CASE WHEN COALESCE(current_setting('app.erp_closing', true), '') = 'on' THEN 'accounting' ELSE public.erp_ban_section(p_kind) END;
  who TEXT := COALESCE(NULLIF(p_user, ''), current_setting('app.erp_user', true), '');
  closed DATE;
BEGIN
  IF COALESCE(current_setting('app.erp_trial_reset', true), '') <> '' THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtext('erp_change_ban:' || p_org || ':' || p_entity));
  closed := public.erp_banned_until(p_org, p_entity, own, who);
  IF closed IS NOT NULL AND p_day <= closed THEN
    RAISE EXCEPTION 'ERP_PERIOD_CLOSED until=% section=% day=%', closed, own, p_day USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_change_ban';
  END IF;
END;
$$;

CREATE FUNCTION erp_document_ban() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  changed TEXT[];
  -- «Накладная №» and «от» of the e-qaimə are not in the books (rule E-07); a line of a statement is a link, not a change.
  free TEXT[] := ARRAY['incomingNumber', 'incomingDate', 'confirmedOn', 'statementLineId', 'depositLineId'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT COALESCE(array_agg(n.key), '{}') INTO changed FROM jsonb_each(to_jsonb(NEW)) n JOIN jsonb_each(to_jsonb(OLD)) o ON o.key = n.key
     WHERE n.value IS DISTINCT FROM o.value AND NOT (n.key IN ('invoiceId', 'billId', 'takesPaymentId') AND n.value = 'null'::jsonb);
    IF changed = '{}' THEN RETURN NEW; END IF;
    changed := array_remove(changed, 'updatedAt');
    -- Of a posted document whose head stays, the lines are asked by its posting; of one not posted there is none, and its lines are a change.
    IF changed <@ free AND (changed <> '{}' OR OLD."state" = 'posted') THEN RETURN NEW; END IF;
    PERFORM public.erp_refuse_banned(OLD."organizationId", OLD."legalEntityId", OLD."kind", OLD."date"::date, '');
  END IF;
  PERFORM public.erp_refuse_banned(NEW."organizationId", NEW."legalEntityId", NEW."kind", NEW."date"::date, '');
  RETURN NEW;
END;
$$;
CREATE TRIGGER erp_documents_ban BEFORE INSERT OR UPDATE ON "erp_documents" FOR EACH ROW EXECUTE FUNCTION erp_document_ban();

-- A posting is asked by its own day too: what is taken back stands on the day it was posted on.
CREATE FUNCTION erp_posting_ban() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE own RECORD;
BEGIN
  SELECT d."legalEntityId", d."kind" INTO own FROM public."erp_documents" d WHERE d."organizationId" = NEW."organizationId" AND d."id" = NEW."documentId";
  IF FOUND THEN PERFORM public.erp_refuse_banned(NEW."organizationId", own."legalEntityId", own."kind", NEW."date"::date, NEW."authorId"); END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER erp_postings_ban BEFORE INSERT ON "erp_postings" FOR EACH ROW EXECUTE FUNCTION erp_posting_ban();

-- 5. The entries: of an open month read from the facts and the rules, of a pinned one — as they were pinned. Whoever changes how entries are made changes
--    acc_reflection_live; everything else reads acc_reflection.
ALTER FUNCTION acc_reflection(TEXT, DATE, DATE, TEXT) RENAME TO acc_reflection_live;
CREATE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "kind" TEXT, "itemId" TEXT, "itemKind" TEXT, "amount" NUMERIC, "quantity" NUMERIC, "debitRole" TEXT, "creditRole" TEXT, "debit" TEXT, "credit" TEXT, "layerId" TEXT, "costItemId" TEXT, "vatRate" TEXT, "placeId" TEXT, "otherPlaceId" TEXT, "contractId" TEXT, "settlementDocumentId" TEXT, "cashFlowItemId" TEXT, "otherContractId" TEXT, "otherDocumentId" TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r."documentId", r."legalEntityId", r."date", r."kind", r."itemId", r."itemKind", r."amount", r."quantity", r."debitRole", r."creditRole", r."debit", r."credit", r."layerId", r."costItemId", r."vatRate", r."placeId", r."otherPlaceId", r."contractId", r."settlementDocumentId", r."cashFlowItemId", r."otherContractId", r."otherDocumentId"
    FROM public.acc_reflection_live(p_org, p_from, p_to, p_document) r
   WHERE NOT EXISTS (SELECT 1 FROM public."acc_pinned_months" m WHERE m."organizationId" = p_org AND m."legalEntityId" = r."legalEntityId" AND m."month" = date_trunc('month', r."date")::date)
  UNION ALL
  SELECT e."documentId", e."legalEntityId", e."date", e."kind", e."itemId", e."itemKind", e."amount", e."quantity", e."debitRole", e."creditRole", e."debit", e."credit", e."layerId", e."costItemId", e."vatRate", e."placeId", e."otherPlaceId", e."contractId", e."settlementDocumentId", e."cashFlowItemId", e."otherContractId", e."otherDocumentId"
    FROM public."acc_pinned_entries" e
   WHERE e."organizationId" = p_org AND e."date" >= p_from AND e."date" < p_to + 1 AND (p_document IS NULL OR e."documentId" = p_document)
$$;

-- The months up to the general date of the books are pinned, those after it are let go.
CREATE FUNCTION acc_pin_months(p_org TEXT, p_entity TEXT) RETURNS INTEGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  upto DATE;
  begins DATE;
  made INTEGER;
BEGIN
  SELECT MAX(b."until") INTO upto FROM public."erp_change_bans" b WHERE b."organizationId" = p_org AND b."legalEntityId" = p_entity AND b."scope" = 'all' AND b."section" IN ('', 'accounting');
  DELETE FROM public."acc_pinned_months" m WHERE m."organizationId" = p_org AND m."legalEntityId" = p_entity AND (upto IS NULL OR (m."month" + interval '1 month' - interval '1 day')::date > upto);
  IF upto IS NULL THEN RETURN 0; END IF;
  SELECT date_trunc('month', MIN(f."date"))::date INTO begins FROM public."erp_facts" f WHERE f."organizationId" = p_org AND f."legalEntityId" = p_entity;
  IF begins IS NULL THEN RETURN 0; END IF;
  WITH fresh AS (
    INSERT INTO public."acc_pinned_months" ("organizationId", "legalEntityId", "month")
    SELECT p_org, p_entity, one::date FROM generate_series(begins::timestamp, date_trunc('month', upto)::timestamp, interval '1 month') one
     WHERE (one + interval '1 month' - interval '1 day')::date <= upto
    ON CONFLICT DO NOTHING RETURNING "month"
  )
  INSERT INTO public."acc_pinned_entries" ("organizationId", "month", "lineNo", "documentId", "legalEntityId", "date", "kind", "itemId", "itemKind", "amount", "quantity", "debitRole", "creditRole", "debit", "credit", "layerId", "costItemId", "vatRate", "placeId", "otherPlaceId", "contractId", "settlementDocumentId", "cashFlowItemId", "otherContractId", "otherDocumentId")
  SELECT p_org, fresh."month", row_number() OVER (PARTITION BY fresh."month" ORDER BY r."date", r."documentId", r."kind")::integer, r."documentId", r."legalEntityId", r."date", r."kind", r."itemId", r."itemKind", r."amount", r."quantity", r."debitRole", r."creditRole", r."debit", r."credit", r."layerId", r."costItemId", r."vatRate", r."placeId", r."otherPlaceId", r."contractId", r."settlementDocumentId", r."cashFlowItemId", r."otherContractId", r."otherDocumentId"
    FROM fresh CROSS JOIN LATERAL public.acc_reflection_live(p_org, fresh."month", (fresh."month" + interval '1 month' - interval '1 day')::date) r
   WHERE r."legalEntityId" = p_entity;
  GET DIAGNOSTICS made = ROW_COUNT;
  RETURN made;
END;
$$;

-- 6. The trial is erased with its dates (card 042a): the function anew.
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

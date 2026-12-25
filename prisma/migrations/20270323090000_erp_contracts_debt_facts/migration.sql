-- ERP card 024 (scripts/erp/README.md): the directory «Договоры» and the contract of a document; what a posted
-- «Поступление» says to the books — the facts (no accounts in them), the debt by counterparty, contract and settlement
-- document, the VAT of the supplier's invoice; and the function that makes entries of the facts by the rules of accounts.
--
-- No Prisma relation to "organizations": the foreign keys live here, so the generated client does not grow.
SET LOCAL lock_timeout = '3s';

-- «Договоры» (rule A-58)
CREATE TABLE "erp_contracts" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    -- «Вид договора»: «С поставщиком» or «С покупателем».
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "date" DATE,
    "name" TEXT NOT NULL,
    -- «Срок действия»; empty — without an end.
    "validTo" DATE,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "signed" BOOLEAN NOT NULL DEFAULT false,
    -- «Без договора»: made by the choice of that name in a document (rule A-59).
    "without" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_contracts_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_contracts_kind_check" CHECK ("kind" IN ('supplier', 'customer')),
    CONSTRAINT "erp_contracts_name_check" CHECK (btrim("name") <> ''),
    CONSTRAINT "erp_contracts_term_check" CHECK ("validTo" IS NULL OR "date" IS NULL OR "validTo" >= "date"),
    CONSTRAINT "erp_contracts_without_check" CHECK (NOT "without" OR ("number" = '' AND "date" IS NULL AND "validTo" IS NULL))
);
-- What a document names: its contract is of its own organization, counterparty and kind.
CREATE UNIQUE INDEX "erp_contracts_party_key" ON "erp_contracts"("organizationId", "id", "legalEntityId", "counterpartyId");
CREATE UNIQUE INDEX "erp_contracts_without_key" ON "erp_contracts"("organizationId", "legalEntityId", "counterpartyId", "kind") WHERE "without";
CREATE INDEX "erp_contracts_counterparty_idx" ON "erp_contracts"("organizationId", "counterpartyId", "legalEntityId");

ALTER TABLE "erp_contracts" ADD CONSTRAINT "erp_contracts_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_contracts" ADD CONSTRAINT "erp_contracts_legal_entity_fkey"
  FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_contracts" ADD CONSTRAINT "erp_contracts_counterparty_fkey"
  FOREIGN KEY ("organizationId", "counterpartyId") REFERENCES "companies"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE TRIGGER erp_contracts_delete_guard BEFORE DELETE ON "erp_contracts"
  FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();
CREATE TRIGGER erp_contracts_no_truncate BEFORE TRUNCATE ON "erp_contracts"
  FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

ALTER TABLE "erp_documents" ADD COLUMN "contractId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_contract_check" CHECK ("contractId" IS NULL OR "counterpartyId" IS NOT NULL);
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_contract_fkey"
  FOREIGN KEY ("organizationId", "contractId", "legalEntityId", "counterpartyId")
  REFERENCES "erp_contracts"("organizationId", "id", "legalEntityId", "counterpartyId") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE INDEX "erp_documents_contract_idx" ON "erp_documents"("organizationId", "contractId");

-- What happened, in manats, without accounts: «purchase.goods» — the goods of a receipt without VAT, «purchase.vat» — its
-- VAT. The kind says which two roles of accounts the entry has.
CREATE TABLE "erp_facts" (
    "organizationId" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "date" TIMESTAMP(0) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "itemId" TEXT,
    "costItemId" TEXT,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "erp_facts_pkey" PRIMARY KEY ("organizationId", "postingId", "lineNo"),
    CONSTRAINT "erp_facts_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_facts_kind_check" CHECK ("kind" IN ('purchase.goods', 'purchase.vat')),
    CONSTRAINT "erp_facts_amount_check" CHECK ("amount" <> 0)
);
CREATE INDEX "erp_facts_document_idx" ON "erp_facts"("organizationId", "documentId");
CREATE INDEX "erp_facts_date_idx" ON "erp_facts"("organizationId", "date");

-- The settlements (rule R-01): the debt by counterparty, contract and settlement document, with VAT in one sum.
CREATE TABLE "erp_settlements" (
    "organizationId" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    -- «Kontragentlə hesablaşma sənədi»: the invoice the debt stands on.
    "settlementDocumentId" TEXT NOT NULL,
    "debtKind" TEXT NOT NULL,
    "date" TIMESTAMP(0) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "erp_settlements_pkey" PRIMARY KEY ("organizationId", "postingId", "lineNo"),
    CONSTRAINT "erp_settlements_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_settlements_side_check" CHECK ("side" IN ('supplier', 'customer')),
    CONSTRAINT "erp_settlements_kind_check" CHECK ("debtKind" IN ('debt', 'advance')),
    CONSTRAINT "erp_settlements_amount_check" CHECK ("amount" <> 0)
);
CREATE INDEX "erp_settlements_document_idx" ON "erp_settlements"("organizationId", "documentId");
CREATE INDEX "erp_settlements_debt_idx" ON "erp_settlements"("organizationId", "side", "counterpartyId", "contractId", "settlementDocumentId");

-- The VAT of an invoice (rule P-02): «начислено» by the receipt; «оплачено» and «зачтено» come with their documents.
CREATE TABLE "erp_vat_events" (
    "organizationId" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "settlementDocumentId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "date" TIMESTAMP(0) NOT NULL,
    -- Without VAT, everywhere in this book.
    "amount" DECIMAL(18,2) NOT NULL,
    "vat" DECIMAL(18,2) NOT NULL,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "erp_vat_events_pkey" PRIMARY KEY ("organizationId", "postingId", "lineNo"),
    CONSTRAINT "erp_vat_events_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_vat_events_side_check" CHECK ("side" IN ('purchase', 'sale')),
    CONSTRAINT "erp_vat_events_event_check" CHECK ("event" IN ('charged', 'paid', 'recognized')),
    CONSTRAINT "erp_vat_events_amount_check" CHECK ("amount" <> 0 OR "vat" <> 0)
);
CREATE INDEX "erp_vat_events_document_idx" ON "erp_vat_events"("organizationId", "documentId");
CREATE INDEX "erp_vat_events_settlement_idx" ON "erp_vat_events"("organizationId", "settlementDocumentId");

ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_posting_fkey"
  FOREIGN KEY ("organizationId", "postingId") REFERENCES "erp_postings"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_settlements" ADD CONSTRAINT "erp_settlements_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_settlements" ADD CONSTRAINT "erp_settlements_posting_fkey"
  FOREIGN KEY ("organizationId", "postingId") REFERENCES "erp_postings"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_settlements" ADD CONSTRAINT "erp_settlements_contract_fkey"
  FOREIGN KEY ("organizationId", "contractId", "legalEntityId", "counterpartyId")
  REFERENCES "erp_contracts"("organizationId", "id", "legalEntityId", "counterpartyId") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_settlements" ADD CONSTRAINT "erp_settlements_settlement_document_fkey"
  FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_vat_events" ADD CONSTRAINT "erp_vat_events_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_vat_events" ADD CONSTRAINT "erp_vat_events_posting_fkey"
  FOREIGN KEY ("organizationId", "postingId") REFERENCES "erp_postings"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_vat_events" ADD CONSTRAINT "erp_vat_events_settlement_document_fkey"
  FOREIGN KEY ("organizationId", "settlementDocumentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- A line of money is taken only to a posting of its own transaction and its own document; below zero only in a storno,
-- a storno of a document, a correction of value or a return — as the lines of the quantities are.
CREATE FUNCTION erp_money_line_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  head RECORD;
BEGIN
  SELECT "kind", "txid", "documentId" INTO head FROM public."erp_postings"
   WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."postingId";
  IF NOT FOUND OR head."txid" <> pg_current_xact_id() OR NEW."txid" <> pg_current_xact_id() THEN
    RAISE EXCEPTION 'A line of % is taken only to a posting of its own transaction', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF head."documentId" <> NEW."documentId" THEN
    RAISE EXCEPTION 'A line of % names another document than its posting', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."amount" < 0 OR COALESCE((to_jsonb(NEW) ->> 'vat')::numeric, 0) < 0) AND head."kind" NOT IN ('storno', 'document_storno', 'cost_adjustment', 'return') THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- When the transaction ends, the books of a posting say what its facts say: the debt to the suppliers is the sum of the
-- purchase with VAT, «начислено» is its two parts. Asked once a posting, whatever number of lines it has.
CREATE FUNCTION erp_posting_money_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_goods numeric; v_vat numeric; v_owed numeric; v_charged numeric; v_charged_vat numeric;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.goods'), 0), COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.vat'), 0)
    INTO v_goods, v_vat FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM("amount"), 0) INTO v_owed FROM public."erp_settlements"
   WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "side" = 'supplier' AND "debtKind" = 'debt';
  SELECT COALESCE(SUM("amount"), 0), COALESCE(SUM("vat"), 0) INTO v_charged, v_charged_vat FROM public."erp_vat_events"
   WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "side" = 'purchase' AND "event" = 'charged';
  IF v_owed <> v_goods + v_vat OR v_charged <> v_goods OR v_charged_vat <> v_vat THEN
    RAISE EXCEPTION 'The books of posting % do not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_money_agrees';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER erp_postings_money_agrees AFTER INSERT ON "erp_postings"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION erp_posting_money_check();

DO $$
DECLARE
  book text;
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  FOREACH book IN ARRAY ARRAY['erp_facts', 'erp_settlements', 'erp_vat_events'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION erp_money_line_check()', book || '_check', book);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION erp_book_append_only()', book || '_append_only', book);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate()', book || '_no_truncate', book);
    IF app_owner IS NOT NULL AND app_owner <> current_user THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM %I', book, app_owner);
    END IF;
  END LOOP;
END $$;

-- The account of a document's day (rules A-42, A-43), as src/lib/erp/account-rules.ts says it for the screen: the kind
-- first, then the organization, of equals the rule that starts last; no row fits — the program's own; none — NULL.
CREATE FUNCTION acc_program_account(p_role TEXT, p_group TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT own.code FROM (VALUES
    ('stock', 'goods', '205.01'), ('inputVat', 'goods', '241.03'), ('income', 'goods', '601.01.1'), ('expense', 'goods', '701.01'), ('saleVat', 'goods', '701.05.1'),
    ('stock', 'materials', '201.01'), ('inputVat', 'materials', '241.03'),
    ('inputVat', 'services', '241.04'), ('income', 'services', '601.01.1'), ('expense', 'services', '701.01'), ('saleVat', 'services', '701.05.1'),
    ('supplier', '', '531.01'), ('advanceOut', '', '243.01'), ('customer', '', '211.01'), ('advanceIn', '', '543.01')
  ) AS own(role, kind, code)
  WHERE own.role = p_role AND own.kind IN ('', COALESCE(NULLIF(p_group, ''), 'goods'))
$$;
CREATE FUNCTION acc_account_for(p_org TEXT, p_role TEXT, p_legal_entity TEXT, p_group TEXT, p_day DATE) RETURNS TEXT
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE((
    SELECT r."accountCode" FROM public."erp_account_rules" r
     WHERE r."organizationId" = p_org AND r."role" = p_role AND r."legalEntityId" IN ('', p_legal_entity) AND r."groupKey" IN ('', p_group)
       AND r."validFrom" <= p_day AND r."accountCode" IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public."erp_account_rules" later
          WHERE later."organizationId" = r."organizationId" AND later."role" = r."role" AND later."legalEntityId" = r."legalEntityId"
            AND later."groupKey" = r."groupKey" AND later."validFrom" = r."validFrom" AND later."revision" > r."revision")
     ORDER BY (CASE WHEN r."groupKey" <> '' THEN 2 ELSE 0 END) + (CASE WHEN r."legalEntityId" <> '' THEN 1 ELSE 0 END) DESC, r."validFrom" DESC
     LIMIT 1), public.acc_program_account(p_role, p_group))
$$;

-- The entries of the open days (rules P-01, D-1.2, D-1.9, D-3.3a, D-3.4): a fact in force and two accounts. Read, never
-- kept: another rule gives other entries at the next reading. A fact with one account missing has none — the row says
-- which role found nothing. `p_document` — of one document.
CREATE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "kind" TEXT, "itemId" TEXT, "itemKind" TEXT, "amount" NUMERIC, "quantity" NUMERIC,
               "debitRole" TEXT, "creditRole" TEXT, "debit" TEXT, "credit" TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH roles(kind, debit_role, credit_role) AS (VALUES ('purchase.goods', 'stock', 'supplier'), ('purchase.vat', 'inputVat', 'supplier')),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", f."kind", f."itemId", COALESCE(p."erpKind", 'goods') AS item_kind, SUM(f."amount") AS amount
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", f."kind", f."itemId", p."erpKind"
    HAVING SUM(f."amount") <> 0
  ),
  side AS (
    SELECT DISTINCT fact."legalEntityId" AS entity, fact.item_kind, fact."date"::date AS day, r.kind, r.debit_role, r.credit_role
      FROM fact JOIN roles r ON r.kind = fact."kind"
  ),
  account AS (
    SELECT side.*, public.acc_account_for(p_org, side.debit_role, side.entity, side.item_kind, side.day) AS debit,
           public.acc_account_for(p_org, side.credit_role, side.entity, '', side.day) AS credit
      FROM side
  ),
  moved AS (
    SELECT m."documentId", m."itemId", m."date", SUM(m."quantity") AS quantity
      FROM public."wh_stock_moves" m
     WHERE m."organizationId" = p_org AND m."date" >= p_from AND m."date" < p_to + 1 AND (p_document IS NULL OR m."documentId" = p_document)
     GROUP BY m."documentId", m."itemId", m."date"
  )
  SELECT fact."documentId", fact."legalEntityId", fact."date"::timestamp, fact."kind", fact."itemId", fact.item_kind, fact.amount,
         CASE WHEN fact."kind" = 'purchase.goods' THEN moved.quantity END,
         account.debit_role, account.credit_role, account.debit, account.credit
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact."date"::date AND account.kind = fact."kind"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
$$;

-- The documents posted before this card stand on «Без договора»: they are opened, corrected and given their e-qaimə as
-- before. One tenant at a time: the tables have no way around it.
DO $$
DECLARE
  tenant TEXT;
  was TEXT := COALESCE(current_setting('app.org_id', true), '');
BEGIN
  FOR tenant IN SELECT "id" FROM public."organizations" ORDER BY "id" LOOP
    PERFORM set_config('app.org_id', tenant, true);
    INSERT INTO public."erp_contracts" ("organizationId", "id", "legalEntityId", "counterpartyId", "kind", "name", "without")
    SELECT DISTINCT d."organizationId", 'without:' || md5(d."legalEntityId" || '|' || d."counterpartyId" || '|' || d."kind"), d."legalEntityId", d."counterpartyId",
           CASE d."kind" WHEN 'receipt' THEN 'supplier' ELSE 'customer' END, 'Müqaviləsiz', true
      FROM public."erp_documents" d
     WHERE d."organizationId" = tenant AND d."kind" IN ('receipt', 'sale') AND d."state" = 'posted' AND d."counterpartyId" IS NOT NULL;
    UPDATE public."erp_documents" d SET "contractId" = c."id"
      FROM public."erp_contracts" c
     WHERE d."organizationId" = tenant AND c."organizationId" = tenant AND c."without" AND c."legalEntityId" = d."legalEntityId" AND c."counterpartyId" = d."counterpartyId"
       AND c."kind" = CASE d."kind" WHEN 'receipt' THEN 'supplier' ELSE 'customer' END
       AND d."kind" IN ('receipt', 'sale') AND d."state" = 'posted' AND d."contractId" IS NULL;
  END LOOP;
  PERFORM set_config('app.org_id', was, true);
END $$;

ALTER TABLE "erp_contracts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_contracts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_facts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_facts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_settlements" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_vat_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_vat_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_contracts"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "erp_facts"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "erp_settlements"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "erp_vat_events"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- «Операция, введенная вручную» and «Сторно документа» (ERP card 027; rules D-4.1–D-4.7): one document of «Бухгалтерия»
-- in two kinds. The first writes entries and nothing else; the second takes back, on its own day, everything another
-- document has in the books — with a minus, the sides where they were.
--
-- No Prisma relation to "organizations": the foreign keys live here, so the generated client does not grow.
SET LOCAL lock_timeout = '10s';

-- The document. «Содержание»; «Сторнируемый документ» is the document it is made from.
ALTER TABLE "erp_documents" ADD COLUMN "content" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check"
  CHECK ("operation" IS NULL OR "operation" = 'goods' AND "kind" <> 'operation' OR "operation" IN ('manual', 'reversal') AND "kind" = 'operation');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_reversal_check"
  CHECK ("kind" <> 'operation' OR "operation" IS NOT NULL AND ("operation" = 'reversal') = ("basedOnId" IS NOT NULL));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_content_check" CHECK ("content" = '' OR "kind" = 'operation');

-- What is written in an «Операция»: the accounts by code, under each its analytics — [{"id","kind","text"}], the name as
-- it was then. A side is empty only against an off-balance account.
CREATE TABLE "erp_operation_lines" (
    "organizationId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "debit" TEXT,
    "credit" TEXT,
    "debitAbout" JSONB NOT NULL DEFAULT '[]',
    "creditAbout" JSONB NOT NULL DEFAULT '[]',
    "debitQuantity" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "creditQuantity" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "erp_operation_lines_pkey" PRIMARY KEY ("organizationId", "documentId", "lineNo"),
    CONSTRAINT "erp_operation_lines_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_operation_lines_side_check" CHECK ("debit" IS NOT NULL OR "credit" IS NOT NULL),
    CONSTRAINT "erp_operation_lines_about_check" CHECK (jsonb_typeof("debitAbout") = 'array' AND jsonb_typeof("creditAbout") = 'array'),
    CONSTRAINT "erp_operation_lines_figures_check" CHECK ("amount" > 0 AND "debitQuantity" >= 0 AND "creditQuantity" >= 0)
);

-- The entries that are kept, not read from the facts. `manual` — «Операции, введенные вручную»: a line of its own in the
-- checks against the books (rule D-4.3).
CREATE TABLE "acc_entries" (
    "organizationId" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "date" TIMESTAMP(0) NOT NULL,
    "manual" BOOLEAN NOT NULL DEFAULT true,
    -- The line of the document it repeats.
    "rowNo" INTEGER NOT NULL,
    "debit" TEXT,
    "credit" TEXT,
    "debitAbout" JSONB NOT NULL DEFAULT '[]',
    "creditAbout" JSONB NOT NULL DEFAULT '[]',
    "debitQuantity" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "creditQuantity" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "acc_entries_pkey" PRIMARY KEY ("organizationId", "postingId", "lineNo"),
    CONSTRAINT "acc_entries_line_check" CHECK ("lineNo" >= 1 AND "rowNo" >= 1),
    CONSTRAINT "acc_entries_side_check" CHECK ("debit" IS NOT NULL OR "credit" IS NOT NULL),
    CONSTRAINT "acc_entries_amount_check" CHECK ("amount" <> 0)
);
CREATE INDEX "acc_entries_document_idx" ON "acc_entries"("organizationId", "documentId");
CREATE INDEX "acc_entries_date_idx" ON "acc_entries"("organizationId", "date");

ALTER TABLE "erp_operation_lines" ADD CONSTRAINT "erp_operation_lines_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_operation_lines" ADD CONSTRAINT "erp_operation_lines_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "acc_entries" ADD CONSTRAINT "acc_entries_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "acc_entries" ADD CONSTRAINT "acc_entries_posting_fkey"
  FOREIGN KEY ("organizationId", "postingId") REFERENCES "erp_postings"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- An account an entry stands on is not taken out of the chart.
DO $$
DECLARE
  book text;
  side text;
BEGIN
  FOREACH book IN ARRAY ARRAY['erp_operation_lines', 'acc_entries'] LOOP
    FOREACH side IN ARRAY ARRAY['debit', 'credit'] LOOP
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY ("organizationId", %I) REFERENCES public."erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION', book, book || '_' || side || '_fkey', side);
    END LOOP;
  END LOOP;
END $$;

-- An entry is taken only to a posting of its own transaction and its own document, and only to one of an «Операция» or of
-- the storno of a document; below zero — only where a storno is (rule D-4.4).
CREATE FUNCTION acc_entry_check() RETURNS TRIGGER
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
  IF head."kind" NOT IN ('manual', 'document_storno', 'storno') THEN
    RAISE EXCEPTION 'A posting of kind % keeps no entries of its own', head."kind" USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."amount" < 0 OR NEW."debitQuantity" < 0 OR NEW."creditQuantity" < 0) AND head."kind" NOT IN ('storno', 'document_storno') THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER acc_entries_check BEFORE INSERT ON "acc_entries" FOR EACH ROW EXECUTE FUNCTION acc_entry_check();
CREATE TRIGGER acc_entries_append_only BEFORE UPDATE OR DELETE ON "acc_entries" FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER acc_entries_no_truncate BEFORE TRUNCATE ON "acc_entries" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- An «Операция» changes the entries and nothing else: the warehouses, the cost, the debts and the VAT of invoices stay as
-- they were (rule D-4.3).
CREATE FUNCTION erp_manual_posting_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."wh_stock_moves" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id")
     OR EXISTS (SELECT 1 FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id")
     OR EXISTS (SELECT 1 FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id")
     OR EXISTS (SELECT 1 FROM public."erp_settlements" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id")
     OR EXISTS (SELECT 1 FROM public."erp_vat_events" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id") THEN
    RAISE EXCEPTION 'An operation entered by hand (%) moves the books of documents', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_manual_entries_only';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER erp_postings_manual_entries_only AFTER INSERT ON "erp_postings"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."kind" = 'manual') EXECUTE FUNCTION erp_manual_posting_check();

DO $$
DECLARE
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  IF app_owner IS NOT NULL AND app_owner <> current_user THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."acc_entries" FROM %I', app_owner);
  END IF;
END $$;

-- The storno of a document takes the same accounts as the document itself, whatever rules stand on its own day: a fact of
-- it names the day whose rules it goes by. '' — the day of the fact.
ALTER TABLE "erp_facts" ADD COLUMN "rulesDay" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_rules_day_check" CHECK ("rulesDay" = '' OR "rulesDay" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');

-- The value of a posting and its facts. A document of «Бухгалтерия» takes back documents of any kind, so it is asked what
-- holds for all of them: what came to the batches is the goods and what was moved, what left them is the cost.
CREATE OR REPLACE FUNCTION erp_posting_value_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_kind TEXT;
  v_in numeric; v_out numeric; v_goods numeric; v_cost numeric; v_moved numeric; v_facts bigint; v_all bigint;
BEGIN
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('purchase.goods', 'surplus.goods', 'opening.goods')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('sale.cost', 'transfer.goods', 'writeoff.cost', 'requisition.cost')), 0),
         COALESCE(SUM("amount") FILTER (WHERE "kind" = 'transfer.goods'), 0),
         COUNT(*) FILTER (WHERE "kind" IN ('surplus.goods', 'opening.goods', 'writeoff.cost', 'requisition.cost')), COUNT(*)
    INTO v_goods, v_cost, v_moved, v_facts, v_all FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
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
  -- A document posted before its facts were kept has none to take back: the storno of its value alone passes.
  IF NEW."kind" = 'storno' AND v_facts = 0 AND v_kind IN ('surplus', 'opening', 'writeoff', 'requisition') OR v_kind = 'operation' AND v_all = 0 THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM("amount") FILTER (WHERE "direction" = 'in'), 0), COALESCE(SUM("amount") FILTER (WHERE "direction" = 'out'), 0)
    INTO v_in, v_out FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF (v_kind IN ('receipt', 'surplus', 'opening') AND v_in <> v_goods) OR (v_kind IN ('sale', 'transfer', 'writeoff', 'requisition') AND v_out <> v_cost)
     OR (v_kind = 'transfer' AND v_in <> v_out) OR (v_kind = 'operation' AND (v_out <> v_cost OR v_in <> v_goods + v_moved)) THEN
    RAISE EXCEPTION 'The value of posting % does not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  RETURN NULL;
END;
$$;

-- The entries of the open days, each by the rules of its own day or of the day its fact names.
CREATE OR REPLACE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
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
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId", fact."costItemId", fact."vatRate"
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact.day AND account.kind = fact."kind" AND account.own = fact."account"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
$$;

-- Every entry of a stretch of days, of the documents and of the ones entered by hand: what a balance of an account is
-- counted from. A fact that waits for an account is not here yet.
CREATE FUNCTION acc_ledger(p_org TEXT, p_from DATE, p_to DATE)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "debit" TEXT, "credit" TEXT, "amount" NUMERIC, "manual" BOOLEAN)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r."documentId", r."legalEntityId", r."date", r."debit", r."credit", r."amount", false
    FROM public.acc_reflection(p_org, p_from, p_to) r WHERE r."debit" IS NOT NULL AND r."credit" IS NOT NULL
  UNION ALL
  SELECT e."documentId", e."legalEntityId", e."date"::timestamp, e."debit", e."credit", SUM(e."amount"), e."manual"
    FROM public."acc_entries" e
   WHERE e."organizationId" = p_org AND e."date" >= p_from AND e."date" < p_to + 1
   GROUP BY e."documentId", e."legalEntityId", e."date", e."debit", e."credit", e."manual" HAVING SUM(e."amount") <> 0
$$;

ALTER TABLE "erp_operation_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_operation_lines" FORCE ROW LEVEL SECURITY;
ALTER TABLE "acc_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "acc_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_operation_lines"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "acc_entries"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

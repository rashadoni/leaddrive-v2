-- ERP card 025 (scripts/erp/README.md): what goods cost. The book of value — the batch a sum came with and what left of
-- it —, its total by batch, the cost as a fact of a sale and of a transfer, and the day the cost is kept from.
--
-- No Prisma relation to "organizations": the foreign key lives here, so the generated client does not grow.
SET LOCAL lock_timeout = '3s';

-- «Учёт себестоимости товаров ведётся с»: the first day of a month. Empty — the documents carry quantities only.
ALTER TABLE "erp_posting_settings" ADD COLUMN "costFrom" DATE;
ALTER TABLE "erp_posting_settings" ADD CONSTRAINT "erp_posting_settings_cost_from_check" CHECK ("costFrom" IS NULL OR EXTRACT(DAY FROM "costFrom") = 1);

-- «По ФИФО» is the way the first version counts (gate 021, 2026-12-24): a record written while «По средней» stood as the
-- only one was never used by a document. One tenant at a time: the tables have no way around it.
ALTER TABLE "erp_accounting_policies" ALTER COLUMN "stockValuation" SET DEFAULT 'fifo';
DO $$
DECLARE
  tenant TEXT;
  was TEXT := COALESCE(current_setting('app.org_id', true), '');
BEGIN
  FOR tenant IN SELECT "id" FROM public."organizations" ORDER BY "id" LOOP
    PERFORM set_config('app.org_id', tenant, true);
    UPDATE public."erp_accounting_policies" SET "stockValuation" = 'fifo' WHERE "organizationId" = tenant AND "stockValuation" = 'average';
  END LOOP;
  PERFORM set_config('app.org_id', was, true);
END $$;

-- The book of value: only ever added to, as the book of quantities. A batch is the document that brought the goods.
CREATE TABLE "wh_value_entries" (
    "organizationId" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    -- The cost is one for the organization, not for a warehouse: the area is always empty in the first version.
    "costScopeId" TEXT NOT NULL DEFAULT '',
    -- '' — the goods left with no batch to take from: a quantity whose cost is not known.
    "layerId" TEXT NOT NULL DEFAULT '',
    "date" TIMESTAMP(0) NOT NULL,
    "direction" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "wh_value_entries_pkey" PRIMARY KEY ("organizationId", "postingId", "lineNo"),
    CONSTRAINT "wh_value_entries_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "wh_value_entries_scope_check" CHECK ("costScopeId" = ''),
    CONSTRAINT "wh_value_entries_direction_check" CHECK ("direction" IN ('in', 'out')),
    CONSTRAINT "wh_value_entries_empty_check" CHECK ("quantity" <> 0 OR "amount" <> 0),
    CONSTRAINT "wh_value_entries_no_layer_check" CHECK ("layerId" <> '' OR "amount" = 0)
);
CREATE INDEX "wh_value_entries_document_idx" ON "wh_value_entries"("organizationId", "documentId");
CREATE INDEX "wh_value_entries_item_idx" ON "wh_value_entries"("organizationId", "legalEntityId", "itemId", "date");

-- The total of the book: what is left of each batch now. Written only by the book's trigger.
CREATE TABLE "wh_value_balances" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "costScopeId" TEXT NOT NULL DEFAULT '',
    "layerId" TEXT NOT NULL DEFAULT '',
    "quantity" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,

    CONSTRAINT "wh_value_balances_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "itemId", "costScopeId", "layerId")
);
-- What a document asks for: the batches with something left.
CREATE INDEX "wh_value_balances_left_idx" ON "wh_value_balances"("organizationId", "legalEntityId", "itemId") WHERE "quantity" <> 0 OR "amount" <> 0;

ALTER TABLE "wh_value_entries" ADD CONSTRAINT "wh_value_entries_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wh_value_entries" ADD CONSTRAINT "wh_value_entries_posting_fkey"
  FOREIGN KEY ("organizationId", "postingId") REFERENCES "erp_postings"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "wh_value_balances" ADD CONSTRAINT "wh_value_balances_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The cost as a fact (rules B-508, B-423, B-704): a line for each batch, with its quantity. A quantity without a sum
-- is an entry too: the last kopecks of a batch may have gone before it.
ALTER TABLE "erp_facts" ADD COLUMN "layerId" TEXT NOT NULL DEFAULT '', ADD COLUMN "quantity" DECIMAL(15,3);
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_kind_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_kind_check" CHECK ("kind" IN ('purchase.goods', 'purchase.vat', 'sale.cost', 'transfer.goods'));
ALTER TABLE "erp_facts" DROP CONSTRAINT "erp_facts_amount_check";
ALTER TABLE "erp_facts" ADD CONSTRAINT "erp_facts_amount_check" CHECK ("amount" <> 0 OR COALESCE("quantity", 0) <> 0);

-- A line of value is taken to a posting of its own transaction and its own document; below zero only where a
-- quantity may be. A batch it names is a document of the same tenant.
CREATE FUNCTION wh_value_entry_check() RETURNS TRIGGER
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
  IF (NEW."quantity" < 0 OR NEW."amount" < 0) AND head."kind" NOT IN ('storno', 'document_storno', 'cost_adjustment', 'return') THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."layerId" <> '' AND NEW."layerId" <> NEW."documentId"
     AND NOT EXISTS (SELECT 1 FROM public."erp_documents" WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."layerId") THEN
    RAISE EXCEPTION 'A line of % names a batch that is not there', TG_TABLE_NAME USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION wh_value_balances_follow() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  org TEXT := public.erp_require_org();
BEGIN
  IF EXISTS (SELECT 1 FROM valued WHERE "organizationId" <> org) THEN
    RAISE EXCEPTION 'wh_value_entries of another tenant' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public."wh_value_balances" ("organizationId", "legalEntityId", "itemId", "costScopeId", "layerId", "quantity", "amount")
  SELECT "organizationId", "legalEntityId", "itemId", "costScopeId", "layerId",
         SUM(CASE "direction" WHEN 'in' THEN "quantity" ELSE -"quantity" END), SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END)
    FROM valued GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4, 5
  ON CONFLICT ("organizationId", "legalEntityId", "itemId", "costScopeId", "layerId")
  DO UPDATE SET "quantity" = public."wh_value_balances"."quantity" + EXCLUDED."quantity", "amount" = public."wh_value_balances"."amount" + EXCLUDED."amount";
  RETURN NULL;
END;
$$;

CREATE TRIGGER wh_value_entries_check BEFORE INSERT ON "wh_value_entries" FOR EACH ROW EXECUTE FUNCTION wh_value_entry_check();
CREATE TRIGGER wh_value_entries_append_only BEFORE UPDATE OR DELETE ON "wh_value_entries" FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER wh_value_entries_no_truncate BEFORE TRUNCATE ON "wh_value_entries" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();
CREATE TRIGGER wh_value_entries_balances AFTER INSERT ON "wh_value_entries"
  REFERENCING NEW TABLE AS valued FOR EACH STATEMENT EXECUTE FUNCTION wh_value_balances_follow();
CREATE TRIGGER wh_value_balances_delete_guard BEFORE DELETE ON "wh_value_balances" FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();
CREATE TRIGGER wh_value_balances_no_truncate BEFORE TRUNCATE ON "wh_value_balances" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- When the transaction ends, a posting that carries value says one thing in all its books: the value moves as many
-- goods as the warehouses do, a receipt's batch costs what its goods cost, and a sale's cost is what left the batches.
CREATE FUNCTION erp_posting_value_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_kind TEXT;
  v_in numeric; v_out numeric; v_goods numeric; v_cost numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id") THEN
    IF EXISTS (SELECT 1 FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id" AND "kind" IN ('sale.cost', 'transfer.goods')) THEN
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
  SELECT COALESCE(SUM("amount") FILTER (WHERE "direction" = 'in'), 0), COALESCE(SUM("amount") FILTER (WHERE "direction" = 'out'), 0)
    INTO v_in, v_out FROM public."wh_value_entries" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  SELECT COALESCE(SUM("amount") FILTER (WHERE "kind" = 'purchase.goods'), 0), COALESCE(SUM("amount") FILTER (WHERE "kind" IN ('sale.cost', 'transfer.goods')), 0)
    INTO v_goods, v_cost FROM public."erp_facts" WHERE "organizationId" = NEW."organizationId" AND "postingId" = NEW."id";
  IF (v_kind = 'receipt' AND v_in <> v_goods) OR (v_kind IN ('sale', 'transfer') AND v_out <> v_cost) OR (v_kind = 'transfer' AND v_in <> v_out) THEN
    RAISE EXCEPTION 'The value of posting % does not agree with its facts', NEW."id" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_postings_value_agrees';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER erp_postings_value_agrees AFTER INSERT ON "erp_postings"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION erp_posting_value_check();

DO $$
DECLARE
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  IF app_owner IS NOT NULL AND app_owner <> current_user THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."wh_value_entries" FROM %I', app_owner);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public."wh_value_balances" FROM %I', app_owner);
  END IF;
END $$;

-- The entries of the open days, with the cost: one entry a batch (rules B-508, B-704), «Дт получателя Кт отправителя» of
-- a transfer (B-423). Both sides of a cost stand on accounts of the goods themselves. The function gives two more
-- columns, so it is made anew; the running release asks its columns by name.
DROP FUNCTION acc_reflection(TEXT, DATE, DATE, TEXT);
CREATE FUNCTION acc_reflection(p_org TEXT, p_from DATE, p_to DATE, p_document TEXT DEFAULT NULL)
RETURNS TABLE ("documentId" TEXT, "legalEntityId" TEXT, "date" TIMESTAMP, "kind" TEXT, "itemId" TEXT, "itemKind" TEXT, "amount" NUMERIC, "quantity" NUMERIC,
               "debitRole" TEXT, "creditRole" TEXT, "debit" TEXT, "credit" TEXT, "layerId" TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH roles(kind, debit_role, credit_role, credit_of_goods) AS (VALUES
    ('purchase.goods', 'stock', 'supplier', false), ('purchase.vat', 'inputVat', 'supplier', false),
    ('sale.cost', 'expense', 'stock', true), ('transfer.goods', 'stock', 'stock', true)),
  fact AS (
    SELECT f."documentId", f."legalEntityId", f."date", f."kind", f."itemId", f."layerId", COALESCE(p."erpKind", 'goods') AS item_kind, SUM(f."amount") AS amount, SUM(f."quantity") AS quantity
      FROM public."erp_facts" f LEFT JOIN public."products" p ON p."organizationId" = f."organizationId" AND p."id" = f."itemId"
     WHERE f."organizationId" = p_org AND f."date" >= p_from AND f."date" < p_to + 1 AND (p_document IS NULL OR f."documentId" = p_document)
     GROUP BY f."documentId", f."legalEntityId", f."date", f."kind", f."itemId", f."layerId", p."erpKind"
    HAVING SUM(f."amount") <> 0 OR COALESCE(SUM(f."quantity"), 0) <> 0
  ),
  side AS (
    SELECT DISTINCT fact."legalEntityId" AS entity, fact.item_kind, fact."date"::date AS day, r.kind, r.debit_role, r.credit_role, r.credit_of_goods
      FROM fact JOIN roles r ON r.kind = fact."kind"
  ),
  account AS (
    SELECT side.*, public.acc_account_for(p_org, side.debit_role, side.entity, side.item_kind, side.day) AS debit,
           public.acc_account_for(p_org, side.credit_role, side.entity, CASE WHEN side.credit_of_goods THEN side.item_kind ELSE '' END, side.day) AS credit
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
         account.debit_role, account.credit_role, account.debit, account.credit, fact."layerId"
    FROM fact
    JOIN account ON account.entity = fact."legalEntityId" AND account.item_kind = fact.item_kind AND account.day = fact."date"::date AND account.kind = fact."kind"
    LEFT JOIN moved ON moved."documentId" = fact."documentId" AND moved."itemId" = fact."itemId" AND moved."date" = fact."date"
$$;

ALTER TABLE "wh_value_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wh_value_entries" FORCE ROW LEVEL SECURITY;
ALTER TABLE "wh_value_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wh_value_balances" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "wh_value_entries"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "wh_value_balances"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- ERP card 015 (scripts/erp/README.md): «Поступление» and the ground of posting. The head of a posting, the book of
-- quantities (only ever added to) and its total by organization, item and warehouse; the receipt that answers a
-- repeated press; the fields of the receipt's head on the documents' table.
--
-- No Prisma relation to "organizations": the foreign key lives here, so the generated client does not grow.
SET LOCAL lock_timeout = '3s';

-- «Поступление»: the kind of operation, the counterparty, the warehouse, the supplier's invoice «Накладная №» and «от»
-- (e-qaimə); the number of the document's last posting.
ALTER TABLE "erp_documents"
  ADD COLUMN "operation" TEXT,
  ADD COLUMN "counterpartyId" TEXT,
  ADD COLUMN "warehouseId" TEXT,
  ADD COLUMN "incomingNumber" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "incomingDate" DATE,
  ADD COLUMN "postingNo" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check" CHECK ("operation" IS NULL OR "operation" IN ('goods'));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_incoming_number_check" CHECK ("incomingNumber" = '' OR "incomingNumber" ~ '^MT[0-9]{12}$');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_posting_no_check" CHECK ("postingNo" >= 0);
-- A warehouse or a counterparty a document names stays.
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_warehouse_fkey"
  FOREIGN KEY ("organizationId", "warehouseId") REFERENCES "erp_warehouses"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_counterparty_fkey"
  FOREIGN KEY ("organizationId", "counterpartyId") REFERENCES "companies"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- The head of a posting. Eight kinds; «учётное» (accounting) or «техническое» (the pair of a correction).
CREATE TABLE "erp_postings" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "postingNo" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "accounting" BOOLEAN NOT NULL,
    "date" TIMESTAMP(0) NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_postings_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_postings_no_check" CHECK ("postingNo" >= 1),
    CONSTRAINT "erp_postings_kind_check" CHECK ("kind" IN ('regular', 'storno', 'opening', 'cost_adjustment', 'vat_offset', 'manual', 'document_storno', 'return'))
);
-- A document is posted once for each number: a second press finds the first.
CREATE UNIQUE INDEX "erp_postings_document_no_key" ON "erp_postings"("organizationId", "documentId", "postingNo");

-- The book of quantities: what came to a warehouse and what left it, line by line.
CREATE TABLE "wh_stock_moves" (
    "organizationId" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "date" TIMESTAMP(0) NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "wh_stock_moves_pkey" PRIMARY KEY ("organizationId", "postingId", "lineNo"),
    CONSTRAINT "wh_stock_moves_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "wh_stock_moves_quantity_check" CHECK ("quantity" <> 0)
);
CREATE INDEX "wh_stock_moves_document_idx" ON "wh_stock_moves"("organizationId", "documentId");
CREATE INDEX "wh_stock_moves_stock_idx" ON "wh_stock_moves"("organizationId", "legalEntityId", "warehouseId", "itemId", "date");

-- The total of the book: what is on a warehouse now. Written only by the book's trigger.
CREATE TABLE "wh_balances" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL DEFAULT 0,

    CONSTRAINT "wh_balances_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "itemId", "warehouseId")
);

-- The answer to a pressed «Провести» / «Отменить проведение»: the same key gets the same answer.
CREATE TABLE "erp_posting_receipts" (
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "postingNo" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_posting_receipts_pkey" PRIMARY KEY ("organizationId", "key"),
    CONSTRAINT "erp_posting_receipts_key_check" CHECK (length("key") BETWEEN 8 AND 100),
    CONSTRAINT "erp_posting_receipts_action_check" CHECK ("action" IN ('post', 'unpost', 'mark'))
);

ALTER TABLE "erp_postings" ADD CONSTRAINT "erp_postings_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_postings" ADD CONSTRAINT "erp_postings_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "wh_stock_moves" ADD CONSTRAINT "wh_stock_moves_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wh_stock_moves" ADD CONSTRAINT "wh_stock_moves_posting_fkey"
  FOREIGN KEY ("organizationId", "postingId") REFERENCES "erp_postings"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "wh_balances" ADD CONSTRAINT "wh_balances_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_posting_receipts" ADD CONSTRAINT "erp_posting_receipts_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules of the books

-- UPDATE is never a correction: a storno is added. DELETE only in the cascade of the tenant's own deletion.
CREATE FUNCTION erp_book_append_only() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is append-only; UPDATE rejected', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF COALESCE(current_setting('app.erp_ledger_purge', true), '') = 'on'
     AND pg_trigger_depth() > 1
     AND NOT EXISTS (SELECT 1 FROM public."organizations" WHERE "id" = OLD."organizationId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only; DELETE rejected', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION erp_book_reject_truncate() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; TRUNCATE rejected', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

-- A posting belongs to the transaction that writes it.
CREATE FUNCTION erp_posting_own_transaction() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW."txid" := pg_current_xact_id();
  RETURN NEW;
END;
$$;

-- A line of the book is taken only to a posting of its own transaction; a quantity below zero only in a storno, a
-- storno of a document, a correction of value or a return.
CREATE FUNCTION wh_stock_move_check() RETURNS TRIGGER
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
  IF NEW."quantity" < 0 AND head."kind" NOT IN ('storno', 'document_storno', 'cost_adjustment', 'return') THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- The total follows the book, statement by statement, in the order of its keys. Stock is not written off below
-- what is there unless «Разрешить списание запасов при отсутствии остатков» is on (rule A-29; it cannot be yet).
-- It runs as the owner: the application role has no right to write the total itself. The owner may pass the tenant
-- policies, so the function checks the tenant by itself.
CREATE FUNCTION wh_balances_follow() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  org TEXT := public.erp_require_org();
BEGIN
  IF EXISTS (SELECT 1 FROM moved WHERE "organizationId" <> org) THEN
    RAISE EXCEPTION 'wh_stock_moves of another tenant' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public."wh_balances" ("organizationId", "legalEntityId", "itemId", "warehouseId", "quantity")
  SELECT "organizationId", "legalEntityId", "itemId", "warehouseId", SUM("quantity") FROM moved
   GROUP BY "organizationId", "legalEntityId", "itemId", "warehouseId"
   ORDER BY "organizationId", "legalEntityId", "itemId", "warehouseId"
  ON CONFLICT ("organizationId", "legalEntityId", "itemId", "warehouseId")
  DO UPDATE SET "quantity" = public."wh_balances"."quantity" + EXCLUDED."quantity";
  IF EXISTS (
    SELECT 1 FROM public."wh_balances" b
     WHERE b."organizationId" = org AND b."quantity" < 0
       AND (b."legalEntityId", b."itemId", b."warehouseId") IN (SELECT "legalEntityId", "itemId", "warehouseId" FROM moved)
  ) AND NOT COALESCE((SELECT "allowNegativeStock" FROM public."erp_posting_settings" WHERE "organizationId" = org), false) THEN
    RAISE EXCEPTION 'ERP_NEGATIVE_STOCK' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER erp_postings_own_transaction BEFORE INSERT ON "erp_postings"
  FOR EACH ROW EXECUTE FUNCTION erp_posting_own_transaction();
CREATE TRIGGER erp_postings_append_only BEFORE UPDATE OR DELETE ON "erp_postings"
  FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_postings_no_truncate BEFORE TRUNCATE ON "erp_postings"
  FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();
CREATE TRIGGER wh_stock_moves_check BEFORE INSERT ON "wh_stock_moves"
  FOR EACH ROW EXECUTE FUNCTION wh_stock_move_check();
CREATE TRIGGER wh_stock_moves_append_only BEFORE UPDATE OR DELETE ON "wh_stock_moves"
  FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER wh_stock_moves_no_truncate BEFORE TRUNCATE ON "wh_stock_moves"
  FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();
CREATE TRIGGER wh_stock_moves_balances AFTER INSERT ON "wh_stock_moves"
  REFERENCING NEW TABLE AS moved FOR EACH STATEMENT EXECUTE FUNCTION wh_balances_follow();
CREATE TRIGGER wh_balances_delete_guard BEFORE DELETE ON "wh_balances"
  FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();
CREATE TRIGGER wh_balances_no_truncate BEFORE TRUNCATE ON "wh_balances"
  FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();
CREATE TRIGGER erp_posting_receipts_append_only BEFORE UPDATE OR DELETE ON "erp_posting_receipts"
  FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();

-- The application role reads the books and adds to them; it changes and deletes nothing there, and it does not write
-- the total. Its name is the owner of a long-lived table, as 20260712210000 finds it; one role everywhere — nothing to do.
DO $$
DECLARE
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  IF app_owner IS NOT NULL AND app_owner <> current_user THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."erp_postings", public."wh_stock_moves", public."erp_posting_receipts" FROM %I', app_owner);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public."wh_balances" FROM %I', app_owner);
  END IF;
END $$;

ALTER TABLE "erp_postings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_postings" FORCE ROW LEVEL SECURITY;
ALTER TABLE "wh_stock_moves" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wh_stock_moves" FORCE ROW LEVEL SECURITY;
ALTER TABLE "wh_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wh_balances" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_posting_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_posting_receipts" FORCE ROW LEVEL SECURITY;

-- The books have no way around the tenant: without one a statement is refused, not answered with nothing.
CREATE POLICY tenant_isolation ON "erp_postings"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "wh_stock_moves"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "wh_balances"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "erp_posting_receipts"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- ERP card 031 (scripts/erp/README.md): the directories of money — the kind and the term of our bank accounts, the
-- articles of the cash flow, the days a debt may wait — and the book of money that «Банковские выписки» and «Кассовые
-- документы» read: what came to an account or the cash desk and what left it. The documents that write it come next.
--
-- No Prisma relation to "organizations": the foreign keys live here, so the generated client does not grow.
SET LOCAL lock_timeout = '10s';

-- Our bank accounts are the ones «Финансы» and «Договоры» keep: one list. «Вид счёта» (rule A-60), whose account it is,
-- when it was opened and closed (rule A-61). Empty organization — the account is of the only one there is.
ALTER TABLE "bank_accounts" ADD COLUMN "legalEntityId" TEXT;
ALTER TABLE "bank_accounts" ADD COLUMN "accountKind" TEXT NOT NULL DEFAULT 'settlement';
ALTER TABLE "bank_accounts" ADD COLUMN "openedOn" DATE;
ALTER TABLE "bank_accounts" ADD COLUMN "closedOn" DATE;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_kind_check" CHECK ("accountKind" IN ('settlement', 'deposit', 'loan', 'other', 'vat_deposit'));
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_term_check" CHECK ("openedOn" IS NULL OR "closedOn" IS NULL OR "closedOn" >= "openedOn");
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_legal_entity_fkey"
  FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- «Статьи движения денежных средств» (rules A-62, A-63). `key` — an article that came with the program, "" — a person's
-- own; `movement` — «Вид движения», "" — none.
CREATE TABLE "erp_cash_flow_items" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "movement" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_cash_flow_items_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_cash_flow_items_name_check" CHECK (btrim("name") <> ''),
    CONSTRAINT "erp_cash_flow_items_key_check" CHECK ("key" ~ '^[a-z_]{0,40}$' AND "movement" ~ '^[a-z_]{0,40}$')
);
CREATE UNIQUE INDEX "erp_cash_flow_items_key_key" ON "erp_cash_flow_items"("organizationId", "key") WHERE "key" <> '';
ALTER TABLE "erp_cash_flow_items" ADD CONSTRAINT "erp_cash_flow_items_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- What came with the program stays: a platform's list has no hole in it.
CREATE FUNCTION erp_cash_flow_item_stays() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD."key" <> '' AND NOT (pg_trigger_depth() > 1 AND NOT EXISTS (SELECT 1 FROM public."organizations" WHERE "id" = OLD."organizationId")) THEN
    RAISE EXCEPTION 'An article that came with the program is not deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER erp_cash_flow_items_stay BEFORE DELETE ON "erp_cash_flow_items"
  FOR EACH ROW EXECUTE FUNCTION erp_cash_flow_item_stays();

-- «Сроки оплаты» (rules A-27, A-28): days for a debt of a customer and to a supplier, working days for an issued invoice.
ALTER TABLE "erp_accounting_parameters" ADD COLUMN "customerDays" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "erp_accounting_parameters" ADD COLUMN "supplierDays" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "erp_accounting_parameters" ADD COLUMN "invoiceDays" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "erp_accounting_parameters" ADD CONSTRAINT "erp_accounting_parameters_days_check"
  CHECK ("customerDays" BETWEEN 0 AND 3650 AND "supplierDays" BETWEEN 0 AND 3650 AND "invoiceDays" BETWEEN 0 AND 3650);
-- «Ödəniş müddəti təyin edilib» of a contract and its days (rule A-28a).
ALTER TABLE "erp_contracts" ADD COLUMN "dueSet" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_contracts" ADD COLUMN "dueDays" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "erp_contracts" ADD CONSTRAINT "erp_contracts_due_check" CHECK ("dueDays" BETWEEN 0 AND 3650 AND ("dueSet" OR "dueDays" = 0));
-- «Срок оплаты» of an invoice; empty — written before there was one: the day of the document. `dueByHand` — a person's
-- own day, which no longer follows the date.
ALTER TABLE "erp_documents" ADD COLUMN "dueDate" DATE;
ALTER TABLE "erp_documents" ADD COLUMN "dueByHand" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_due_check"
  CHECK (("dueDate" IS NULL OR "kind" IN ('receipt', 'sale')) AND ("dueDate" IS NOT NULL OR NOT "dueByHand"));

-- «Используется счёт «Переводы в пути»» of «Учётная политика» (rule N-10): seen and not ticked in the first version.
ALTER TABLE "erp_accounting_policies" ADD COLUMN "moneyInTransit" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_accounting_policies" ADD CONSTRAINT "erp_accounting_policies_transit_check" CHECK (NOT "moneyInTransit");

-- The account of money when no rule names one: 223.01 for any bank account whatever its kind (rules A-60, A-60a), 221.01
-- for the cash desk. The same as `programAccount` in src/lib/erp/account-rules.ts.
CREATE OR REPLACE FUNCTION acc_program_account(p_role TEXT, p_group TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_role = 'money' THEN CASE WHEN p_group = 'cash' THEN '221.01' ELSE '223.01' END ELSE (
    SELECT own.code FROM (VALUES
      ('stock', 'goods', '205.01'), ('inputVat', 'goods', '241.03'), ('income', 'goods', '601.01.1'), ('expense', 'goods', '701.01'), ('saleVat', 'goods', '701.05.1'),
      ('stock', 'materials', '201.01'), ('inputVat', 'materials', '241.03'),
      ('inputVat', 'services', '241.04'), ('income', 'services', '601.01.1'), ('expense', 'services', '701.01'), ('saleVat', 'services', '701.05.1'),
      ('supplier', '', '531.01'), ('advanceOut', '', '243.01'), ('customer', '', '211.01'), ('advanceIn', '', '543.01')
    ) AS own(role, kind, code)
    WHERE own.role = p_role AND own.kind IN ('', COALESCE(NULLIF(p_group, ''), 'goods'))) END
$$;

-- The money documents (rule D-01): «Поступление на расчетный счет», «Списание с расчетного счета», «Поступление
-- наличных», «Выдача наличных». «Вид операции», the account, the sum, «Назначение платежа», the article, the number
-- and the day of the bank's own paper («По документу №», «от»: rule D-02).
ALTER TABLE "erp_documents" ADD COLUMN "bankAccountId" TEXT;
ALTER TABLE "erp_documents" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_documents" ADD COLUMN "cashFlowItemId" TEXT;
ALTER TABLE "erp_documents" ADD COLUMN "amount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "erp_documents" ADD COLUMN "paperNumber" TEXT NOT NULL DEFAULT '';
ALTER TABLE "erp_documents" ADD COLUMN "paperDate" DATE;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_bank_check"
  CHECK (("bankAccountId" IS NOT NULL) = ("kind" IN ('bank_in', 'bank_out')));
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_purpose_check"
  CHECK (length("purpose") <= 500 AND length("paperNumber") <= 40 AND "amount" >= 0
         AND ("purpose" = '' AND "cashFlowItemId" IS NULL AND "amount" = 0 AND "paperNumber" = '' AND "paperDate" IS NULL
              OR "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out')));
ALTER TABLE "erp_documents" DROP CONSTRAINT "erp_documents_operation_check";
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_operation_check"
  CHECK (CASE WHEN "kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out') THEN COALESCE("operation" ~ '^[a-z_]{1,40}$', false)
              WHEN "kind" = 'operation' THEN "operation" IS NULL OR "operation" IN ('manual', 'reversal')
              ELSE "operation" IS NULL OR "operation" = 'goods' END);
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_bank_account_fkey"
  FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cash_flow_item_fkey"
  FOREIGN KEY ("organizationId", "cashFlowItemId") REFERENCES "erp_cash_flow_items"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- The book of money: a line is what a posting brought to a bank account or to the cash desk ('' — there is one, rule
-- A-60) or took from it. Below zero — only where a storno is.
CREATE TABLE "erp_cash_entries" (
    "organizationId" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL DEFAULT '',
    "date" TIMESTAMP(0) NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),

    CONSTRAINT "erp_cash_entries_pkey" PRIMARY KEY ("organizationId", "postingId", "lineNo"),
    CONSTRAINT "erp_cash_entries_line_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "erp_cash_entries_direction_check" CHECK ("direction" IN ('in', 'out')),
    CONSTRAINT "erp_cash_entries_amount_check" CHECK ("amount" <> 0)
);
CREATE INDEX "erp_cash_entries_document_idx" ON "erp_cash_entries"("organizationId", "documentId");
CREATE INDEX "erp_cash_entries_place_idx" ON "erp_cash_entries"("organizationId", "legalEntityId", "bankAccountId", "date");
-- Its total: what is on an account or in the cash desk now. It may stand below zero (rules D-35, D-36).
CREATE TABLE "erp_cash_balances" (
    "organizationId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,

    CONSTRAINT "erp_cash_balances_pkey" PRIMARY KEY ("organizationId", "legalEntityId", "bankAccountId")
);
ALTER TABLE "erp_cash_entries" ADD CONSTRAINT "erp_cash_entries_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_cash_entries" ADD CONSTRAINT "erp_cash_entries_posting_fkey"
  FOREIGN KEY ("organizationId", "postingId") REFERENCES "erp_postings"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_cash_balances" ADD CONSTRAINT "erp_cash_balances_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A line is taken only to a posting of its own transaction and its own document; an account — only one of this tenant.
CREATE FUNCTION erp_cash_entry_check() RETURNS TRIGGER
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
  IF NEW."amount" < 0 AND head."kind" NOT IN ('storno', 'document_storno') THEN
    RAISE EXCEPTION 'A line of % below zero in a posting of kind %', TG_TABLE_NAME, head."kind" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."bankAccountId" <> '' AND NOT EXISTS (SELECT 1 FROM public."bank_accounts" WHERE "id" = NEW."bankAccountId" AND "organizationId" = NEW."organizationId") THEN
    RAISE EXCEPTION 'A line of % names an account that is not there', TG_TABLE_NAME USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;
-- It runs as the owner: the application role has no right to write the total itself.
CREATE FUNCTION erp_cash_balances_follow() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  org TEXT := public.erp_require_org();
BEGIN
  IF EXISTS (SELECT 1 FROM moved WHERE "organizationId" <> org) THEN
    RAISE EXCEPTION 'erp_cash_entries of another tenant' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public."erp_cash_balances" ("organizationId", "legalEntityId", "bankAccountId", "amount")
  SELECT "organizationId", "legalEntityId", "bankAccountId", SUM(CASE "direction" WHEN 'in' THEN "amount" ELSE -"amount" END) FROM moved
   GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
  ON CONFLICT ("organizationId", "legalEntityId", "bankAccountId")
  DO UPDATE SET "amount" = public."erp_cash_balances"."amount" + EXCLUDED."amount";
  RETURN NULL;
END;
$$;
CREATE TRIGGER erp_cash_entries_check BEFORE INSERT ON "erp_cash_entries" FOR EACH ROW EXECUTE FUNCTION erp_cash_entry_check();
CREATE TRIGGER erp_cash_entries_append_only BEFORE UPDATE OR DELETE ON "erp_cash_entries" FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_cash_entries_no_truncate BEFORE TRUNCATE ON "erp_cash_entries" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();
CREATE TRIGGER erp_cash_entries_balances AFTER INSERT ON "erp_cash_entries"
  REFERENCING NEW TABLE AS moved FOR EACH STATEMENT EXECUTE FUNCTION erp_cash_balances_follow();
CREATE TRIGGER erp_cash_balances_delete_guard BEFORE DELETE ON "erp_cash_balances" FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();
CREATE TRIGGER erp_cash_balances_no_truncate BEFORE TRUNCATE ON "erp_cash_balances" FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();
-- An account the book stands on is not taken out of the list, by any of the modules that keep it.
CREATE FUNCTION erp_bank_account_stays() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."organizations" WHERE "id" = OLD."organizationId")
     AND EXISTS (SELECT 1 FROM public."erp_cash_entries" WHERE "organizationId" = OLD."organizationId" AND "bankAccountId" = OLD."id") THEN
    RAISE EXCEPTION 'ERP_BANK_ACCOUNT_IN_BOOKS' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER bank_accounts_stay_in_books BEFORE DELETE ON "bank_accounts" FOR EACH ROW EXECUTE FUNCTION erp_bank_account_stays();

DO $$
DECLARE
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  IF app_owner IS NOT NULL AND app_owner <> current_user THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."erp_cash_entries" FROM %I', app_owner);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public."erp_cash_balances" FROM %I', app_owner);
  END IF;
END $$;

ALTER TABLE "erp_cash_flow_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_cash_flow_items" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_cash_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_cash_entries" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_cash_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_cash_balances" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_cash_flow_items"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_cash_entries"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());
CREATE POLICY tenant_isolation ON "erp_cash_balances"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

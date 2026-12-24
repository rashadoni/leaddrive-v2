-- ERP card 023 (scripts/erp/README.md): who does what in «Склад» and «Бухгалтерия», and which account a document takes.
SET LOCAL lock_timeout = '3s';

-- One of six profiles on a person's row (src/lib/erp/access.ts); empty — what the role gives, as before.
ALTER TABLE "users" ADD COLUMN "erpProfile" TEXT;
ALTER TABLE "users" ADD CONSTRAINT "users_erpProfile_check"
  CHECK ("erpProfile" IS NULL OR "erpProfile" IN ('storekeeper', 'accountant', 'chief', 'sales', 'viewer', 'administrator')) NOT VALID;

-- Which account takes what (rules A-39–A-47): a role of an account, whom it is for, from which day. A rule is never
-- changed: a new edition with its number, author and reason stands over the one before it; an edition without an account
-- takes the rule away. "" — for every organization, for every kind.
CREATE TABLE "erp_account_rules" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL DEFAULT '',
    "groupKey" TEXT NOT NULL DEFAULT '',
    "validFrom" DATE NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "accountCode" TEXT,
    "supplied" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_account_rules_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_account_rules_role_check" CHECK ("role" IN ('stock', 'income', 'expense', 'inputVat', 'saleVat', 'supplier', 'advanceOut', 'customer', 'advanceIn', 'money')),
    CONSTRAINT "erp_account_rules_revision_check" CHECK ("revision" >= 1),
    -- Settlements are chosen by the organization alone; a bank account or a cash desk is named by its own rule.
    CONSTRAINT "erp_account_rules_group_check" CHECK (("role" NOT IN ('supplier', 'advanceOut', 'customer', 'advanceIn') OR "groupKey" = '') AND ("role" <> 'money' OR "groupKey" <> '')),
    CONSTRAINT "erp_account_rules_supplied_check" CHECK (NOT "supplied" OR ("accountCode" IS NOT NULL AND "revision" = 1))
);
CREATE UNIQUE INDEX "erp_account_rules_edition_key" ON "erp_account_rules"("organizationId", "role", "legalEntityId", "groupKey", "validFrom", "revision");

ALTER TABLE "erp_account_rules" ADD CONSTRAINT "erp_account_rules_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_account_rules" ADD CONSTRAINT "erp_account_rules_account_fkey"
  FOREIGN KEY ("organizationId", "accountCode") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- The account belongs to the part of the books its role is in (rule A-36). The same is said in src/lib/erp/account-rules.ts,
-- where the choice is narrower; no screen names the parts.
CREATE FUNCTION erp_account_rule_check() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  part text;
  suits boolean;
BEGIN
  IF NEW."legalEntityId" <> '' AND NOT EXISTS (
    SELECT 1 FROM public."erp_legal_entities" WHERE "organizationId" = NEW."organizationId" AND "id" = NEW."legalEntityId") THEN
    RAISE EXCEPTION 'erp_account_rules: unknown legal entity' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW."accountCode" IS NULL THEN RETURN NEW; END IF;
  SELECT "area" INTO part FROM public."erp_accounts" WHERE "organizationId" = NEW."organizationId" AND "code" = NEW."accountCode";
  -- An unknown account is the foreign key's to refuse.
  IF part IS NULL THEN RETURN NEW; END IF;
  suits := CASE
    WHEN NEW."role" = 'stock' THEN part = 'goods' OR NEW."accountCode" ~ '^(113|002|004)(\.|$)'
    WHEN NEW."role" IN ('income', 'expense') THEN part = 'income_expense'
    WHEN NEW."role" = 'inputVat' THEN part = 'vat'
    WHEN NEW."role" = 'saleVat' THEN part = 'vat' OR NEW."accountCode" ~ '^731\.10(\.|$)'
    WHEN NEW."role" = 'money' THEN part = 'money'
    ELSE part = 'settlements'
  END;
  IF NOT suits THEN
    RAISE EXCEPTION 'erp_account_rules: account % is not for the role %', NEW."accountCode", NEW."role" USING ERRCODE = 'check_violation', CONSTRAINT = 'erp_account_rules_area_check';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER erp_account_rules_check BEFORE INSERT ON "erp_account_rules"
  FOR EACH ROW EXECUTE FUNCTION erp_account_rule_check();
CREATE TRIGGER erp_account_rules_append_only BEFORE UPDATE OR DELETE ON "erp_account_rules"
  FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_account_rules_no_truncate BEFORE TRUNCATE ON "erp_account_rules"
  FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- The application role adds to it and reads it, as it does with the books (20270311090000).
DO $$
DECLARE
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  IF app_owner IS NOT NULL AND app_owner <> current_user THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."erp_account_rules" FROM %I', app_owner);
  END IF;
END $$;

ALTER TABLE "erp_account_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_account_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_account_rules"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- «Счёт затрат» of «Требование-накладная» and its analytics (rule A-46a): in the head, or in each line when the tick
-- «Счета затрат на закладке «Материалы»» says so. Empty — a document written before this card.
ALTER TABLE "erp_documents" ADD COLUMN "costAccount" TEXT, ADD COLUMN "costItemId" TEXT;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_check" CHECK (("costAccount" IS NULL AND "costItemId" IS NULL) OR "kind" = 'requisition');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_account_fkey"
  FOREIGN KEY ("organizationId", "costAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_cost_item_fkey"
  FOREIGN KEY ("organizationId", "costItemId") REFERENCES "erp_cost_items"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_document_lines" ADD COLUMN "costAccount" TEXT, ADD COLUMN "costItemId" TEXT,
  -- «Счёт учёта» of a line of «Инвентаризация»: one item goes in separate lines by its accounts (rule B-435).
  ADD COLUMN "stockAccount" TEXT;
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_cost_account_fkey"
  FOREIGN KEY ("organizationId", "costAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_cost_item_fkey"
  FOREIGN KEY ("organizationId", "costItemId") REFERENCES "erp_cost_items"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_stock_account_fkey"
  FOREIGN KEY ("organizationId", "stockAccount") REFERENCES "erp_accounts"("organizationId", "code") ON DELETE NO ACTION ON UPDATE NO ACTION;

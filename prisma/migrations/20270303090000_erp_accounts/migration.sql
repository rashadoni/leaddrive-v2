-- ERP card 009 (scripts/erp/README.md): the chart of accounts, one per tenant, shared by its
-- organizations. The rows arrive from the application (src/lib/erp/chart-supply.ts) the first
-- time a tenant opens the books, so nothing is written here for a tenant that has none.
SET LOCAL lock_timeout = '3s';

CREATE TABLE "erp_accounts" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parentCode" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "area" TEXT NOT NULL DEFAULT '',
    "currency" BOOLEAN NOT NULL DEFAULT false,
    "quantity" BOOLEAN NOT NULL DEFAULT false,
    "offBalance" BOOLEAN NOT NULL DEFAULT false,
    "subkonto1" TEXT NOT NULL DEFAULT '',
    "subkonto2" TEXT NOT NULL DEFAULT '',
    "subkonto3" TEXT NOT NULL DEFAULT '',
    "supplied" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_accounts_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_accounts_kind_check" CHECK ("kind" IN ('A', 'P', 'AP')),
    CONSTRAINT "erp_accounts_area_check" CHECK ("area" IN ('', 'goods', 'settlements', 'money', 'vat', 'income_expense')),
    CONSTRAINT "erp_accounts_text_check" CHECK (btrim("code") <> '' AND btrim("name") <> ''),
    CONSTRAINT "erp_accounts_own_has_parent_check" CHECK ("supplied" OR "parentCode" <> '')
);

CREATE UNIQUE INDEX "erp_accounts_organizationId_code_key" ON "erp_accounts"("organizationId", "code");

ALTER TABLE "erp_accounts" ADD CONSTRAINT "erp_accounts_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A supplied account stays for good: documents and reports know it by its code. An account a
-- person added may go. With the tenant itself both go, as every table of the books does.
CREATE FUNCTION erp_supplied_account_stays() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."supplied" AND (NEW."supplied", NEW."code", NEW."kind", NEW."organizationId") IS DISTINCT FROM (OLD."supplied", OLD."code", OLD."kind", OLD."organizationId") THEN
      RAISE EXCEPTION 'Supplied account % is not changed', OLD."code";
    END IF;
    RETURN NEW;
  END IF;
  IF NOT OLD."supplied" THEN
    RETURN OLD;
  END IF;
  IF COALESCE(current_setting('app.erp_ledger_purge', true), '') = 'on'
     AND pg_trigger_depth() > 1
     AND NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = OLD."organizationId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Supplied account % is not deleted', OLD."code";
END;
$$;

CREATE TRIGGER erp_accounts_supplied_guard BEFORE UPDATE OR DELETE ON "erp_accounts"
  FOR EACH ROW EXECUTE FUNCTION erp_supplied_account_stays();

ALTER TABLE "erp_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_accounts"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

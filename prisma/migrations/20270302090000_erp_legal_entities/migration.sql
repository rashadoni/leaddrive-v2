-- ERP card 008 (scripts/erp/README.md): the organizations the books are kept for,
-- and who signs their printed forms, with a history by date. Two new tables and the
-- two functions every later table of the books uses; no existing table changes a column.
--
-- No Prisma relation to "organizations": the foreign key lives here, so the generated
-- client does not grow with every ERP table.
SET LOCAL lock_timeout = '3s';

CREATE TABLE "erp_legal_entities" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "shortName" TEXT NOT NULL,
    "fullName" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL DEFAULT '',
    "voen" TEXT NOT NULL DEFAULT '',
    "bankName" TEXT NOT NULL DEFAULT '',
    "bankAccount" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'setup',
    "resetNumber" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "erp_legal_entities_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_legal_entities_state_check" CHECK ("state" IN ('setup', 'live')),
    CONSTRAINT "erp_legal_entities_reset_number_check" CHECK ("resetNumber" >= 0),
    CONSTRAINT "erp_legal_entities_names_check" CHECK (btrim("shortName") <> '' AND btrim("name") <> ''),
    CONSTRAINT "erp_legal_entities_prefix_check" CHECK (length("prefix") <= 2),
    CONSTRAINT "erp_legal_entities_voen_check" CHECK ("voen" = '' OR "voen" ~ '^[0-9]{10}$')
);

CREATE TABLE "erp_legal_entity_signers" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "fullName" TEXT NOT NULL DEFAULT '',
    "position" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "erp_legal_entity_signers_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_legal_entity_signers_role_check" CHECK ("role" IN ('director', 'chief_accountant', 'cashier'))
);

CREATE UNIQUE INDEX "erp_legal_entity_signers_day_key"
  ON "erp_legal_entity_signers"("organizationId", "legalEntityId", "role", "validFrom");

ALTER TABLE "erp_legal_entities" ADD CONSTRAINT "erp_legal_entities_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_legal_entity_signers" ADD CONSTRAINT "erp_legal_entity_signers_organizationId_legalEntityId_fkey"
  FOREIGN KEY ("organizationId", "legalEntityId") REFERENCES "erp_legal_entities"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules of the books (test fixtures apply the file from this line on)

-- The tenant a statement speaks for. Without one it refuses instead of answering
-- with nothing: an empty list of organizations would read as «none was entered».
CREATE FUNCTION erp_require_org() RETURNS TEXT
LANGUAGE plpgsql STABLE AS $$
DECLARE
  org TEXT := current_setting('app.org_id', true);
BEGIN
  IF COALESCE(org, '') = '' THEN
    RAISE EXCEPTION 'ERP table read or written without a tenant (app.org_id is empty)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN org;
END;
$$;

-- An organization of the books leaves only together with its tenant: the transaction
-- declared it (hardDeleteTenant), the DELETE is a foreign-key cascade, and the tenant
-- is already gone. A statement of its own is refused with or without the declaration.
CREATE FUNCTION erp_goes_with_tenant() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(current_setting('app.erp_ledger_purge', true), '') = 'on'
     AND pg_trigger_depth() > 1
     AND NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = OLD."organizationId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'A row of % is deleted only together with its tenant', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER erp_legal_entities_delete_guard BEFORE DELETE ON "erp_legal_entities"
  FOR EACH ROW EXECUTE FUNCTION erp_goes_with_tenant();

ALTER TABLE "erp_legal_entities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_legal_entities" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_legal_entity_signers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_legal_entity_signers" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "erp_legal_entities"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_legal_entity_signers"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

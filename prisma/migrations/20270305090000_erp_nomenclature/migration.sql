-- ERP card 012 (scripts/erp/README.md): «Номенклатура» is the CRM's own catalog of products, not a second
-- list. The book's fields are added to "products"; the sale price, the article and the unit stay the product's
-- own columns, the purchase price stays in "product_costs". Its directories — folders of the list,
-- «Номенклатурные группы», the classifier of units — and the history of an item's VAT rate are tables of their
-- own, one for the whole company as goods are. Nothing is backfilled: a product the CRM made keeps empty book
-- fields until somebody fills them.
SET LOCAL lock_timeout = '3s';

ALTER TABLE "products"
  ADD COLUMN "erpKind" TEXT,
  ADD COLUMN "fullName" TEXT,
  ADD COLUMN "folderId" TEXT,
  ADD COLUMN "vatCode" TEXT,
  ADD COLUMN "nomenclatureGroupId" TEXT,
  ADD COLUMN "comment" TEXT;
ALTER TABLE "products" ADD CONSTRAINT "products_erp_kind_check" CHECK ("erpKind" IS NULL OR "erpKind" IN ('goods', 'materials', 'services'));

-- The books name a product by (organizationId, id), as every table of theirs does.
CREATE UNIQUE INDEX "products_organizationId_id_key" ON "products"("organizationId", "id");

CREATE TABLE "erp_item_folders" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" TEXT,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_item_folders_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_item_folders_name_check" CHECK (btrim("name") <> ''),
    CONSTRAINT "erp_item_folders_not_own_parent_check" CHECK ("parentId" IS NULL OR "parentId" <> "id")
);
CREATE UNIQUE INDEX "erp_item_folders_name_key" ON "erp_item_folders"("organizationId", COALESCE("parentId", ''), lower("name"));

CREATE TABLE "erp_nomenclature_groups" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_nomenclature_groups_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_nomenclature_groups_name_check" CHECK (btrim("name") <> '')
);
CREATE UNIQUE INDEX "erp_nomenclature_groups_name_key" ON "erp_nomenclature_groups"("organizationId", lower("name"));

-- «Классификатор единиц измерения». A product names its unit by the short name, the CRM's own "unit" column.
CREATE TABLE "erp_units" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "fullName" TEXT NOT NULL DEFAULT '',
    "supplied" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_units_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_units_name_check" CHECK (btrim("name") <> '' AND length("name") <= 20),
    CONSTRAINT "erp_units_code_check" CHECK ("code" = '' OR "code" ~ '^[0-9]{3}$')
);
CREATE UNIQUE INDEX "erp_units_name_key" ON "erp_units"("organizationId", lower("name"));
CREATE UNIQUE INDEX "erp_units_code_key" ON "erp_units"("organizationId", "code") WHERE "code" <> '';

-- «% НДС» of an item keeps a history: a record without a day applies from the beginning.
CREATE TABLE "erp_item_vat_rates" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "validFrom" DATE,
    "rate" TEXT NOT NULL,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_item_vat_rates_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_item_vat_rates_rate_check" CHECK ("rate" IN ('18', '0', 'none'))
);
CREATE UNIQUE INDEX "erp_item_vat_rates_day_key" ON "erp_item_vat_rates"("organizationId", "productId", COALESCE("validFrom", DATE '0001-01-01'));

ALTER TABLE "erp_item_folders" ADD CONSTRAINT "erp_item_folders_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_item_folders" ADD CONSTRAINT "erp_item_folders_parent_fkey"
  FOREIGN KEY ("organizationId", "parentId") REFERENCES "erp_item_folders"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_nomenclature_groups" ADD CONSTRAINT "erp_nomenclature_groups_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_units" ADD CONSTRAINT "erp_units_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_item_vat_rates" ADD CONSTRAINT "erp_item_vat_rates_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- The history is the product's own: it goes when the product goes.
ALTER TABLE "erp_item_vat_rates" ADD CONSTRAINT "erp_item_vat_rates_product_fkey"
  FOREIGN KEY ("organizationId", "productId") REFERENCES "products"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_erp_folder_fkey"
  FOREIGN KEY ("organizationId", "folderId") REFERENCES "erp_item_folders"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "products" ADD CONSTRAINT "products_erp_nomenclature_group_fkey"
  FOREIGN KEY ("organizationId", "nomenclatureGroupId") REFERENCES "erp_nomenclature_groups"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- A folder, a group or an own unit is removed when nothing uses it (the keys above hold that); a unit that came
-- with the program stays, as a supplied account does.
CREATE FUNCTION erp_supplied_unit_stays() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."supplied" AND (NEW."supplied", NEW."code", NEW."name", NEW."organizationId") IS DISTINCT FROM (OLD."supplied", OLD."code", OLD."name", OLD."organizationId") THEN
      RAISE EXCEPTION 'Supplied unit % is not changed', OLD."name";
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
  RAISE EXCEPTION 'Supplied unit % is not deleted', OLD."name";
END;
$$;

CREATE TRIGGER erp_units_supplied_guard BEFORE UPDATE OR DELETE ON "erp_units"
  FOR EACH ROW EXECUTE FUNCTION erp_supplied_unit_stays();

ALTER TABLE "erp_item_folders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_item_folders" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_nomenclature_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_nomenclature_groups" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_units" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_item_vat_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_item_vat_rates" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "erp_item_folders"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_nomenclature_groups"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_units"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_item_vat_rates"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

-- ERP card 013 (scripts/erp/README.md): «Склады» with the person in charge and its history; «Контрагенты» — the
-- CRM's own companies with the book's fields, in folders; the two lists of items «Прочие доходы и расходы» and
-- «Статьи затрат»; and the form «Проведение документов», one for the whole company. All of it is one for the company,
-- as goods are: no legal entity on these rows. Nothing is backfilled.
SET LOCAL lock_timeout = '3s';

CREATE TABLE "erp_warehouses" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'wholesale',
    "comment" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_warehouses_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_warehouses_name_check" CHECK (btrim("name") <> ''),
    -- The three kinds of the program; the first version takes the wholesale warehouse only (the application says so).
    CONSTRAINT "erp_warehouses_kind_check" CHECK ("kind" IN ('wholesale', 'retail', 'unautomated'))
);
CREATE UNIQUE INDEX "erp_warehouses_code_key" ON "erp_warehouses"("organizationId", "code");
-- «Əsas olaraq istifadə et» is the person's own default, as in the program: it is kept with the person's settings
-- (user_preferences.data.erpMainWarehouseId), not on the warehouse.

-- «Məsul şəxs» with «Dəyişikliklərin tarixçəsi»: a record without a day applies from the beginning.
CREATE TABLE "erp_warehouse_responsibles" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "validFrom" DATE,
    "fullName" TEXT NOT NULL,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_warehouse_responsibles_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_warehouse_responsibles_name_check" CHECK (btrim("fullName") <> '')
);
CREATE UNIQUE INDEX "erp_warehouse_responsibles_day_key" ON "erp_warehouse_responsibles"("organizationId", "warehouseId", COALESCE("validFrom", DATE '0001-01-01'));

CREATE TABLE "erp_counterparty_folders" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" TEXT,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_counterparty_folders_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_counterparty_folders_name_check" CHECK (btrim("name") <> ''),
    CONSTRAINT "erp_counterparty_folders_not_own_parent_check" CHECK ("parentId" IS NULL OR "parentId" <> "id")
);
CREATE UNIQUE INDEX "erp_counterparty_folders_name_key" ON "erp_counterparty_folders"("organizationId", COALESCE("parentId", ''), lower("name"));
-- A company names its folder by the id alone: a key of a tenant table that names "organizationId" other than the one
-- to the organization stops the release (prisma/verification/tenant-delete-cascade-artifact-state.sql).
CREATE UNIQUE INDEX "erp_counterparty_folders_id_key" ON "erp_counterparty_folders"("id");

CREATE TABLE "erp_other_income_expenses" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_other_income_expenses_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_other_income_expenses_name_check" CHECK (btrim("name") <> '')
);
CREATE UNIQUE INDEX "erp_other_income_expenses_name_key" ON "erp_other_income_expenses"("organizationId", lower("name"));

CREATE TABLE "erp_cost_items" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_cost_items_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_cost_items_name_check" CHECK (btrim("name") <> '')
);
CREATE UNIQUE INDEX "erp_cost_items_name_key" ON "erp_cost_items"("organizationId", lower("name"));

-- «Проведение документов»: one row a company, written the first time somebody changes it; no row reads as the
-- program's own defaults (stock is not written off below what is there).
CREATE TABLE "erp_posting_settings" (
    "organizationId" TEXT NOT NULL,
    "allowNegativeStock" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_posting_settings_pkey" PRIMARY KEY ("organizationId")
);

-- «Контрагенты» are the CRM's companies: the kind, the name for documents, the folder and the contact person are added to them. The
-- name in the program, VÖEN, the bank, address and phone are the company's own columns.
ALTER TABLE "companies"
  ADD COLUMN "erpKind" TEXT,
  ADD COLUMN "fullName" TEXT,
  ADD COLUMN "folderId" TEXT,
  ADD COLUMN "erpContactPersonId" TEXT;
ALTER TABLE "companies" ADD CONSTRAINT "companies_erp_kind_check" CHECK ("erpKind" IS NULL OR "erpKind" IN ('legal', 'individual'));
CREATE UNIQUE INDEX "companies_organizationId_id_key" ON "companies"("organizationId", "id");
ALTER TABLE "companies" ADD CONSTRAINT "companies_erp_folder_fkey"
  FOREIGN KEY ("folderId") REFERENCES "erp_counterparty_folders"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- «Контактное лицо»: one of the company's own contacts of the CRM.
ALTER TABLE "companies" ADD CONSTRAINT "companies_erp_contact_person_fkey"
  FOREIGN KEY ("erpContactPersonId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "erp_warehouses" ADD CONSTRAINT "erp_warehouses_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_warehouse_responsibles" ADD CONSTRAINT "erp_warehouse_responsibles_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_warehouse_responsibles" ADD CONSTRAINT "erp_warehouse_responsibles_warehouse_fkey"
  FOREIGN KEY ("organizationId", "warehouseId") REFERENCES "erp_warehouses"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_counterparty_folders" ADD CONSTRAINT "erp_counterparty_folders_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_counterparty_folders" ADD CONSTRAINT "erp_counterparty_folders_parent_fkey"
  FOREIGN KEY ("organizationId", "parentId") REFERENCES "erp_counterparty_folders"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "erp_other_income_expenses" ADD CONSTRAINT "erp_other_income_expenses_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_cost_items" ADD CONSTRAINT "erp_cost_items_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_posting_settings" ADD CONSTRAINT "erp_posting_settings_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "erp_warehouses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_warehouses" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_warehouse_responsibles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_warehouse_responsibles" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_counterparty_folders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_counterparty_folders" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_other_income_expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_other_income_expenses" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_cost_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_cost_items" FORCE ROW LEVEL SECURITY;
ALTER TABLE "erp_posting_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_posting_settings" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "erp_warehouses"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_warehouse_responsibles"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_counterparty_folders"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_other_income_expenses"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_cost_items"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);
CREATE POLICY tenant_isolation ON "erp_posting_settings"
  USING (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END)
  WITH CHECK (CASE WHEN current_setting('app.rls_bypass', true) = 'on' THEN true ELSE "organizationId" = erp_require_org() END);

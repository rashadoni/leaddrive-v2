-- «Merçendayzinq» inside a visit (owner, 2026-12-28; docs/module-plans/merchandising.md):
-- the stock of the company's own products, the stands it gave a pharmacy, and
-- the vinyls on its window. New tables only: the previous build neither reads
-- nor writes them.

SET lock_timeout = '3s';

CREATE TABLE "mtm_merch_products" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "source" TEXT,
  "externalId" TEXT,
  "itemCode" TEXT,
  "name" TEXT NOT NULL,
  "brand" TEXT NOT NULL,
  "category" TEXT,
  "archivedAt" TIMESTAMP(3),
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_merch_products_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_merch_products_value_check" CHECK (btrim("name") <> '' AND btrim("brand") <> ''),
  CONSTRAINT "mtm_merch_products_rule_check" CHECK (("source" IS NULL) = ("externalId" IS NULL))
);

CREATE TABLE "mtm_merch_stock_counts" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "visitId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "madeAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_merch_stock_counts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_merch_stock_counts_value_check" CHECK ("quantity" BETWEEN 0 AND 100000)
);

CREATE TABLE "mtm_merch_stands" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "givenOn" DATE NOT NULL,
  "takenBackAt" TIMESTAMP(3),
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_merch_stands_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_merch_stands_value_check" CHECK (btrim("name") <> '')
);

CREATE TABLE "mtm_merch_stand_checks" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "standId" TEXT NOT NULL,
  "visitId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "clientPhotoId" TEXT,
  "madeAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_merch_stand_checks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_merch_stand_checks_value_check" CHECK ("state" IN ('OK', 'BROKEN', 'MISSING'))
);

CREATE TABLE "mtm_merch_vinyl_checks" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "visitId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "condition" TEXT,
  "comment" TEXT,
  "clientPhotoId" TEXT,
  "madeAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_merch_vinyl_checks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_merch_vinyl_checks_value_check" CHECK ("quantity" BETWEEN 0 AND 1000),
  CONSTRAINT "mtm_merch_vinyl_checks_rule_check" CHECK (("quantity" = 0 AND "condition" IS NULL) OR ("quantity" > 0 AND "condition" IS NOT NULL AND "condition" IN ('GOOD', 'WORN', 'REPLACE')))
);

CREATE UNIQUE INDEX "mtm_merch_products_organizationId_id_key" ON "mtm_merch_products"("organizationId", "id");
CREATE UNIQUE INDEX "mtm_merch_products_organizationId_source_externalId_key" ON "mtm_merch_products"("organizationId", "source", "externalId");
CREATE INDEX "mtm_merch_products_organizationId_archivedAt_idx" ON "mtm_merch_products"("organizationId", "archivedAt");
CREATE UNIQUE INDEX "mtm_merch_stock_counts_visitId_productId_key" ON "mtm_merch_stock_counts"("visitId", "productId");
CREATE INDEX "mtm_merch_stock_counts_organizationId_customerId_productId__idx" ON "mtm_merch_stock_counts"("organizationId", "customerId", "productId", "madeAt");
CREATE UNIQUE INDEX "mtm_merch_stands_organizationId_id_key" ON "mtm_merch_stands"("organizationId", "id");
CREATE INDEX "mtm_merch_stands_organizationId_customerId_takenBackAt_idx" ON "mtm_merch_stands"("organizationId", "customerId", "takenBackAt");
CREATE UNIQUE INDEX "mtm_merch_stand_checks_visitId_standId_key" ON "mtm_merch_stand_checks"("visitId", "standId");
CREATE INDEX "mtm_merch_stand_checks_organizationId_standId_madeAt_idx" ON "mtm_merch_stand_checks"("organizationId", "standId", "madeAt");
CREATE UNIQUE INDEX "mtm_merch_vinyl_checks_visitId_key" ON "mtm_merch_vinyl_checks"("visitId");
CREATE INDEX "mtm_merch_vinyl_checks_organizationId_customerId_madeAt_idx" ON "mtm_merch_vinyl_checks"("organizationId", "customerId", "madeAt");

ALTER TABLE "mtm_merch_products" ADD CONSTRAINT "mtm_merch_products_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_merch_stock_counts" ADD CONSTRAINT "mtm_merch_stock_counts_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stock_counts" ADD CONSTRAINT "mtm_merch_stock_counts_organizationId_productId_fkey"
  FOREIGN KEY ("organizationId", "productId") REFERENCES "mtm_merch_products"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stock_counts" ADD CONSTRAINT "mtm_merch_stock_counts_visitId_fkey"
  FOREIGN KEY ("visitId") REFERENCES "mtm_visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stock_counts" ADD CONSTRAINT "mtm_merch_stock_counts_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "mtm_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stock_counts" ADD CONSTRAINT "mtm_merch_stock_counts_agentId_fkey"
  FOREIGN KEY ("agentId") REFERENCES "mtm_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_merch_stands" ADD CONSTRAINT "mtm_merch_stands_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stands" ADD CONSTRAINT "mtm_merch_stands_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "mtm_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_merch_stand_checks" ADD CONSTRAINT "mtm_merch_stand_checks_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stand_checks" ADD CONSTRAINT "mtm_merch_stand_checks_organizationId_standId_fkey"
  FOREIGN KEY ("organizationId", "standId") REFERENCES "mtm_merch_stands"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stand_checks" ADD CONSTRAINT "mtm_merch_stand_checks_visitId_fkey"
  FOREIGN KEY ("visitId") REFERENCES "mtm_visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_stand_checks" ADD CONSTRAINT "mtm_merch_stand_checks_agentId_fkey"
  FOREIGN KEY ("agentId") REFERENCES "mtm_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_merch_vinyl_checks" ADD CONSTRAINT "mtm_merch_vinyl_checks_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_vinyl_checks" ADD CONSTRAINT "mtm_merch_vinyl_checks_visitId_fkey"
  FOREIGN KEY ("visitId") REFERENCES "mtm_visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_vinyl_checks" ADD CONSTRAINT "mtm_merch_vinyl_checks_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "mtm_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_merch_vinyl_checks" ADD CONSTRAINT "mtm_merch_vinyl_checks_agentId_fkey"
  FOREIGN KEY ("agentId") REFERENCES "mtm_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_merch_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_merch_products" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_merch_products"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_merch_stock_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_merch_stock_counts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_merch_stock_counts"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_merch_stands" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_merch_stands" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_merch_stands"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_merch_stand_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_merch_stand_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_merch_stand_checks"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_merch_vinyl_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_merch_vinyl_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_merch_vinyl_checks"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

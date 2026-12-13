-- Planogram (Route & Field → «Planoqram»; owner, 2026-12-13: «чтоб ты планограмму
-- создал в нашем модуле маршруты… чтоб мы смогли продать это мерчендайзерам»).
--
-- * mtm_shelf_images / mtm_shelf_products — packs with their size and picture;
-- * mtm_planograms — the draft of a shelf; mtm_planogram_versions — what was
--   published, frozen by a trigger; mtm_planogram_targets — the stores it is for;
-- * mtm_planogram_checks — a visit's photo looked at beside the planogram;
-- * mtm_product_groups.systemKey — the group today's field app shows planograms
--   in (they reach the phone as presentations), kept by the product itself.
--
-- New tables and one nullable column: the previous build neither reads nor
-- writes them, so a rollback needs nothing. The section is off until an
-- organization's administrator turns it on.
--
-- The policies read `app.org_id`, the setting every tenant path in this
-- codebase sets (src/__tests__/migration-rls-setting-name.test.ts).

SET lock_timeout = '3s';

ALTER TABLE "mtm_product_groups" ADD COLUMN "systemKey" TEXT;
CREATE UNIQUE INDEX "mtm_product_groups_organizationId_systemKey_key"
  ON "mtm_product_groups"("organizationId", "systemKey");

CREATE TYPE "MtmPlanogramCheckStatus" AS ENUM ('ACCEPTED', 'FIX_REQUESTED', 'SKIPPED');

CREATE TABLE "mtm_shelf_images" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "widthPx" INTEGER NOT NULL,
  "heightPx" INTEGER NOT NULL,
  "data" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_shelf_images_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_shelf_images_size_check"
    CHECK ("widthPx" > 0 AND "heightPx" > 0 AND octet_length("data") BETWEEN 1 AND 524288)
);
CREATE UNIQUE INDEX "mtm_shelf_images_organizationId_sha256_key" ON "mtm_shelf_images"("organizationId", "sha256");

CREATE TABLE "mtm_shelf_products" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" TEXT,
  "barcode" TEXT,
  "widthMm" INTEGER NOT NULL,
  "heightMm" INTEGER NOT NULL,
  "imageId" TEXT,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdByUserId" TEXT,
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_shelf_products_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_shelf_products_size_check"
    CHECK ("widthMm" BETWEEN 10 AND 1000 AND "heightMm" BETWEEN 10 AND 1000)
);
CREATE UNIQUE INDEX "mtm_shelf_products_organizationId_id_key" ON "mtm_shelf_products"("organizationId", "id");
CREATE INDEX "mtm_shelf_products_organizationId_archivedAt_idx" ON "mtm_shelf_products"("organizationId", "archivedAt");
CREATE UNIQUE INDEX "mtm_shelf_products_live_name_key"
  ON "mtm_shelf_products"("organizationId", "name") WHERE "archivedAt" IS NULL;

CREATE TABLE "mtm_planograms" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "widthMm" INTEGER NOT NULL,
  "shelves" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "publishedKey" TEXT,
  "publishedNumber" INTEGER NOT NULL DEFAULT 0,
  "publishedAt" TIMESTAMP(3),
  "productId" TEXT,
  "isSample" BOOLEAN NOT NULL DEFAULT false,
  "createdByUserId" TEXT,
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_planograms_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_planograms_width_check" CHECK ("widthMm" BETWEEN 200 AND 4000)
);
CREATE UNIQUE INDEX "mtm_planograms_organizationId_id_key" ON "mtm_planograms"("organizationId", "id");
CREATE UNIQUE INDEX "mtm_planograms_productId_key" ON "mtm_planograms"("productId");
CREATE INDEX "mtm_planograms_organizationId_archivedAt_idx" ON "mtm_planograms"("organizationId", "archivedAt");
CREATE UNIQUE INDEX "mtm_planograms_live_name_key"
  ON "mtm_planograms"("organizationId", "name") WHERE "archivedAt" IS NULL;

CREATE TABLE "mtm_planogram_versions" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "planogramId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "widthMm" INTEGER NOT NULL,
  "shelves" JSONB NOT NULL,
  "facings" INTEGER NOT NULL,
  "productCount" INTEGER NOT NULL,
  "documentId" TEXT,
  "publishedByUserId" TEXT,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_planogram_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_planogram_versions_facings_check" CHECK ("facings" > 0 AND "productCount" > 0)
);
CREATE UNIQUE INDEX "mtm_planogram_versions_organizationId_id_key" ON "mtm_planogram_versions"("organizationId", "id");
CREATE UNIQUE INDEX "mtm_planogram_versions_organizationId_planogramId_number_key"
  ON "mtm_planogram_versions"("organizationId", "planogramId", "number");
CREATE INDEX "mtm_planogram_versions_documentId_idx" ON "mtm_planogram_versions"("documentId");

CREATE TABLE "mtm_planogram_targets" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "planogramId" TEXT NOT NULL,
  "customerId" TEXT,
  "objectType" "MtmCustomerObjectType",
  "category" "MtmCustomerCategory",
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_planogram_targets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_planogram_targets_one_kind_check" CHECK (
    ("customerId" IS NOT NULL AND "objectType" IS NULL AND "category" IS NULL)
    OR ("customerId" IS NULL AND "objectType" IS NOT NULL AND "category" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "mtm_planogram_targets_organizationId_planogramId_customerId_key"
  ON "mtm_planogram_targets"("organizationId", "planogramId", "customerId");
CREATE UNIQUE INDEX "mtm_planogram_targets_organizationId_planogramId_objectType_key"
  ON "mtm_planogram_targets"("organizationId", "planogramId", "objectType", "category");
CREATE INDEX "mtm_planogram_targets_customerId_idx" ON "mtm_planogram_targets"("customerId");

CREATE TABLE "mtm_planogram_checks" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "planogramId" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "visitId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "photoId" TEXT,
  "frame" JSONB,
  "marks" JSONB NOT NULL,
  "expectedFacings" INTEGER NOT NULL,
  "presentFacings" INTEGER NOT NULL,
  "status" "MtmPlanogramCheckStatus" NOT NULL,
  "scored" BOOLEAN NOT NULL DEFAULT true,
  "reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "note" TEXT,
  "taskId" TEXT,
  "requestKey" TEXT NOT NULL,
  "checkedByUserId" TEXT,
  "checkedByName" TEXT,
  "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_planogram_checks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_planogram_checks_score_check"
    CHECK ("expectedFacings" > 0 AND "presentFacings" BETWEEN 0 AND "expectedFacings")
);
CREATE UNIQUE INDEX "mtm_planogram_checks_organizationId_requestKey_key" ON "mtm_planogram_checks"("organizationId", "requestKey");
CREATE INDEX "mtm_planogram_checks_organizationId_planogramId_customerId__idx"
  ON "mtm_planogram_checks"("organizationId", "planogramId", "customerId", "checkedAt");
CREATE INDEX "mtm_planogram_checks_organizationId_checkedAt_idx" ON "mtm_planogram_checks"("organizationId", "checkedAt");
CREATE INDEX "mtm_planogram_checks_visitId_idx" ON "mtm_planogram_checks"("visitId");
CREATE INDEX "mtm_planogram_checks_photoId_idx" ON "mtm_planogram_checks"("photoId");
CREATE INDEX "mtm_planogram_checks_taskId_idx" ON "mtm_planogram_checks"("taskId");

ALTER TABLE "mtm_shelf_images" ADD CONSTRAINT "mtm_shelf_images_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_shelf_products" ADD CONSTRAINT "mtm_shelf_products_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_shelf_products" ADD CONSTRAINT "mtm_shelf_products_imageId_fkey"
  FOREIGN KEY ("imageId") REFERENCES "mtm_shelf_images"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "mtm_planograms" ADD CONSTRAINT "mtm_planograms_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planograms" ADD CONSTRAINT "mtm_planograms_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "mtm_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "mtm_planogram_versions" ADD CONSTRAINT "mtm_planogram_versions_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_versions" ADD CONSTRAINT "mtm_planogram_versions_organizationId_planogramId_fkey"
  FOREIGN KEY ("organizationId", "planogramId") REFERENCES "mtm_planograms"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_versions" ADD CONSTRAINT "mtm_planogram_versions_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "mtm_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "mtm_planogram_targets" ADD CONSTRAINT "mtm_planogram_targets_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_targets" ADD CONSTRAINT "mtm_planogram_targets_organizationId_planogramId_fkey"
  FOREIGN KEY ("organizationId", "planogramId") REFERENCES "mtm_planograms"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_targets" ADD CONSTRAINT "mtm_planogram_targets_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "mtm_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_organizationId_planogramId_fkey"
  FOREIGN KEY ("organizationId", "planogramId") REFERENCES "mtm_planograms"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_organizationId_versionId_fkey"
  FOREIGN KEY ("organizationId", "versionId") REFERENCES "mtm_planogram_versions"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "mtm_customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_visitId_fkey"
  FOREIGN KEY ("visitId") REFERENCES "mtm_visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_agentId_fkey"
  FOREIGN KEY ("agentId") REFERENCES "mtm_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_photoId_fkey"
  FOREIGN KEY ("photoId") REFERENCES "mtm_photos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_checks" ADD CONSTRAINT "mtm_planogram_checks_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "mtm_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A published version is what the stores were told and what their photos were
-- judged by: it is replaced by the next version, never rewritten.
CREATE FUNCTION "mtm_planogram_versions_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."planogramId", NEW."number", NEW."name", NEW."widthMm", NEW."shelves", NEW."facings", NEW."productCount", NEW."publishedAt")
     IS DISTINCT FROM
     (OLD."planogramId", OLD."number", OLD."name", OLD."widthMm", OLD."shelves", OLD."facings", OLD."productCount", OLD."publishedAt")
  THEN
    RAISE EXCEPTION 'a published planogram version cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "mtm_planogram_versions_frozen_trigger"
  BEFORE UPDATE ON "mtm_planogram_versions"
  FOR EACH ROW EXECUTE FUNCTION "mtm_planogram_versions_frozen"();

ALTER TABLE "mtm_shelf_images" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_shelf_images" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_shelf_images"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_shelf_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_shelf_products" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_shelf_products"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_planograms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_planograms" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_planograms"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_planogram_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_planogram_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_planogram_versions"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_planogram_targets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_planogram_targets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_planogram_targets"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_planogram_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_planogram_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_planogram_checks"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

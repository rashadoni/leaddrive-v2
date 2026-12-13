-- A planogram inside a visit (owner, 2026-12-13): the agent opens the shelf of
-- the store he is in, photographs it before and after, and says what is not there.
--
-- * mtm_planogram_photos — which shelf a visit's photo is of, and whether it was
--   taken before or after he set the shelf right. A table of its own, so the
--   photo table every other screen reads stays as it is;
-- * mtm_planogram_reports — what the agent himself marked, one row per shelf of
--   a visit. It is not a check: the office looks at the photo and decides.
--
-- New tables only: the previous build neither reads nor writes them.

SET lock_timeout = '3s';

CREATE TABLE "mtm_planogram_photos" (
  "photoId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "planogramId" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  CONSTRAINT "mtm_planogram_photos_pkey" PRIMARY KEY ("photoId"),
  CONSTRAINT "mtm_planogram_photos_stage_check" CHECK ("stage" IN ('BEFORE', 'AFTER'))
);
CREATE INDEX "mtm_planogram_photos_organizationId_planogramId_idx" ON "mtm_planogram_photos"("organizationId", "planogramId");

CREATE TABLE "mtm_planogram_reports" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "planogramId" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "visitId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "marks" JSONB NOT NULL,
  "expectedFacings" INTEGER NOT NULL,
  "presentFacings" INTEGER NOT NULL,
  "madeAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_planogram_reports_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_planogram_reports_score_check"
    CHECK ("expectedFacings" > 0 AND "presentFacings" BETWEEN 0 AND "expectedFacings")
);
CREATE UNIQUE INDEX "mtm_planogram_reports_visitId_planogramId_key" ON "mtm_planogram_reports"("visitId", "planogramId");
CREATE INDEX "mtm_planogram_reports_organizationId_planogramId_idx" ON "mtm_planogram_reports"("organizationId", "planogramId");

ALTER TABLE "mtm_planogram_photos" ADD CONSTRAINT "mtm_planogram_photos_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_photos" ADD CONSTRAINT "mtm_planogram_photos_photoId_fkey"
  FOREIGN KEY ("photoId") REFERENCES "mtm_photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_photos" ADD CONSTRAINT "mtm_planogram_photos_organizationId_planogramId_fkey"
  FOREIGN KEY ("organizationId", "planogramId") REFERENCES "mtm_planograms"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_planogram_reports" ADD CONSTRAINT "mtm_planogram_reports_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_reports" ADD CONSTRAINT "mtm_planogram_reports_organizationId_planogramId_fkey"
  FOREIGN KEY ("organizationId", "planogramId") REFERENCES "mtm_planograms"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_reports" ADD CONSTRAINT "mtm_planogram_reports_organizationId_versionId_fkey"
  FOREIGN KEY ("organizationId", "versionId") REFERENCES "mtm_planogram_versions"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_reports" ADD CONSTRAINT "mtm_planogram_reports_visitId_fkey"
  FOREIGN KEY ("visitId") REFERENCES "mtm_visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mtm_planogram_reports" ADD CONSTRAINT "mtm_planogram_reports_agentId_fkey"
  FOREIGN KEY ("agentId") REFERENCES "mtm_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mtm_planogram_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_planogram_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_planogram_photos"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_planogram_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_planogram_reports" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_planogram_reports"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

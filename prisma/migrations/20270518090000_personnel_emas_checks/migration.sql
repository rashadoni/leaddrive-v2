-- «ƏMAS-dan gətir» (owner 2027-01-02, mock docs/mockups/personnel-emas-import — «Давай, строй»).
--
--   mtm_emas_checks   one comparison of the company's labour contracts in the state's ƏMAS with its cards: what was written, what
--                     HR still have to do in ƏMAS, and what stood before, so that it can be taken back. Sealed with the
--                     organization's key: it names salaries.
--
-- The file itself is not kept. Additive: one new table.
CREATE TABLE "mtm_emas_checks" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "details" TEXT NOT NULL,
  "outside" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "undoneAt" TIMESTAMP(3),
  CONSTRAINT "mtm_emas_checks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_emas_checks_details_check" CHECK (length("details") > 0 AND "details" !~ '^\s*[{[]'),
  CONSTRAINT "mtm_emas_checks_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mtm_emas_checks_organizationId_createdAt_idx" ON "mtm_emas_checks"("organizationId", "createdAt");

ALTER TABLE "mtm_emas_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_emas_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_emas_checks"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

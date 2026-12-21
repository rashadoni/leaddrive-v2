-- «İmzalar», the last step of docs/module-plans/sign-approvals.md: a PDF kept with its places
-- (sign_templates), and one sending of a file to many people, each with their own copy
-- (sign_documents.batchId — the id of the sending's first copy).
--
-- Additive for the previous build: it never writes the column or the table.
CREATE TABLE "sign_templates" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileKey" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "fileHash" TEXT NOT NULL,
  "pages" JSONB NOT NULL,
  "places" JSONB NOT NULL,
  "draft" JSONB NOT NULL,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sign_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sign_templates_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "sign_templates_organizationId_title_key" ON "sign_templates"("organizationId", "title");
ALTER TABLE "sign_templates" ADD CONSTRAINT "sign_templates_hash_check" CHECK ("fileHash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "sign_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sign_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sign_templates"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "sign_documents" ADD COLUMN "batchId" TEXT;
CREATE INDEX "sign_documents_organizationId_batchId_idx" ON "sign_documents"("organizationId", "batchId");

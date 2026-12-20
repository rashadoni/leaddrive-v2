-- Personnel → documents, step 2b (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA», «Начинай шаг 2б»;
-- src/lib/mtm/employee-documents-store.ts).
--
--   mtm_employee_sign_documents — a document can now come from a ready template of the module (a hire order, a
--     business trip order, an acquaintance sheet): the template, what was filled in (frozen as sent) and, for an
--     order, its number. One number per template in a year, and a recalled order keeps its number — the row is
--     never deleted, so the index holds it.
--   mtm_employee_doc_templates — a PDF of the company's own («Sizin şablonlar») kept to send again: the bytes
--     sealed with the organization's key in a private directory, the row only names them. One name per company.
--
-- A sending «Hamıya göndər» needs nothing new here: every copy is an «İmzalar» document with `batchId`, linked to
-- its card like any other.
--
-- Additive: new nullable columns and a new table the previous build neither reads nor writes; the source check
-- only widens.
ALTER TABLE "mtm_employee_sign_documents" DROP CONSTRAINT "mtm_employee_sign_documents_source_check";
ALTER TABLE "mtm_employee_sign_documents" ADD CONSTRAINT "mtm_employee_sign_documents_source_check" CHECK ("source" IN ('file', 'leave_order', 'template'));
ALTER TABLE "mtm_employee_sign_documents"
  ADD COLUMN "templateKey" TEXT,
  ADD COLUMN "orderYear" INTEGER,
  ADD COLUMN "orderNumber" TEXT,
  ADD COLUMN "fields" JSONB;
ALTER TABLE "mtm_employee_sign_documents"
  ADD CONSTRAINT "mtm_employee_sign_documents_template_check" CHECK (("source" = 'template') = ("templateKey" IS NOT NULL)),
  ADD CONSTRAINT "mtm_employee_sign_documents_templateKey_check" CHECK ("templateKey" IS NULL OR "templateKey" IN ('hire', 'trip', 'acquaintance')),
  ADD CONSTRAINT "mtm_employee_sign_documents_fields_check" CHECK (("fields" IS NULL) = ("templateKey" IS NULL)),
  ADD CONSTRAINT "mtm_employee_sign_documents_number_check" CHECK (
    ("orderNumber" IS NULL) = ("orderYear" IS NULL)
    -- `IS NOT NULL` is written out: `NULL IN (…)` is unknown, and a CHECK lets unknown through.
    AND ("orderNumber" IS NULL OR ("templateKey" IS NOT NULL AND "templateKey" IN ('hire', 'trip') AND length(btrim("orderNumber")) BETWEEN 1 AND 30 AND "orderYear" BETWEEN 2000 AND 2200))
  );
CREATE UNIQUE INDEX "mtm_employee_sign_documents_order_number_key"
  ON "mtm_employee_sign_documents"("organizationId", "templateKey", "orderYear", "orderNumber") WHERE "orderNumber" IS NOT NULL;

CREATE TABLE "mtm_employee_doc_templates" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileKey" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "pages" INTEGER NOT NULL,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_employee_doc_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_employee_doc_templates_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 200),
  CONSTRAINT "mtm_employee_doc_templates_fileName_check" CHECK (length("fileName") BETWEEN 1 AND 255),
  CONSTRAINT "mtm_employee_doc_templates_fileKey_check" CHECK ("fileKey" ~ '^[0-9a-f]{32}\.pdf$'),
  CONSTRAINT "mtm_employee_doc_templates_fileSize_check" CHECK ("fileSize" > 0 AND "fileSize" <= 10485760),
  CONSTRAINT "mtm_employee_doc_templates_pages_check" CHECK ("pages" BETWEEN 1 AND 200),
  CONSTRAINT "mtm_employee_doc_templates_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_employee_doc_templates_organizationId_fileKey_key" ON "mtm_employee_doc_templates"("organizationId", "fileKey");
CREATE UNIQUE INDEX "mtm_employee_doc_templates_organizationId_title_key" ON "mtm_employee_doc_templates"("organizationId", lower(btrim("title")));
CREATE INDEX "mtm_employee_doc_templates_organizationId_createdAt_idx" ON "mtm_employee_doc_templates"("organizationId", "createdAt");

ALTER TABLE "mtm_employee_doc_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_employee_doc_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_employee_doc_templates"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

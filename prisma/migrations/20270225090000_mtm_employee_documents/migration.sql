-- Personnel → the employee's documents (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA», «Давай»;
-- src/lib/mtm/employee-documents-store.ts). Two things on the card's «Sənədlər» tab:
--
--   mtm_employee_files — what HR keeps for a person (a copy of the identity card, a scanned contract): the
--     bytes are sealed with the organization's key in a private directory, the row only names them.
--   mtm_employee_sign_documents — which documents of «İmzalar» were sent to this person from the personnel
--     module, and from what (a leave order or a file). The signing itself stays «İmzalar»'s.
--
-- Additive: new tables the previous build neither reads nor writes. They go with their card and with their
-- organization. A signed document stays in «İmzalar» when its card goes: what was signed is not erased.
CREATE TABLE "mtm_employee_files" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileKey" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "uploadedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_employee_files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_employee_files_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 200),
  CONSTRAINT "mtm_employee_files_fileName_check" CHECK (length("fileName") BETWEEN 1 AND 255),
  CONSTRAINT "mtm_employee_files_fileKey_check" CHECK ("fileKey" ~ '^[0-9a-f]{32}\.(pdf|jpg|png|webp)$'),
  CONSTRAINT "mtm_employee_files_mimeType_check" CHECK ("mimeType" IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT "mtm_employee_files_fileSize_check" CHECK ("fileSize" > 0 AND "fileSize" <= 10485760),
  CONSTRAINT "mtm_employee_files_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employee_files_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_employee_files_organizationId_fileKey_key" ON "mtm_employee_files"("organizationId", "fileKey");
CREATE INDEX "mtm_employee_files_organizationId_agentId_createdAt_idx" ON "mtm_employee_files"("organizationId", "agentId", "createdAt");

CREATE TABLE "mtm_employee_sign_documents" (
  "signDocumentId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "leaveOrderId" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_employee_sign_documents_pkey" PRIMARY KEY ("signDocumentId"),
  CONSTRAINT "mtm_employee_sign_documents_source_check" CHECK ("source" IN ('file', 'leave_order')),
  CONSTRAINT "mtm_employee_sign_documents_order_check" CHECK (("source" = 'leave_order') = ("leaveOrderId" IS NOT NULL)),
  CONSTRAINT "mtm_employee_sign_documents_signDocumentId_fkey"
    FOREIGN KEY ("signDocumentId") REFERENCES "sign_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employee_sign_documents_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employee_sign_documents_organizationId_agentId_fkey"
    FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_employee_sign_documents_leaveOrderId_fkey"
    FOREIGN KEY ("leaveOrderId") REFERENCES "mtm_leave_orders"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);
CREATE INDEX "mtm_employee_sign_documents_organizationId_agentId_createdAt_idx" ON "mtm_employee_sign_documents"("organizationId", "agentId", "createdAt");
CREATE INDEX "mtm_employee_sign_documents_organizationId_createdAt_idx" ON "mtm_employee_sign_documents"("organizationId", "createdAt");
CREATE INDEX "mtm_employee_sign_documents_leaveOrderId_idx" ON "mtm_employee_sign_documents"("leaveOrderId");

ALTER TABLE "mtm_employee_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_employee_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_employee_files"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "mtm_employee_sign_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_employee_sign_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_employee_sign_documents"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

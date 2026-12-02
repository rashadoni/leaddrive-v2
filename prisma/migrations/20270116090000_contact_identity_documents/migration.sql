-- A private person as the other side of a contract (owner 2026-12-02, mock «Договор с физлицом по FİN», «Давай»;
-- src/lib/contacts/person-document-store.ts): the person's identity document — legal name, FİN, document,
-- registration address — sealed with the organization's key, and a blind index of the whole FİN to find them by it.
--
-- Additive: a new table the previous build neither reads nor writes.
CREATE TABLE "contact_identity_documents" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "contactId" TEXT NOT NULL,
  "document" TEXT NOT NULL,
  "finBlindIndex" TEXT,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "contact_identity_documents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "contact_identity_documents_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "contact_identity_documents_contactId_fkey"
    FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "contact_identity_documents_contactId_key" ON "contact_identity_documents"("contactId");
CREATE INDEX "contact_identity_documents_organizationId_finBlindIndex_idx" ON "contact_identity_documents"("organizationId", "finBlindIndex");

ALTER TABLE "contact_identity_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contact_identity_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "contact_identity_documents"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

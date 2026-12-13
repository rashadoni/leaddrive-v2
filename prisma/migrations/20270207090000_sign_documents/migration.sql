-- «İmzalar» — any PDF sent for signature (docs/module-plans/sign-approvals.md, owner 2026-12-13,
-- «Давай»). Until now an envelope belonged to a contract, so a handover act, an NDA or an
-- acknowledgement made outside the CRM could not be signed here.
--
--  * sign_documents — the uploaded file (sealed on disk, its SHA-256 here), where each person
--    signs, the draft of who signs, the card it belongs to, and the finished file.
--  * esign_envelopes.contractId becomes optional and signDocumentId joins it: an envelope signs
--    exactly one of the two. Every existing envelope has a contract and stays as it is.
--  * esign_signers.userId — a colleague who signs from the CRM; placeValues — what the signer
--    typed into the text places.
--
-- Additive for the previous build: it writes contractId always and never reads the new columns.
CREATE TABLE "sign_documents" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileKey" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "fileHash" TEXT NOT NULL,
  "pages" JSONB NOT NULL,
  "places" JSONB NOT NULL DEFAULT '[]',
  "draft" JSONB NOT NULL DEFAULT '{}',
  "companyId" TEXT,
  "contactId" TEXT,
  "dealId" TEXT,
  "signedFileKey" TEXT,
  "signedFileHash" TEXT,
  "signedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sign_documents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sign_documents_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "sign_documents_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "sign_documents_contactId_fkey"
    FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "sign_documents_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "deals"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "sign_documents_organizationId_createdAt_idx" ON "sign_documents"("organizationId", "createdAt");
CREATE INDEX "sign_documents_companyId_idx" ON "sign_documents"("companyId");
CREATE INDEX "sign_documents_contactId_idx" ON "sign_documents"("contactId");
CREATE INDEX "sign_documents_dealId_idx" ON "sign_documents"("dealId");

ALTER TABLE "sign_documents" ADD CONSTRAINT "sign_documents_hash_check"
  CHECK ("fileHash" ~ '^[0-9a-f]{64}$' AND ("signedFileHash" IS NULL OR "signedFileHash" ~ '^[0-9a-f]{64}$'));
-- A finished file is all three or nothing.
ALTER TABLE "sign_documents" ADD CONSTRAINT "sign_documents_signed_check"
  CHECK (num_nonnulls("signedFileKey", "signedFileHash", "signedAt") IN (0, 3));

-- What people put their names to never changes: not the original, and not the finished file once written.
CREATE OR REPLACE FUNCTION sign_documents_file_immutable_fn()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."fileKey" <> OLD."fileKey" OR NEW."fileHash" <> OLD."fileHash" OR NEW."organizationId" <> OLD."organizationId" THEN
    RAISE EXCEPTION 'sign_documents: the file is immutable (document %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."signedFileKey" IS NOT NULL AND
     (NEW."signedFileKey" IS DISTINCT FROM OLD."signedFileKey" OR NEW."signedFileHash" IS DISTINCT FROM OLD."signedFileHash") THEN
    RAISE EXCEPTION 'sign_documents: the signed file is immutable (document %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER sign_documents_file_immutable_trigger
  BEFORE UPDATE ON "sign_documents" FOR EACH ROW EXECUTE FUNCTION sign_documents_file_immutable_fn();

ALTER TABLE "sign_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sign_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sign_documents"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "esign_envelopes" ALTER COLUMN "contractId" DROP NOT NULL;
ALTER TABLE "esign_envelopes" ADD COLUMN "signDocumentId" TEXT;
ALTER TABLE "esign_envelopes" ADD CONSTRAINT "esign_envelopes_signDocumentId_fkey"
  FOREIGN KEY ("signDocumentId") REFERENCES "sign_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "esign_envelopes_signDocumentId_idx" ON "esign_envelopes"("signDocumentId");
-- An envelope signs one thing: a contract (with or without a document of its chain), or a PDF.
ALTER TABLE "esign_envelopes" ADD CONSTRAINT "esign_envelopes_owner_check"
  CHECK (num_nonnulls("contractId", "signDocumentId") = 1 AND ("signDocumentId" IS NULL OR "documentId" IS NULL));

ALTER TABLE "esign_signers" ADD COLUMN "userId" TEXT, ADD COLUMN "placeValues" JSONB;
CREATE INDEX "esign_signers_organizationId_userId_idx" ON "esign_signers"("organizationId", "userId");

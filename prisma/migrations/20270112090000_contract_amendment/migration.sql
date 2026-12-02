-- An amendment to a signed contract — the third document of the chain beside the price protocol and the act
-- (owner 2026-12-02, mock «Договор после подписи», «Доп. соглашение», «Давай»). It changes protocol lines from a
-- day, the contract's term, or a clause; both sides sign it, and the signed contract text is never rewritten
-- (src/lib/clm/contract-amendment.ts). A protocol, act or amendment may also be recorded as signed on paper, its
-- scan kept as a contract file of its own kind.
--
-- Additive: the previous build neither reads nor writes these columns, and writes only the earlier kinds and
-- file purposes.
ALTER TABLE "contract_documents" DROP CONSTRAINT IF EXISTS "contract_documents_kind_check";
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_kind_check" CHECK ("kind" IN ('price_protocol', 'acceptance_act', 'amendment'));

ALTER TABLE "contract_documents" ADD COLUMN "signedBy" TEXT;
ALTER TABLE "contract_documents" ADD COLUMN "changeKind" TEXT;
ALTER TABLE "contract_documents" ADD COLUMN "baseDocumentId" TEXT;
ALTER TABLE "contract_documents" ADD COLUMN "amendmentId" TEXT;
ALTER TABLE "contract_documents" ADD COLUMN "newEndDate" TIMESTAMP(3);
ALTER TABLE "contract_documents" ADD COLUMN "clauseText" TEXT;
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_change_kind_check" CHECK (
    -- IS NOT NULL: a NULL inside IN would make the whole CHECK unknown, and an unknown CHECK passes.
    ("kind" = 'amendment' AND "changeKind" IS NOT NULL AND "changeKind" IN ('lines', 'term', 'text'))
    OR ("kind" <> 'amendment' AND "changeKind" IS NULL)
  );
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_amendment_result_check" CHECK ("amendmentId" IS NULL OR "kind" = 'price_protocol');
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_baseDocumentId_fkey"
    FOREIGN KEY ("baseDocumentId") REFERENCES "contract_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contract_documents"
  ADD CONSTRAINT "contract_documents_amendmentId_fkey"
    FOREIGN KEY ("amendmentId") REFERENCES "contract_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "contract_documents_amendmentId_key" ON "contract_documents"("amendmentId");
CREATE INDEX "contract_documents_baseDocumentId_idx" ON "contract_documents"("baseDocumentId");

ALTER TABLE "contract_document_lines" ADD COLUMN "baseLineId" TEXT;

ALTER TABLE "contract_files" ADD COLUMN "documentId" TEXT;
ALTER TABLE "contract_files"
  ADD CONSTRAINT "contract_files_documentId_fkey"
    FOREIGN KEY ("documentId") REFERENCES "contract_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "contract_files_documentId_idx" ON "contract_files"("documentId");
ALTER TABLE "contract_files" DROP CONSTRAINT IF EXISTS "contract_files_purpose_check";
ALTER TABLE "contract_files"
  ADD CONSTRAINT "contract_files_purpose_check" CHECK ("purpose" IN ('attachment', 'signed_copy', 'termination_copy', 'letter', 'document_copy'));

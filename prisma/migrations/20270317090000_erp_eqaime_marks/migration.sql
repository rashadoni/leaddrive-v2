-- ERP card 019 (scripts/erp/README.md): the number of the e-qaimə given to a document that is posted already — who gave
-- it and when, without a new posting (rule E-06) — and the two marks: «Подписан» of «Реализация», «Оригинал получен» of
-- «Поступление» (E-08). The reports of the warehouse read the book as it is and need no table.
SET LOCAL lock_timeout = '3s';

ALTER TABLE "erp_documents"
  ADD COLUMN "signed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "originalReceived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_signed_check" CHECK (NOT "signed" OR "kind" = 'sale');
ALTER TABLE "erp_documents" ADD CONSTRAINT "erp_documents_original_check" CHECK (NOT "originalReceived" OR "kind" = 'receipt');

-- Each time «Накладная №» or «от» of a document changed: what they became, by whom, when. Only ever added to.
CREATE TABLE "erp_eqaime_entries" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "date" DATE,
    "authorId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_eqaime_entries_pkey" PRIMARY KEY ("organizationId", "id"),
    CONSTRAINT "erp_eqaime_entries_number_check" CHECK ("number" = '' OR "number" ~ '^MT[0-9]{12}$')
);
CREATE INDEX "erp_eqaime_entries_document_idx" ON "erp_eqaime_entries"("organizationId", "documentId", "createdAt" DESC);

ALTER TABLE "erp_eqaime_entries" ADD CONSTRAINT "erp_eqaime_entries_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "erp_eqaime_entries" ADD CONSTRAINT "erp_eqaime_entries_document_fkey"
  FOREIGN KEY ("organizationId", "documentId") REFERENCES "erp_documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE TRIGGER erp_eqaime_entries_append_only BEFORE UPDATE OR DELETE ON "erp_eqaime_entries"
  FOR EACH ROW EXECUTE FUNCTION erp_book_append_only();
CREATE TRIGGER erp_eqaime_entries_no_truncate BEFORE TRUNCATE ON "erp_eqaime_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION erp_book_reject_truncate();

-- The application role adds to it and reads it, as it does with the books (20270311090000).
DO $$
DECLARE
  app_owner text;
BEGIN
  SELECT tableowner INTO app_owner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'social_mentions';
  IF app_owner IS NOT NULL AND app_owner <> current_user THEN
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."erp_eqaime_entries" FROM %I', app_owner);
  END IF;
END $$;

ALTER TABLE "erp_eqaime_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "erp_eqaime_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "erp_eqaime_entries"
  USING ("organizationId" = erp_require_org()) WITH CHECK ("organizationId" = erp_require_org());

-- «Наличие e-qaimə» reads the posted documents that have no number yet.
CREATE INDEX "erp_documents_without_eqaime_idx" ON "erp_documents"("organizationId", "date")
  WHERE "state" = 'posted' AND "incomingNumber" = '' AND "kind" IN ('receipt', 'sale');

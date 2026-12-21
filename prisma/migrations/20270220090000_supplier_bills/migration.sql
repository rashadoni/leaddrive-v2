-- Supplier bills (owner 2026-12-14, «Да, начни» to «счета поставщиков»; src/lib/finance/bill-store.ts).
--
--  * bill_files — the bill as the supplier sent it: a sealed file under bill-files/<organization>/.
--  * A bill's number belongs to its supplier. It was unique in the whole company, so the second supplier with a bill
--    «15» could not be entered at all. Now the number is refused only from the same supplier in the same year (small
--    suppliers start from 1 every January), by bill-store.ts under the lock of the organization's row — the one place
--    that writes a bill's number.
--
-- Safe for the previous build: a table it does not read, and a constraint that is only looser. IF EXISTS: in a
-- database built from the migrations alone `bills` is the stub of 20260525255000_create_legacy_billing_core.
CREATE TABLE "bill_files" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileKey" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "mimeType" TEXT NOT NULL,
  "uploadedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bill_files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bill_files_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bill_files_billId_fkey"
    FOREIGN KEY ("billId") REFERENCES "bills"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "bill_files_billId_idx" ON "bill_files"("billId");
CREATE INDEX "bill_files_organizationId_idx" ON "bill_files"("organizationId");
ALTER TABLE "bill_files" ADD CONSTRAINT "bill_files_size_check" CHECK ("fileSize" > 0);

ALTER TABLE "bill_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bill_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bill_files"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "bills" DROP CONSTRAINT IF EXISTS "bills_organizationId_billNumber_key";
DROP INDEX IF EXISTS "bills_organizationId_billNumber_key";

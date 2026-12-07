-- A lead can name the company card it is about (src/lib/leads/lead-company.ts). Additive: the column
-- is empty for every lead until someone links it; the text `companyName` is untouched.
ALTER TABLE "leads" ADD COLUMN "companyId" TEXT;

CREATE INDEX "leads_organizationId_companyId_idx" ON "leads"("organizationId", "companyId");

ALTER TABLE "leads" ADD CONSTRAINT "leads_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

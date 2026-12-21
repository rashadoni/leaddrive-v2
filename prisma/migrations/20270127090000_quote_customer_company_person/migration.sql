-- A quote is made out to a company or to a person, not only to a deal (owner 2026-12-07: «кп может быть и
-- конкретному человеку и компании так как может запросить физ лицо»; src/lib/cpq/quote-customer.ts).
-- Until now the customer field of a quote searched deals only: a person or a company with no deal yet
-- could not be chosen, and the send panel had nobody's number to offer.
--
--  * quotes.companyId — the company the quote is for;
--  * quotes.contactId — the person it is for (a person of a company carries both, the company being
--    that person's own; a private person carries the person alone).
--
-- A quote tied to a deal carries neither — its customer is the deal's, read as before.
--
-- Additive: two nullable columns no previous build reads or writes. Deleting the company or the person
-- leaves the quote, with the typed name it prints.
ALTER TABLE "quotes"
  ADD COLUMN "companyId" TEXT,
  ADD COLUMN "contactId" TEXT;

ALTER TABLE "quotes" ADD CONSTRAINT "quotes_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_contactId_fkey"
  FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "quotes_org_companyId_idx" ON "quotes"("organizationId", "companyId");
CREATE INDEX "quotes_org_contactId_idx" ON "quotes"("organizationId", "contactId");

-- One customer at a time: a deal, or a company and/or a person — never a deal together with either.
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_one_customer_check"
  CHECK ("dealId" IS NULL OR ("companyId" IS NULL AND "contactId" IS NULL));

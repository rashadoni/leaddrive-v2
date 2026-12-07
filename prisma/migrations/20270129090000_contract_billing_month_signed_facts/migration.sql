-- Contracts, finishing the 2026-12-05 audit (owner 2026-12-07: «5. изменяй», «6. если рекомендуется и бест
-- практис делает то принимаю»).
--
-- invoices.billingMonth — a contract's monthly invoice says which month it is for. A cancelled or refunded one
-- gives the month back to «Выставить счёт», and the finance job invoices the months it missed (as drafts).
-- Invoices made before this column carry none; src/lib/clm/contract-billing.ts reads them by the protocol's
-- billedMonth, as before.
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "billingMonth" TEXT;
ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_billing_month_format";
ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_billing_month_format"
  CHECK ("billingMonth" IS NULL OR "billingMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
CREATE INDEX IF NOT EXISTS "invoices_contract_billing_month_idx" ON "invoices" ("contractId", "billingMonth") WHERE "billingMonth" IS NOT NULL;

-- contracts.releasedBillingMonths — months whose monthly invoice was deleted: «Выставить счёт» may make them
-- again, the finance job does not. A cancelled or refunded invoice keeps its row and says so itself.
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "releasedBillingMonths" TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

-- contract_documents.signedFacts — what a protocol, act or amendment named (parties, contract number and date…)
-- when its text was frozen for signing. The signed PDF prints these instead of today's requisites.
ALTER TABLE "contract_documents" ADD COLUMN IF NOT EXISTS "signedFacts" JSONB;

-- esign_signers.codeSendTotal — codes sent for one signing link in all: the cap over the link's life.
ALTER TABLE "esign_signers" ADD COLUMN IF NOT EXISTS "codeSendTotal" INTEGER NOT NULL DEFAULT 0;

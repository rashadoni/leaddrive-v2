-- Auto-renewal of a contract (owner 2026-12-01, «Давай» on the mock
-- «Автопродление»): «renews for N months unless a party objects M days before
-- the end» is a common clause here, and until now such a contract became
-- «Истёк» on its end date — no reminders, no invoices for the new term.
--
-- Additive: every column is nullable or defaulted, and a contract without the
-- flag behaves exactly as before. The previous build ignores the columns; it
-- would still expire a contract with the flag on its end date, as it always did.

ALTER TABLE "contracts"
  ADD COLUMN "autoRenew" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "autoRenewMonths" INTEGER,
  ADD COLUMN "autoRenewNoticeDays" INTEGER,
  ADD COLUMN "autoRenewTermAmount" DECIMAL(18, 4),
  ADD COLUMN "autoRenewCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "autoRenewedAt" TIMESTAMP(3),
  ADD COLUMN "autoRenewStoppedAt" TIMESTAMP(3),
  ADD COLUMN "autoRenewStoppedBy" TEXT,
  ADD COLUMN "autoRenewKeptFor" TIMESTAMP(3);

-- A contract that renews by itself says for how long and until when one may object.
ALTER TABLE "contracts"
  ADD CONSTRAINT "contracts_auto_renew_terms_check"
  CHECK (NOT "autoRenew" OR ("autoRenewMonths" IS NOT NULL AND "autoRenewNoticeDays" IS NOT NULL));

ALTER TABLE "contracts"
  ADD CONSTRAINT "contracts_auto_renew_months_check"
  CHECK ("autoRenewMonths" IS NULL OR ("autoRenewMonths" BETWEEN 1 AND 120));

ALTER TABLE "contracts"
  ADD CONSTRAINT "contracts_auto_renew_notice_check"
  CHECK ("autoRenewNoticeDays" IS NULL OR ("autoRenewNoticeDays" BETWEEN 0 AND 365));

-- It renews a term that has an end: without an end date there is nothing to renew.
ALTER TABLE "contracts"
  ADD CONSTRAINT "contracts_auto_renew_end_date_check"
  CHECK (NOT "autoRenew" OR "endDate" IS NOT NULL);

ALTER TABLE "contracts"
  ADD CONSTRAINT "contracts_auto_renew_count_check"
  CHECK ("autoRenewCount" >= 0);

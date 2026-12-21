-- A fund's rules run and a recurring invoice is made by itself (owner 2026-12-15, «Да, начни»).
-- src/lib/finance/fund-rules.ts, src/lib/invoices/recurring-issue.ts.
--
-- Safe for the previous build: a column with a default, a column it does not read, and keys it never meets (it writes
-- neither these ledger kinds nor a day of a schedule).

-- From when a rule counts. A rule written before today starts now: what came before it was never counted, and
-- counting a year of payments at once on the day of the release would be a surprise, not a rule.
ALTER TABLE "fund_rules" ADD COLUMN "activeSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- One deposit a payment, one a month, one taking back a deleted payment: however many runs meet it at once.
CREATE UNIQUE INDEX "fund_transactions_rule_key"
  ON "fund_transactions" ("organizationId", "relatedType", "relatedId")
  WHERE "relatedType" IN ('rule_payment', 'rule_month', 'rule_reversal');

-- One invoice a day of a recurring invoice's schedule.
ALTER TABLE "invoices" ADD COLUMN "recurringRunAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "invoices_recurring_run_key" ON "invoices" ("recurringInvoiceId", "recurringRunAt");

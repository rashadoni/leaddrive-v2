-- «Ayrılmış pul» (owner 2026-12-28, docs/mockups/funds — «Давай, строй»): a fund says what it is for and by which day it
-- is needed. The fund, its balance and its ledger are event-sourced (20260901100000) and stay exactly as they are: what the
-- screen adds stands beside them, in a table of its own.
--
-- Additive: a table and a nullable column the previous build neither reads nor writes, and keys it never meets.
CREATE TABLE "fund_plans" (
  "fundId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "dueOn" DATE,
  "repeats" BOOLEAN NOT NULL DEFAULT false,
  -- The day it was told that the money will not be enough for (src/lib/finance/envelopes/notice.ts).
  "toldFor" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fund_plans_pkey" PRIMARY KEY ("fundId"),
  CONSTRAINT "fund_plans_kind_check" CHECK ("kind" IN ('tax', 'salary', 'reserve', 'bonus', 'leave', 'purchase', 'loan', 'other')),
  CONSTRAINT "fund_plans_repeats_check" CHECK (NOT "repeats" OR "dueOn" IS NOT NULL),
  CONSTRAINT "fund_plans_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fund_plans_organizationId_fundId_fkey" FOREIGN KEY ("organizationId", "fundId") REFERENCES "funds"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "fund_plans_organizationId_idx" ON "fund_plans"("organizationId");
CREATE UNIQUE INDEX "fund_plans_organizationId_fundId_key" ON "fund_plans"("organizationId", "fundId");

-- «Нет, пусть лежат»: the bank's line is not asked about again.
ALTER TABLE "bank_statement_lines" ADD COLUMN "fundKeptAt" TIMESTAMP(3);

-- One press, one line of the bank, one payment and one taking back move an envelope once, however many requests meet.
CREATE UNIQUE INDEX "fund_transactions_envelope_key"
  ON "fund_transactions" ("organizationId", "relatedType", "relatedId")
  WHERE "relatedType" IN ('hand', 'bank_line', 'payment', 'taken_back');

ALTER TABLE "fund_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fund_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "fund_plans"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

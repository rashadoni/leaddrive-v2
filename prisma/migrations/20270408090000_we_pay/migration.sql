-- «Мы платим» (owner 2026-12-27, docs/mockups/we-pay — «Давай, строй»): a supplier's bill and the consent to pay it are
-- one thing now. The consent used to live only on a payment order beside the bill; it is kept on the bill itself — who
-- was asked, who agreed, who refused and why. Orders written elsewhere (payroll, a colleague's request) stay as they are
-- and stand in the same list.
--
-- Additive: nullable columns and a new table the previous build neither reads nor writes.
ALTER TABLE "bills"
  ADD COLUMN "approvalAskedAt" TIMESTAMP(3),
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "approvedBy" TEXT,
  ADD COLUMN "refusedAt" TIMESTAMP(3),
  ADD COLUMN "refusedBy" TEXT,
  ADD COLUMN "refusalReason" TEXT,
  -- Made by a monthly payment, for one of its days: a day makes one bill, however many runs meet it.
  ADD COLUMN "monthlyBillId" TEXT,
  ADD COLUMN "monthlyOn" DATE,
  ADD CONSTRAINT "bills_one_answer_check" CHECK ("approvedAt" IS NULL OR "refusedAt" IS NULL),
  ADD CONSTRAINT "bills_refusal_said_check" CHECK ("refusedAt" IS NULL OR ("refusedBy" IS NOT NULL AND "refusalReason" IS NOT NULL AND length(btrim("refusalReason")) > 0));
CREATE UNIQUE INDEX "bills_monthlyBillId_monthlyOn_key" ON "bills"("monthlyBillId", "monthlyOn");

-- From which of our accounts it was paid; empty — nobody said, or cash.
ALTER TABLE "bill_payments" ADD COLUMN "bankAccountId" TEXT;
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An incoming e-qaimə the person said needs no payment here (paid long ago, entered by hand).
ALTER TABLE "e_qaime_invoices" ADD COLUMN "payHiddenAt" TIMESTAMP(3);

CREATE TABLE "monthly_bills" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "vendorId" TEXT,
  "vendorName" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "amount" DECIMAL(18,4) NOT NULL,
  "currency" TEXT NOT NULL,
  "category" TEXT,
  -- The day of the month it is to be paid by; a shorter month takes its last day.
  "dayOfMonth" INTEGER NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "nextOn" DATE NOT NULL,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "monthly_bills_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "monthly_bills_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "monthly_bills_day_check" CHECK ("dayOfMonth" BETWEEN 1 AND 31),
  CONSTRAINT "monthly_bills_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "monthly_bills_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "monthly_bills_organizationId_isActive_nextOn_idx" ON "monthly_bills"("organizationId", "isActive", "nextOn");

ALTER TABLE "monthly_bills" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "monthly_bills" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "monthly_bills"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

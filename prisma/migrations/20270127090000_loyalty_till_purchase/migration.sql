-- Loyalty: the till does everything (owner 2026-12-07, mockup «Касса делает всё» —
-- «Давай»). A purchase at the till is one row: the bill, what a promo code and
-- the customer's points took off it, what was paid and earned, and the rows that
-- moved the points. A second tap of «Провести» carries the same request key and
-- is the same purchase. The cashier who made it (or an administrator) may cancel
-- it within 30 minutes; the row stays and says who cancelled it.
--
-- Additive only: a new table under the standard tenant policy, which reads
-- `app.org_id` (src/__tests__/migration-rls-setting-name.test.ts).

SET lock_timeout = '3s';

CREATE TABLE "loyalty_till_purchases" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "loyaltyAccountId" TEXT NOT NULL,
  "contactId" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "promoCodeId" TEXT,
  "promoCodeText" TEXT,
  "promoDiscount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "promoRedemptionId" TEXT,
  "pointsSpent" INTEGER NOT NULL DEFAULT 0,
  "pointsValue" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "paidAmount" DECIMAL(12,2) NOT NULL,
  "pointsEarned" INTEGER NOT NULL DEFAULT 0,
  "earnTransactionId" TEXT,
  "spendTransactionId" TEXT,
  "confirmation" TEXT,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelledBy" TEXT,
  "cancelledAt" TIMESTAMP(3),
  CONSTRAINT "loyalty_till_purchases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "loyalty_till_purchases_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_till_purchases_loyaltyAccountId_fkey"
    FOREIGN KEY ("loyaltyAccountId") REFERENCES "loyalty_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_till_purchases_promoCodeId_fkey"
    FOREIGN KEY ("promoCodeId") REFERENCES "promo_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "loyalty_till_purchases_earnTransactionId_fkey"
    FOREIGN KEY ("earnTransactionId") REFERENCES "loyalty_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "loyalty_till_purchases_spendTransactionId_fkey"
    FOREIGN KEY ("spendTransactionId") REFERENCES "loyalty_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  -- The money adds up: what was paid is the bill less the promo code and the points.
  CONSTRAINT "loyalty_till_purchases_amounts_check" CHECK (
    "amount" > 0 AND "promoDiscount" >= 0 AND "pointsValue" >= 0 AND "paidAmount" >= 0
    AND "pointsSpent" >= 0 AND "pointsEarned" >= 0
    AND "paidAmount" = "amount" - "promoDiscount" - "pointsValue"
  ),
  -- Points paid with have a value and say how the customer confirmed them; no points, neither.
  -- `IS NOT NULL` is spelled out: `NULL IN (…)` is unknown, and a CHECK lets unknown through.
  CONSTRAINT "loyalty_till_purchases_points_check" CHECK (
    ("pointsSpent" = 0 AND "pointsValue" = 0 AND "confirmation" IS NULL)
    OR ("pointsSpent" > 0 AND "pointsValue" > 0 AND "confirmation" IS NOT NULL AND "confirmation" IN ('code', 'admin', 'off'))
  ),
  -- A discount comes from a named code.
  CONSTRAINT "loyalty_till_purchases_promo_check" CHECK ("promoCodeText" IS NOT NULL OR "promoDiscount" = 0),
  -- A cancellation says who cancelled.
  CONSTRAINT "loyalty_till_purchases_cancel_check" CHECK (("cancelledAt" IS NULL) = ("cancelledBy" IS NULL))
);

CREATE UNIQUE INDEX "loyalty_till_purchases_request_uniq" ON "loyalty_till_purchases"("organizationId", "requestKey");
CREATE UNIQUE INDEX "loyalty_till_purchases_earnTransactionId_key" ON "loyalty_till_purchases"("earnTransactionId");
CREATE UNIQUE INDEX "loyalty_till_purchases_spendTransactionId_key" ON "loyalty_till_purchases"("spendTransactionId");
CREATE INDEX "loyalty_till_purchases_org_created_idx" ON "loyalty_till_purchases"("organizationId", "createdAt");
CREATE INDEX "loyalty_till_purchases_account_created_idx" ON "loyalty_till_purchases"("loyaltyAccountId", "createdAt");

ALTER TABLE "loyalty_till_purchases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_till_purchases" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_till_purchases"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

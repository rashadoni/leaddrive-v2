-- Loyalty: the till and the card's protection (owner 2026-12-06, mockup
-- «Касса» and «Защита карты» — «Давай»).
--
--   • a purchase at the till keeps its amount, so «продажи по картам» and the
--     average bill can be counted from the day this ships;
--   • a reward is handed over at the till, and the hand-over says who did it
--     and how it was confirmed (the customer's WhatsApp code, an administrator
--     without one, or the code turned off);
--   • the code itself — one row per member, an HMAC only.
--
-- Additive only. Every existing redemption keeps `fulfilled` with no hand-over
-- recorded (it was fulfilled before the till knew), every existing transaction
-- keeps a null amount. The new table's policy reads `app.org_id`, the setting
-- every tenant path sets (src/__tests__/migration-rls-setting-name.test.ts).

SET lock_timeout = '3s';

ALTER TABLE "loyalty_transactions"
  ADD COLUMN "purchaseAmount" DECIMAL(12,2),
  ADD COLUMN "purchaseCurrency" TEXT;

ALTER TABLE "loyalty_transactions"
  ADD CONSTRAINT "loyalty_transactions_purchase_check"
  CHECK ("purchaseAmount" IS NULL OR ("purchaseAmount" > 0 AND "type" = 'earn' AND "purchaseCurrency" IS NOT NULL));

ALTER TABLE "loyalty_redemptions"
  ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'portal',
  ADD COLUMN "issuedBy" TEXT,
  ADD COLUMN "issuedAt" TIMESTAMP(3),
  ADD COLUMN "confirmation" TEXT,
  ADD COLUMN "cancelledBy" TEXT,
  ADD COLUMN "cancelledAt" TIMESTAMP(3);

ALTER TABLE "loyalty_redemptions"
  ADD CONSTRAINT "loyalty_redemptions_origin_check" CHECK ("origin" IN ('portal', 'till'));
ALTER TABLE "loyalty_redemptions"
  ADD CONSTRAINT "loyalty_redemptions_confirmation_check"
  CHECK ("confirmation" IS NULL OR "confirmation" IN ('code', 'admin', 'off'));
-- A reward handed over at the till is fulfilled, names who handed it over, and says how it was confirmed.
ALTER TABLE "loyalty_redemptions"
  ADD CONSTRAINT "loyalty_redemptions_issue_check"
  CHECK (
    ("issuedAt" IS NULL AND "issuedBy" IS NULL AND "confirmation" IS NULL)
    OR ("issuedAt" IS NOT NULL AND "issuedBy" IS NOT NULL AND "confirmation" IS NOT NULL AND "status" = 'fulfilled')
  );
-- A cancellation recorded here belongs to a cancelled claim and names who cancelled it.
ALTER TABLE "loyalty_redemptions"
  ADD CONSTRAINT "loyalty_redemptions_cancel_check"
  CHECK ("cancelledAt" IS NULL OR ("status" = 'cancelled' AND "cancelledBy" IS NOT NULL));

CREATE INDEX "loyalty_redemptions_org_status_idx" ON "loyalty_redemptions"("organizationId", "status");

CREATE TABLE "loyalty_till_codes" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "loyaltyAccountId" TEXT NOT NULL,
  "target" TEXT,
  "codeHash" TEXT,
  "codeExpiresAt" TIMESTAMP(3),
  "codeSentAt" TIMESTAMP(3),
  "codeAttempts" INTEGER NOT NULL DEFAULT 0,
  "codeSendCount" INTEGER NOT NULL DEFAULT 0,
  "codeWindowStartedAt" TIMESTAMP(3),
  "requestedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "loyalty_till_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "loyalty_till_codes_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_till_codes_loyaltyAccountId_fkey"
    FOREIGN KEY ("loyaltyAccountId") REFERENCES "loyalty_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_till_codes_attempts_check" CHECK ("codeAttempts" >= 0 AND "codeSendCount" >= 0),
  -- A live code always says what it confirms and when it dies.
  CONSTRAINT "loyalty_till_codes_live_check"
    CHECK ("codeHash" IS NULL OR ("target" IS NOT NULL AND "codeExpiresAt" IS NOT NULL))
);

CREATE UNIQUE INDEX "loyalty_till_codes_account_uniq" ON "loyalty_till_codes"("organizationId", "loyaltyAccountId");

ALTER TABLE "loyalty_till_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_till_codes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_till_codes"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

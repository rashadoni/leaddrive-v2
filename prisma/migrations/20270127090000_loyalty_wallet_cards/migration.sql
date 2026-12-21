-- Loyalty: the member's card in Apple Wallet and Google Wallet (owner 2026-12-07,
-- «Сразу оба»; mockup «Клиент получает карту сам» — «Давай»: the wallet button
-- by the phone, the balance updates by itself).
--
-- The account says whether a wallet was given its card and what the wallet was
-- last told; one row per iPhone that asked Apple to tell it about changes.
--
-- Additive: five nullable columns and a new table. An artifact built before
-- this migration neither reads nor writes them.

SET lock_timeout = '3s';

ALTER TABLE "loyalty_accounts"
  ADD COLUMN "walletGoogleAt" TIMESTAMP(3),
  ADD COLUMN "walletAppleAt" TIMESTAMP(3),
  ADD COLUMN "walletFingerprint" TEXT,
  ADD COLUMN "walletSyncedAt" TIMESTAMP(3),
  ADD COLUMN "walletChangedAt" TIMESTAMP(3);

CREATE TABLE "loyalty_wallet_devices" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "loyaltyAccountId" TEXT NOT NULL,
  "deviceLibraryId" TEXT NOT NULL,
  "pushToken" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "loyalty_wallet_devices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "loyalty_wallet_devices_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_wallet_devices_loyaltyAccountId_fkey"
    FOREIGN KEY ("loyaltyAccountId") REFERENCES "loyalty_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- What Apple sends: a device id and an APNs token, never anything longer or wider.
  -- (Lengths by length(): a Postgres regular expression repeats at most 255 times.)
  CONSTRAINT "loyalty_wallet_devices_shape_check" CHECK (
    "deviceLibraryId" ~ '^[A-Za-z0-9._-]+$' AND length("deviceLibraryId") <= 128
    AND "pushToken" ~ '^[A-Za-z0-9]+$' AND length("pushToken") <= 256
  )
);

CREATE UNIQUE INDEX "loyalty_wallet_devices_device_account_uniq" ON "loyalty_wallet_devices"("deviceLibraryId", "loyaltyAccountId");
CREATE INDEX "loyalty_wallet_devices_org_idx" ON "loyalty_wallet_devices"("organizationId");
CREATE INDEX "loyalty_wallet_devices_account_idx" ON "loyalty_wallet_devices"("loyaltyAccountId");

ALTER TABLE "loyalty_wallet_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_wallet_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_wallet_devices"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

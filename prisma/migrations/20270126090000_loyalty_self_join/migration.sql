-- Loyalty: the customer makes their own card (owner 2026-12-06, mockup
-- «Клиент получает карту сам» — «Давай»).
--
-- The company's join link (`/k/join/<token>`) asks a name and a WhatsApp
-- number, confirms the number with a code and opens the member's card. One
-- number — one card: the code row is the lock two joins with one number meet.
--
-- Additive: a new table and one nullable column. An artifact built before
-- this migration neither reads nor writes them.

SET lock_timeout = '3s';

ALTER TABLE "loyalty_accounts" ADD COLUMN "selfJoinedAt" TIMESTAMP(3);

-- The number is not stored: `phoneKey` is its HMAC under the server's secret
-- and the organization, the code is stored as an HMAC bound to this row.
CREATE TABLE "loyalty_join_codes" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "phoneKey" TEXT NOT NULL,
  "codeHash" TEXT,
  "codeExpiresAt" TIMESTAMP(3),
  "codeSentAt" TIMESTAMP(3),
  "codeAttempts" INTEGER NOT NULL DEFAULT 0,
  "codeSendCount" INTEGER NOT NULL DEFAULT 0,
  "codeWindowStartedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "loyalty_join_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "loyalty_join_codes_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_join_codes_attempts_check" CHECK ("codeAttempts" >= 0 AND "codeSendCount" >= 0),
  -- A live code always says when it dies.
  CONSTRAINT "loyalty_join_codes_live_check" CHECK ("codeHash" IS NULL OR "codeExpiresAt" IS NOT NULL),
  -- An HMAC-SHA256 in hex, never a number.
  CONSTRAINT "loyalty_join_codes_key_check" CHECK ("phoneKey" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "loyalty_join_codes_phone_uniq" ON "loyalty_join_codes"("organizationId", "phoneKey");
CREATE INDEX "loyalty_join_codes_org_sent_idx" ON "loyalty_join_codes"("organizationId", "codeSentAt");

ALTER TABLE "loyalty_join_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_join_codes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_join_codes"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

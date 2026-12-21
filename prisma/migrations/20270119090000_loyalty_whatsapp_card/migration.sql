-- Loyalty: the member sees their points (owner 2026-12-04, «клиент видит баллы»,
-- mockup approved «Да, делай»). A personal card link and WhatsApp messages
-- about points from the company's own number.
--
-- Additive only. Every existing account keeps link version 1, no notices sent,
-- nothing turned off — and nothing is sent until an admin turns the messages on.
-- The new table's policy reads `app.org_id`, the setting every tenant path sets
-- (src/__tests__/migration-rls-setting-name.test.ts).

SET lock_timeout = '3s';

ALTER TABLE "loyalty_accounts"
  ADD COLUMN "cardLinkVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "cardOpenedAt" TIMESTAMP(3),
  ADD COLUMN "whatsappNoticesOffAt" TIMESTAMP(3),
  ADD COLUMN "whatsappNoticedThrough" TIMESTAMP(3),
  ADD COLUMN "whatsappNoticeSentAt" TIMESTAMP(3);

ALTER TABLE "loyalty_accounts"
  ADD CONSTRAINT "loyalty_accounts_card_link_version_check" CHECK ("cardLinkVersion" >= 1);

CREATE TABLE "loyalty_whatsapp_messages" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "loyaltyAccountId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "points" INTEGER NOT NULL DEFAULT 0,
  "balance" INTEGER NOT NULL,
  "channelConfigId" TEXT,
  "waMessageId" TEXT,
  "status" TEXT NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "statusAt" TIMESTAMP(3),
  CONSTRAINT "loyalty_whatsapp_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "loyalty_whatsapp_messages_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_whatsapp_messages_loyaltyAccountId_fkey"
    FOREIGN KEY ("loyaltyAccountId") REFERENCES "loyalty_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "loyalty_whatsapp_messages_kind_check" CHECK ("kind" IN ('earned', 'spent', 'card')),
  CONSTRAINT "loyalty_whatsapp_messages_status_check" CHECK ("status" IN ('sent', 'delivered', 'read', 'failed', 'not_sent')),
  CONSTRAINT "loyalty_whatsapp_messages_points_check" CHECK ("points" >= 0)
);

CREATE INDEX "loyalty_whatsapp_messages_account_idx"
  ON "loyalty_whatsapp_messages"("organizationId", "loyaltyAccountId", "createdAt");
CREATE INDEX "loyalty_whatsapp_messages_wa_idx"
  ON "loyalty_whatsapp_messages"("organizationId", "waMessageId");

ALTER TABLE "loyalty_whatsapp_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_whatsapp_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_whatsapp_messages"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

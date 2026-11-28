-- Orders written in WhatsApp (owner 2026-11-28: «Да, строй»). A phone order gains where it came
-- from and its inbox conversation; both have defaults or are nullable, so an older release that
-- neither reads nor writes them keeps working. A conversation on the number that takes orders
-- has one session row: what the webhook handed over and what the order agent has answered.
ALTER TABLE "pharmacy_phone_orders" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'phone';
ALTER TABLE "pharmacy_phone_orders" ADD COLUMN "conversationId" TEXT;
ALTER TABLE "pharmacy_phone_orders" ADD CONSTRAINT "pharmacy_phone_orders_source_check"
  CHECK ("source" IN ('phone', 'whatsapp'));

CREATE TABLE "pharmacy_chat_sessions" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "channelConfigId" TEXT NOT NULL,
  "orderSeq" INTEGER NOT NULL DEFAULT 1,
  "orderStartedAt" TIMESTAMP(3),
  "pendingAt" TIMESTAMP(3),
  "handledAt" TIMESTAMP(3),
  "leaseUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pharmacy_chat_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pharmacy_chat_sessions_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "pharmacy_chat_sessions_order_seq_check" CHECK ("orderSeq" >= 1)
);
CREATE UNIQUE INDEX "pharmacy_chat_sessions_organizationId_conversationId_key"
  ON "pharmacy_chat_sessions"("organizationId", "conversationId");
CREATE INDEX "pharmacy_chat_sessions_organizationId_pendingAt_idx"
  ON "pharmacy_chat_sessions"("organizationId", "pendingAt");

ALTER TABLE "pharmacy_chat_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pharmacy_chat_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pharmacy_chat_sessions"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

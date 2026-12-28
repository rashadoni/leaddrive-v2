-- «Напоминания в WhatsApp» (owner 2026-12-28, docs/mockups/whatsapp-reminders — «Давай, строй»): a reminder the CRM sends
-- from the company's own number. What Meta says of it, what the customer answered, and why it went by letter instead.
--
-- Additive: nullable columns the previous build neither reads nor writes. The status gains two words the previous build
-- never writes; the rows it writes pass the new check as they passed the old one.
ALTER TABLE "invoice_reminders"
  ADD COLUMN "waMessageId" TEXT,
  ADD COLUMN "waPhone" TEXT,
  ADD COLUMN "waProblem" TEXT,
  ADD COLUMN "category" TEXT,
  ADD COLUMN "conversationId" TEXT,
  ADD COLUMN "deliveredAt" TIMESTAMP(3),
  ADD COLUMN "readAt" TIMESTAMP(3),
  ADD COLUMN "repliedAt" TIMESTAMP(3);

ALTER TABLE "invoice_reminders" DROP CONSTRAINT "invoice_reminders_status_check";
ALTER TABLE "invoice_reminders" ADD CONSTRAINT "invoice_reminders_status_check"
  CHECK ("status" IN ('sending', 'sent', 'delivered', 'read', 'failed', 'opened'));
-- Only WhatsApp says whether it arrived; a letter is «sent» and nothing more is known of it.
ALTER TABLE "invoice_reminders" ADD CONSTRAINT "invoice_reminders_arrived_check"
  CHECK ("status" NOT IN ('delivered', 'read') OR "channel" = 'whatsapp');

CREATE INDEX "invoice_reminders_organizationId_waMessageId_idx" ON "invoice_reminders"("organizationId", "waMessageId");
CREATE INDEX "invoice_reminders_organizationId_conversationId_createdAt_idx" ON "invoice_reminders"("organizationId", "conversationId", "createdAt");

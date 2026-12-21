-- «Напомнить в WhatsApp» on the loyalty dashboard (owner 2026-12-07): members
-- with points enough for a reward hear it from the company's number, at most
-- once in 14 days. The stamp is claimed by compare-and-swap before the send.

ALTER TABLE "loyalty_accounts" ADD COLUMN "rewardReminderAt" TIMESTAMP(3);

ALTER TABLE "loyalty_whatsapp_messages" DROP CONSTRAINT "loyalty_whatsapp_messages_kind_check";
ALTER TABLE "loyalty_whatsapp_messages"
  ADD CONSTRAINT "loyalty_whatsapp_messages_kind_check" CHECK ("kind" IN ('earned', 'spent', 'card', 'reward_ready'));

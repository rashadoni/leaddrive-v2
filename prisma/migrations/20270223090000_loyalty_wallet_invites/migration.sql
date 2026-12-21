-- «Отправить ссылку» on the loyalty dashboard (owner 2026-12-15, after Google
-- opened Google Wallet to every phone): members whose card is in no phone
-- wallet hear, from the company's number, that it can be — at most once in
-- 30 days. The stamp is claimed by compare-and-swap before the send.

ALTER TABLE "loyalty_accounts" ADD COLUMN "walletInviteAt" TIMESTAMP(3);

ALTER TABLE "loyalty_whatsapp_messages" DROP CONSTRAINT "loyalty_whatsapp_messages_kind_check";
ALTER TABLE "loyalty_whatsapp_messages"
  ADD CONSTRAINT "loyalty_whatsapp_messages_kind_check" CHECK ("kind" IN ('earned', 'spent', 'card', 'reward_ready', 'wallet_invite'));

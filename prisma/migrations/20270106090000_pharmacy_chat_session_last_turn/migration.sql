-- How the WhatsApp order agent's last turn in a conversation ended (status and its reason, no text):
-- the owner's first trial on 2026-11-29 met silence, and the process journal had nothing to explain it.
-- Nullable: an older release neither reads nor writes it.
ALTER TABLE "pharmacy_chat_sessions" ADD COLUMN "lastTurn" JSONB;

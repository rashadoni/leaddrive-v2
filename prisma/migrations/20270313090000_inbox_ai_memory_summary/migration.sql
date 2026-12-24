-- «Что было раньше»: what the inbox AI keeps of a conversation beyond the messages it reads
-- (plan docs/module-plans/ai-agent-sales-gaps.md, step 2, the third PR; src/lib/inbox/ai-memory-summary).
--
-- aiMemory            the summary (≤ 600 characters), the message it goes through, when it was written,
--                     the moment «Yaddaşı sil» was pressed and by whom, and the failed attempts of the
--                     task that writes it. One JSON object — or NULL: nothing kept.
-- aiMemoryCheckedAt   the conversation's lastMessageAt as the memory task last saw it.
--
-- Additive and nullable: the release before this one neither reads nor writes them.

ALTER TABLE "social_conversations"
  ADD COLUMN IF NOT EXISTS "aiMemory" JSONB,
  ADD COLUMN IF NOT EXISTS "aiMemoryCheckedAt" TIMESTAMP(3);

ALTER TABLE "social_conversations"
  DROP CONSTRAINT IF EXISTS "social_conversations_ai_memory_object_check";
ALTER TABLE "social_conversations"
  ADD CONSTRAINT "social_conversations_ai_memory_object_check"
  CHECK ("aiMemory" IS NULL OR jsonb_typeof("aiMemory") = 'object');

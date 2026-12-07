-- «Bütün kanallarda istifadə et» on the one AI agent page (owner 2026-12-07): a fact written once
-- and used by the AI on every channel of the organisation. The row still belongs to the channel it
-- was written on; the flag only widens who reads it. Traits (how a channel writes) stay per channel.
ALTER TABLE "inbox_learned_items" ADD COLUMN "allChannels" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "inbox_learned_items" ADD CONSTRAINT "inbox_learned_items_all_channels_check"
  CHECK (NOT "allChannels" OR "kind" = 'knowledge');
CREATE INDEX "inbox_learned_items_organizationId_allChannels_idx"
  ON "inbox_learned_items"("organizationId", "allChannels");

-- «Maliyyə parametrləri» (owner 2026-12-28, docs/mockups/finance-settings — «Давай, строй»): the groups the company's own
-- Telegram bot sits in. The bot is added to a group, the CRM remembers the group by itself, and the person chooses it by its
-- name — nobody copies a chat's number any more.
--
-- Additive: a table the previous build neither reads nor writes.
CREATE TABLE "telegram_staff_groups" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  -- Who added the bot, as Telegram names them: a group anybody made is not taken for the company's own.
  "addedBy" TEXT,
  "leftAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_staff_groups_pkey" PRIMARY KEY ("id"),
  -- A group's chat has a number below zero: a person's own chat never becomes the company's.
  CONSTRAINT "telegram_staff_groups_chatId_check" CHECK ("chatId" ~ '^-[0-9]{1,20}$'),
  CONSTRAINT "telegram_staff_groups_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "telegram_staff_groups_botId_fkey" FOREIGN KEY ("botId") REFERENCES "telegram_staff_bots"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "telegram_staff_groups_botId_chatId_key" ON "telegram_staff_groups"("botId", "chatId");
CREATE INDEX "telegram_staff_groups_organizationId_idx" ON "telegram_staff_groups"("organizationId");

ALTER TABLE "telegram_staff_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "telegram_staff_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "telegram_staff_groups"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

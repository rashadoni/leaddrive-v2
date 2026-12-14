-- Da Vinci's past conversations, the list on the left of its window (owner 2026-12-14: «Да, сделай»;
-- src/lib/ai/conversations.ts). Until now a conversation lived until the page was reloaded.
--
--  * davinci_conversations — one person's conversation; the title is the beginning of their first question.
--  * davinci_turns — a question with its answer.
--
-- Titles, questions and answers are sealed with the organization's data key.
-- Additive: two new tables the previous build neither reads nor writes.
CREATE TABLE "davinci_conversations" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "davinci_conversations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "davinci_conversations_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "davinci_conversations_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "davinci_conversations_organizationId_userId_lastAt_idx" ON "davinci_conversations"("organizationId", "userId", "lastAt");

CREATE TABLE "davinci_turns" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "askedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "davinci_turns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "davinci_turns_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "davinci_turns_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "davinci_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "davinci_turns_conversationId_createdAt_idx" ON "davinci_turns"("conversationId", "createdAt");
CREATE INDEX "davinci_turns_organizationId_idx" ON "davinci_turns"("organizationId");

ALTER TABLE "davinci_conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "davinci_conversations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "davinci_conversations"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "davinci_turns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "davinci_turns" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "davinci_turns"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

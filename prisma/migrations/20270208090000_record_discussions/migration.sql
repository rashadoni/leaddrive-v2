-- «Müzakirə»: the staff's own conversation about a deal or a contract, in the record's card (owner 2026-12-13,
-- mock «Обсуждение в карточке» — «начинай»; src/lib/discussions, docs/module-plans/team-chat.md).
--
--  * team_threads — one per record. The record is a real foreign key with ON DELETE CASCADE: a deleted deal or
--    contract takes its discussion with it, whichever route deletes it.
--  * team_thread_members — who follows and how far they have read.
--  * team_messages — the text is sealed with the organization's data key.
--  * team_message_files — sealed files under uploads/discussion-files.
--
-- Additive: four new tables the previous build neither reads nor writes.
CREATE TABLE "team_threads" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "dealId" TEXT,
  "contractId" TEXT,
  "lastMessageAt" TIMESTAMP(3),
  "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "team_threads_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "team_threads_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_threads_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "deals"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_threads_contractId_fkey"
    FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "team_threads_dealId_key" ON "team_threads"("dealId");
CREATE UNIQUE INDEX "team_threads_contractId_key" ON "team_threads"("contractId");
CREATE INDEX "team_threads_organizationId_changedAt_idx" ON "team_threads"("organizationId", "changedAt");

CREATE TABLE "team_thread_members" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "following" BOOLEAN NOT NULL DEFAULT true,
  "lastReadAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "team_thread_members_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "team_thread_members_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_thread_members_threadId_fkey"
    FOREIGN KEY ("threadId") REFERENCES "team_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_thread_members_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "team_thread_members_threadId_userId_key" ON "team_thread_members"("threadId", "userId");
CREATE INDEX "team_thread_members_organizationId_userId_idx" ON "team_thread_members"("organizationId", "userId");

CREATE TABLE "team_messages" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "authorId" TEXT,
  "body" TEXT,
  "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "replyToId" TEXT,
  "clientMessageId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "editedAt" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "team_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "team_messages_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_messages_threadId_fkey"
    FOREIGN KEY ("threadId") REFERENCES "team_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_messages_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "team_messages_replyToId_fkey"
    FOREIGN KEY ("replyToId") REFERENCES "team_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "team_messages_threadId_authorId_clientMessageId_key" ON "team_messages"("threadId", "authorId", "clientMessageId");
CREATE INDEX "team_messages_threadId_createdAt_idx" ON "team_messages"("threadId", "createdAt");
CREATE INDEX "team_messages_organizationId_idx" ON "team_messages"("organizationId");

CREATE TABLE "team_message_files" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "messageId" TEXT,
  "fileName" TEXT NOT NULL,
  "originalName" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "mimeType" TEXT NOT NULL,
  "uploadedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "team_message_files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "team_message_files_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_message_files_threadId_fkey"
    FOREIGN KEY ("threadId") REFERENCES "team_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_message_files_messageId_fkey"
    FOREIGN KEY ("messageId") REFERENCES "team_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "team_message_files_uploadedById_fkey"
    FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "team_message_files_organizationId_fileName_key" ON "team_message_files"("organizationId", "fileName");
CREATE INDEX "team_message_files_threadId_idx" ON "team_message_files"("threadId");
CREATE INDEX "team_message_files_messageId_idx" ON "team_message_files"("messageId");

-- A discussion is about exactly one record.
ALTER TABLE "team_threads" ADD CONSTRAINT "team_threads_one_record_check"
  CHECK (num_nonnulls("dealId", "contractId") = 1);
-- A removed message keeps neither its words nor the people it called.
ALTER TABLE "team_messages" ADD CONSTRAINT "team_messages_removed_check"
  CHECK ("deletedAt" IS NULL OR ("body" IS NULL AND cardinality("mentions") = 0));
ALTER TABLE "team_message_files" ADD CONSTRAINT "team_message_files_size_check"
  CHECK ("fileSize" > 0);

ALTER TABLE "team_threads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_threads" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "team_threads"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "team_thread_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_thread_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "team_thread_members"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "team_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "team_messages"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "team_message_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_message_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "team_message_files"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

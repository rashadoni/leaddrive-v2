-- «Materiallar» — files for customers in one place (owner 2026-12-23, plan
-- docs/module-plans/ai-agent-sales-gaps.md, step 4; src/lib/inbox/materials).
--
--   inbox_materials — one row per file or link a company sends to customers: what it is called, when to send it,
--     where its sealed bytes lie (`/uploads/inbox/<org>/…`, the same place an operator's attachment goes). The file
--     itself is never overwritten: a sent message points at it.
--   chatbot_rules.materialIds — what goes with a rule's reply, three at most.
--
-- Additive: a new table, and a column with a default that the previous build does not write.
CREATE TABLE "inbox_materials" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "whenToSend" TEXT NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'any',
  "fileUrl" TEXT,
  "thumbUrl" TEXT,
  "originalName" TEXT,
  "mimeType" TEXT,
  "sizeBytes" INTEGER,
  "videoCodec" TEXT,
  "linkUrl" TEXT,
  "providerRefs" JSONB NOT NULL DEFAULT '{}',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inbox_materials_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inbox_materials_kind_check" CHECK ("kind" IN ('image', 'video', 'document', 'link')),
  CONSTRAINT "inbox_materials_language_check" CHECK ("language" IN ('any', 'az', 'ru', 'en')),
  CONSTRAINT "inbox_materials_words_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 120 AND length(btrim("whenToSend")) BETWEEN 1 AND 300),
  -- A link has an address and no file; anything else has a file of its own organization and no address.
  -- Every IS NOT NULL is written out: a CHECK lets NULL through.
  CONSTRAINT "inbox_materials_content_check"
    CHECK (
      ("kind" = 'link' AND "linkUrl" IS NOT NULL AND "linkUrl" LIKE 'https://%' AND "fileUrl" IS NULL AND "sizeBytes" IS NULL)
      OR ("kind" <> 'link' AND "linkUrl" IS NULL AND "fileUrl" IS NOT NULL AND "mimeType" IS NOT NULL AND "sizeBytes" IS NOT NULL
        AND starts_with("fileUrl", '/uploads/inbox/' || "organizationId" || '/')
        AND "sizeBytes" BETWEEN 1 AND 52428800)
    ),
  CONSTRAINT "inbox_materials_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "inbox_materials_organizationId_createdAt_idx" ON "inbox_materials"("organizationId", "createdAt");

ALTER TABLE "inbox_materials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inbox_materials" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inbox_materials"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "chatbot_rules" ADD COLUMN "materialIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "chatbot_rules" ADD CONSTRAINT "chatbot_rules_materials_check" CHECK (cardinality("materialIds") <= 3);

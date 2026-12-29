-- «Şəxsi iş anketi» (owner 2026-12-29, mock docs/mockups/personnel-self-file — «Давай, строй анкету»).
--
--   mtm_file_requests   what an employee is asked for their personal file, or reports themselves («Nəsə dəyişib?»), until HR let
--                       it in. The answers are sealed with the organization's key and forgotten the moment the request is
--                       closed: what is kept of a person is the file (`mtm_employee_dossiers`) and nothing beside it.
--
-- Additive: one new table.
CREATE TABLE "mtm_file_requests" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  -- hr — HR asked; self — the person reports a change.
  "origin" TEXT NOT NULL,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "dueOn" DATE,
  -- Everything asked, and what is still to be answered or checked: an answer HR let in leaves the second list.
  "asked" TEXT[] NOT NULL,
  "questions" TEXT[] NOT NULL,
  -- Those HR sent back; why is inside `answers`, because it may be in HR's own words.
  "returned" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "answers" TEXT,
  "answered" INTEGER NOT NULL DEFAULT 0,
  "frontKey" TEXT,
  "frontMime" TEXT,
  "frontSize" INTEGER,
  "backKey" TEXT,
  "backMime" TEXT,
  "backSize" INTEGER,
  "openedAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3),
  "returnedAt" TIMESTAMP(3),
  "remindedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "closedBy" TEXT,
  -- accepted, cancelled (by HR), withdrawn (by the person), left (they no longer work here).
  "outcome" TEXT,
  CONSTRAINT "mtm_file_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_file_requests_origin_check" CHECK ("origin" IN ('hr', 'self') AND ("origin" = 'self' OR "createdBy" IS NOT NULL)),
  CONSTRAINT "mtm_file_requests_asked_check" CHECK (cardinality("asked") BETWEEN 1 AND 9
    AND "asked" <@ ARRAY['photos', 'name', 'numbers', 'address', 'emergency', 'family', 'education', 'military', 'account']::TEXT[]),
  CONSTRAINT "mtm_file_requests_questions_check" CHECK ("questions" <@ "asked" AND "returned" <@ "questions" AND (cardinality("questions") > 0 OR "closedAt" IS NOT NULL)),
  CONSTRAINT "mtm_file_requests_answers_check" CHECK ("answers" IS NULL OR (length("answers") > 0 AND "answers" !~ '^\s*[{[]')),
  CONSTRAINT "mtm_file_requests_answered_check" CHECK ("answered" BETWEEN 0 AND 9),
  CONSTRAINT "mtm_file_requests_front_check" CHECK (CASE WHEN "frontKey" IS NULL THEN "frontMime" IS NULL AND "frontSize" IS NULL
    ELSE "frontKey" ~ '^[0-9a-f]{32}\.(pdf|jpg|png|webp)$' AND "frontMime" IS NOT NULL AND "frontSize" IS NOT NULL AND "frontSize" > 0 END),
  CONSTRAINT "mtm_file_requests_back_check" CHECK (CASE WHEN "backKey" IS NULL THEN "backMime" IS NULL AND "backSize" IS NULL
    ELSE "backKey" ~ '^[0-9a-f]{32}\.(pdf|jpg|png|webp)$' AND "backMime" IS NOT NULL AND "backSize" IS NOT NULL AND "backSize" > 0 END),
  CONSTRAINT "mtm_file_requests_outcome_check" CHECK (("closedAt" IS NULL) = ("outcome" IS NULL) AND ("outcome" IS NULL OR "outcome" IN ('accepted', 'cancelled', 'withdrawn', 'left'))),
  -- A closed request remembers that it was, never what was in it.
  CONSTRAINT "mtm_file_requests_forgotten_check" CHECK ("closedAt" IS NULL OR ("answers" IS NULL AND "frontKey" IS NULL AND "backKey" IS NULL)),
  CONSTRAINT "mtm_file_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_file_requests_organizationId_agentId_fkey" FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- One open request for a person: asked twice, or asked while they report a change, is one conversation.
CREATE UNIQUE INDEX "mtm_file_requests_open_key" ON "mtm_file_requests"("organizationId", "agentId") WHERE "closedAt" IS NULL;
CREATE INDEX "mtm_file_requests_organizationId_closedAt_idx" ON "mtm_file_requests"("organizationId", "closedAt");
CREATE INDEX "mtm_file_requests_organizationId_agentId_createdAt_idx" ON "mtm_file_requests"("organizationId", "agentId", "createdAt");

ALTER TABLE "mtm_file_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_file_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_file_requests"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

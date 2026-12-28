-- Personnel → «Vakansiyalar» (docs/module-plans/hr.md 4.2; owner 2026-12-28, mock docs/mockups/personnel-hiring — «Давай, строй подбор»).
--
--   mtm_vacancies         a position somebody is wanted for: what the advertisement says, who talks to the candidates, when it
--                         was closed and when its candidates were erased (six months later, src/lib/mtm/hiring-store.ts).
--   mtm_candidates        somebody who applied or was written in by HR. Not a contact and not a lead: neither campaigns nor
--                         sales see them. The name, the number and the notes are sealed with the organization's key (`details`);
--                         the same number in one vacancy is found by its keyed digest. The resume is a sealed file.
--   mtm_candidate_events  what happened to them and who did it; never a name or a word about the person.
--
-- Additive: three new tables.
CREATE TABLE "mtm_vacancies" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  -- The place in the staffing table, while it is there: the unit and the salary of a hired person start from it.
  "positionId" TEXT,
  "headcount" INTEGER NOT NULL,
  -- What the advertisement says of money; all three empty — «by agreement».
  "payFromCents" INTEGER,
  "payToCents" INTEGER,
  "payCurrency" TEXT,
  -- `ready:<key>` or the company's own words.
  "wants" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "about" TEXT,
  "place" TEXT,
  "leadUserId" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  "closedBy" TEXT,
  "erasedAt" TIMESTAMP(3),
  "erasedCount" INTEGER,
  CONSTRAINT "mtm_vacancies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_vacancies_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 100),
  CONSTRAINT "mtm_vacancies_headcount_check" CHECK ("headcount" BETWEEN 1 AND 999),
  CONSTRAINT "mtm_vacancies_pay_check" CHECK (
    CASE WHEN "payFromCents" IS NULL AND "payToCents" IS NULL THEN "payCurrency" IS NULL
      ELSE "payCurrency" IS NOT NULL AND "payCurrency" ~ '^[A-Z]{3}$'
        AND ("payFromCents" IS NULL OR "payFromCents" BETWEEN 1 AND 100000000) AND ("payToCents" IS NULL OR "payToCents" BETWEEN 1 AND 100000000)
        AND ("payFromCents" IS NULL OR "payToCents" IS NULL OR "payFromCents" <= "payToCents")
    END),
  CONSTRAINT "mtm_vacancies_wants_check" CHECK (cardinality("wants") <= 12),
  CONSTRAINT "mtm_vacancies_about_check" CHECK ("about" IS NULL OR length(btrim("about")) BETWEEN 1 AND 2000),
  CONSTRAINT "mtm_vacancies_place_check" CHECK ("place" IS NULL OR length(btrim("place")) BETWEEN 1 AND 150),
  CONSTRAINT "mtm_vacancies_closed_check" CHECK ("closedAt" IS NOT NULL OR ("closedBy" IS NULL AND "erasedAt" IS NULL)),
  CONSTRAINT "mtm_vacancies_erased_check" CHECK (("erasedAt" IS NULL) = ("erasedCount" IS NULL)),
  CONSTRAINT "mtm_vacancies_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_vacancies_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "mtm_positions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_vacancies_organizationId_id_key" ON "mtm_vacancies"("organizationId", "id");
CREATE INDEX "mtm_vacancies_organizationId_closedAt_idx" ON "mtm_vacancies"("organizationId", "closedAt");

CREATE TABLE "mtm_candidates" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "vacancyId" TEXT NOT NULL,
  "stage" TEXT NOT NULL DEFAULT 'new',
  -- Where they came from: the mark of the link they opened, or what HR chose.
  "source" TEXT NOT NULL,
  -- The employee who recommended them.
  "referredBy" TEXT,
  "stars" INTEGER,
  -- The name, the number, the e-mail, the note and the name of the file.
  "details" TEXT NOT NULL,
  "phoneIndex" TEXT NOT NULL,
  "fileKey" TEXT,
  "fileMime" TEXT,
  "fileSize" INTEGER,
  -- They applied themselves and allowed the company to keep what they wrote.
  "consentAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "meetAt" TIMESTAMP(3),
  "meetToldAt" TIMESTAMP(3),
  -- When to come back to them: a call nobody answered, an offer they think over.
  "nextAt" TIMESTAMP(3),
  "nextToldAt" TIMESTAMP(3),
  -- They said yes; whoever runs Personnel takes them on.
  "agreedAt" TIMESTAMP(3),
  "rejectedAt" TIMESTAMP(3),
  "rejectReason" TEXT,
  "hiredAt" TIMESTAMP(3),
  "hiredAgentId" TEXT,
  CONSTRAINT "mtm_candidates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_candidates_stage_check" CHECK ("stage" IN ('new', 'call', 'meet', 'offer', 'hired')),
  CONSTRAINT "mtm_candidates_source_check" CHECK ("source" IN ('insta', 'site', 'wa', 'qr', 'team', 'hand')),
  CONSTRAINT "mtm_candidates_stars_check" CHECK ("stars" IS NULL OR "stars" BETWEEN 1 AND 5),
  CONSTRAINT "mtm_candidates_details_check" CHECK (length("details") > 0 AND "details" !~ '^\s*[{[]'),
  CONSTRAINT "mtm_candidates_phoneIndex_check" CHECK ("phoneIndex" !~ '^\+?\d+$' AND length("phoneIndex") >= 16),
  CONSTRAINT "mtm_candidates_file_check" CHECK (
    CASE WHEN "fileKey" IS NULL THEN "fileMime" IS NULL AND "fileSize" IS NULL
      ELSE "fileKey" ~ '^[0-9a-f]{32}\.(pdf|jpg|png|webp|docx|doc)$' AND "fileMime" IS NOT NULL AND "fileSize" IS NOT NULL AND "fileSize" > 0
    END),
  CONSTRAINT "mtm_candidates_origin_check" CHECK ("createdBy" IS NOT NULL OR "consentAt" IS NOT NULL),
  CONSTRAINT "mtm_candidates_meet_check" CHECK ("stage" <> 'meet' OR "meetAt" IS NOT NULL),
  CONSTRAINT "mtm_candidates_agreed_check" CHECK ("agreedAt" IS NULL OR "stage" IN ('offer', 'hired')),
  CONSTRAINT "mtm_candidates_rejected_check" CHECK (("rejectedAt" IS NULL) = ("rejectReason" IS NULL) AND ("rejectReason" IS NULL OR "rejectReason" IN ('experience', 'pay', 'own', 'other'))),
  CONSTRAINT "mtm_candidates_hired_check" CHECK (("stage" = 'hired') = ("hiredAt" IS NOT NULL) AND ("hiredAgentId" IS NULL OR "hiredAt" IS NOT NULL) AND NOT ("hiredAt" IS NOT NULL AND "rejectedAt" IS NOT NULL)),
  CONSTRAINT "mtm_candidates_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_candidates_organizationId_vacancyId_fkey" FOREIGN KEY ("organizationId", "vacancyId") REFERENCES "mtm_vacancies"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_candidates_referredBy_fkey" FOREIGN KEY ("referredBy") REFERENCES "mtm_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "mtm_candidates_hiredAgentId_fkey" FOREIGN KEY ("hiredAgentId") REFERENCES "mtm_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "mtm_candidates_organizationId_id_key" ON "mtm_candidates"("organizationId", "id");
-- One person applies for one vacancy once; a second letter from the same number renews the first.
CREATE UNIQUE INDEX "mtm_candidates_organizationId_vacancyId_phoneIndex_key" ON "mtm_candidates"("organizationId", "vacancyId", "phoneIndex");
CREATE INDEX "mtm_candidates_organizationId_vacancyId_stage_idx" ON "mtm_candidates"("organizationId", "vacancyId", "stage");
CREATE INDEX "mtm_candidates_meetAt_idx" ON "mtm_candidates"("meetAt") WHERE "stage" = 'meet' AND "rejectedAt" IS NULL AND "meetToldAt" IS NULL;
CREATE INDEX "mtm_candidates_nextAt_idx" ON "mtm_candidates"("nextAt") WHERE "nextAt" IS NOT NULL AND "nextToldAt" IS NULL;

CREATE TABLE "mtm_candidate_events" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "candidateId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  -- The day of a meeting, the reason of a refusal, the stage a card was moved to.
  "about" TEXT,
  "byUserId" TEXT,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mtm_candidate_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_candidate_events_kind_check" CHECK ("kind" IN ('applied', 'again', 'added', 'missed', 'meeting', 'offer', 'thinking', 'agreed', 'moved', 'rejected', 'restored', 'hired', 'file')),
  CONSTRAINT "mtm_candidate_events_about_check" CHECK ("about" IS NULL OR length("about") <= 60),
  CONSTRAINT "mtm_candidate_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_candidate_events_organizationId_candidateId_fkey" FOREIGN KEY ("organizationId", "candidateId") REFERENCES "mtm_candidates"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mtm_candidate_events_organizationId_candidateId_at_idx" ON "mtm_candidate_events"("organizationId", "candidateId", "at");

ALTER TABLE "mtm_vacancies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_vacancies" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_vacancies"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "mtm_candidates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_candidates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_candidates"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "mtm_candidate_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_candidate_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_candidate_events"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

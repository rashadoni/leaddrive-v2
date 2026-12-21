-- Personnel → «Elanlar və ad günləri», step 6 (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA»; «потом делай
-- шаг 6» 2026-12-21; src/lib/mtm/announcements.ts, announcements-store.ts).
--
--   mtm_announcements — HR's announcement for the whole company or one department: a title, a text, pinned or not,
--     the last day it is shown. It goes with its department.
--   mtm_employee_dossiers — the day and the month of the birth date (`MM-DD`) beside the sealed file, so «Ad günləri»
--     need not open every file; `birthdayRead` says the column was taken from the file (a row kept before this is
--     read once, then set); `birthdayHidden` — the person asked not to show it to colleagues.
--
-- Additive: a new table and new columns with defaults the previous build neither reads nor writes.
ALTER TABLE "mtm_employee_dossiers"
  ADD COLUMN "birthday" TEXT,
  ADD COLUMN "birthdayRead" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "birthdayHidden" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "mtm_employee_dossiers"
  ADD CONSTRAINT "mtm_employee_dossiers_birthday_check"
    CHECK ("birthday" IS NULL OR "birthday" ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  ADD CONSTRAINT "mtm_employee_dossiers_birthday_read_check" CHECK ("birthday" IS NULL OR "birthdayRead");

CREATE TABLE "mtm_announcements" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL DEFAULT '',
  "pinned" BOOLEAN NOT NULL DEFAULT false,
  "departmentId" TEXT,
  "showUntil" DATE,
  "notifiedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mtm_announcements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mtm_announcements_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 120),
  CONSTRAINT "mtm_announcements_body_check" CHECK (length("body") <= 2000),
  CONSTRAINT "mtm_announcements_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "mtm_announcements_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "mtm_departments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mtm_announcements_organizationId_createdAt_idx" ON "mtm_announcements"("organizationId", "createdAt");
CREATE INDEX "mtm_announcements_departmentId_idx" ON "mtm_announcements"("departmentId");

ALTER TABLE "mtm_announcements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mtm_announcements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "mtm_announcements"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

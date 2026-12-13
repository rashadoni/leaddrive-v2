-- A phone whose calls on somebody else's number belong to another organization.
-- The demo organization has no number of its own: a call from one of its phones
-- to the shared number is its call, every other caller stays with the number's
-- holder. A superadmin keeps the list; the PBX callbacks read it by the number
-- dialled and the caller (under the RLS bypass, by those two alone).
CREATE TABLE "voice_line_callers" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "channelConfigId" TEXT NOT NULL,
  "lineE164" TEXT NOT NULL,
  "callerE164" TEXT NOT NULL,
  "label" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "voice_line_callers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "voice_line_callers_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "voice_line_callers_lineE164_fkey"
    FOREIGN KEY ("lineE164") REFERENCES "voice_line_numbers"("e164") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "voice_line_callers_callerE164_check" CHECK ("callerE164" ~ '^\+[1-9][0-9]{7,14}$')
);
CREATE UNIQUE INDEX "voice_line_callers_lineE164_callerE164_key" ON "voice_line_callers"("lineE164", "callerE164");
CREATE INDEX "voice_line_callers_organizationId_idx" ON "voice_line_callers"("organizationId");

ALTER TABLE "voice_line_callers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "voice_line_callers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "voice_line_callers"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

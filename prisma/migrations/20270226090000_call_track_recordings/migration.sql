-- Calls people take, in «Söhbət analitikası» (owner 2026-12-20: «Звонки людей»). A call an operator takes in the
-- browser is recorded as two tracks by the softphone relay and arrives a minute at a time
-- (src/lib/calls/track-recordings.ts). One tenant table: how much of a call has arrived, what became of it, who
-- spoke when and what was measured from the tracks. The audio itself is sealed files, never a column.
-- Nothing existing is changed.

CREATE TABLE "call_track_recordings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "callLogId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'receiving',
    "parts" INTEGER NOT NULL DEFAULT 0,
    "seconds" INTEGER NOT NULL DEFAULT 0,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "lastPartAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "turns" JSONB,
    "timed" JSONB,
    "transcribedAt" TIMESTAMP(3),
    "tracksDeletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "call_track_recordings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "call_track_recordings_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "call_track_recordings_callLogId_fkey"
    FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "call_track_recordings_callLogId_key" ON "call_track_recordings"("callLogId");
CREATE INDEX "call_track_recordings_state_lastPartAt_idx" ON "call_track_recordings"("state", "lastPartAt");
CREATE INDEX "call_track_recordings_organizationId_state_idx" ON "call_track_recordings"("organizationId", "state");

-- A state nobody wrote, a count that cannot be, or «transcribed» with nothing to show for it would be read by
-- the page as a fact.
ALTER TABLE "call_track_recordings" ADD CONSTRAINT "call_track_recordings_state_check"
  CHECK ("state" IN ('receiving', 'received', 'transcribed', 'no_speech', 'failed'));
ALTER TABLE "call_track_recordings" ADD CONSTRAINT "call_track_recordings_counts_check"
  CHECK ("parts" >= 0 AND "seconds" >= 0 AND "attempts" >= 0);
ALTER TABLE "call_track_recordings" ADD CONSTRAINT "call_track_recordings_transcribed_check"
  CHECK ("state" <> 'transcribed' OR ("transcribedAt" IS NOT NULL AND "turns" IS NOT NULL AND "timed" IS NOT NULL));

ALTER TABLE "call_track_recordings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "call_track_recordings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "call_track_recordings"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

-- Conversation analysis of a call (src/lib/call-quality), owner 2026-12-20: «Начать шаг 1» on
-- docs/module-plans/conversation-analytics.md. Two tenant tables: what the analysis made of one call, and the
-- things in it a supervisor should look at. Nothing existing is changed.

CREATE TABLE "call_quality" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "callLogId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "moodStart" INTEGER,
    "moodEnd" INTEGER,
    "moodWorst" INTEGER,
    "outcome" TEXT,
    "result" JSONB,
    "model" TEXT,
    "analysedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "call_quality_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "call_quality_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "call_quality_callLogId_fkey"
    FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "call_quality_callLogId_key" ON "call_quality"("callLogId");
CREATE INDEX "call_quality_organizationId_status_analysedAt_idx" ON "call_quality"("organizationId", "status", "analysedAt");

CREATE TABLE "call_quality_signals" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "callLogId" TEXT NOT NULL,
    "qualityId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "speaker" TEXT,
    "quote" TEXT,
    "turnIndex" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'open',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_quality_signals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "call_quality_signals_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "call_quality_signals_callLogId_fkey"
    FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "call_quality_signals_qualityId_fkey"
    FOREIGN KEY ("qualityId") REFERENCES "call_quality"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "call_quality_signals_callLogId_kind_key" ON "call_quality_signals"("callLogId", "kind");
CREATE INDEX "call_quality_signals_organizationId_status_severity_idx" ON "call_quality_signals"("organizationId", "status", "severity");
CREATE INDEX "call_quality_signals_organizationId_kind_status_idx" ON "call_quality_signals"("organizationId", "kind", "status");
CREATE INDEX "call_quality_signals_qualityId_idx" ON "call_quality_signals"("qualityId");

-- What the columns may hold. A mood outside the scale, a verdict nobody gave or a review with no reviewer
-- would be read by the page as a fact.
ALTER TABLE "call_quality" ADD CONSTRAINT "call_quality_status_check"
  CHECK ("status" IN ('analysed', 'not_enough', 'failed'));
ALTER TABLE "call_quality" ADD CONSTRAINT "call_quality_mood_check"
  CHECK (("moodStart" IS NULL OR "moodStart" BETWEEN -2 AND 2)
     AND ("moodEnd" IS NULL OR "moodEnd" BETWEEN -2 AND 2)
     AND ("moodWorst" IS NULL OR "moodWorst" BETWEEN -2 AND 2));
ALTER TABLE "call_quality" ADD CONSTRAINT "call_quality_analysed_check"
  CHECK ("status" <> 'analysed' OR ("analysedAt" IS NOT NULL AND "result" IS NOT NULL));
ALTER TABLE "call_quality_signals" ADD CONSTRAINT "call_quality_signals_values_check"
  CHECK ("area" IN ('customer', 'operator', 'good')
     AND "severity" IN ('critical', 'warning', 'info', 'good')
     AND ("speaker" IS NULL OR "speaker" IN ('customer', 'operator'))
     AND "status" IN ('open', 'confirmed', 'dismissed'));
ALTER TABLE "call_quality_signals" ADD CONSTRAINT "call_quality_signals_review_check"
  CHECK (("status" = 'open' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL)
      OR ("status" <> 'open' AND "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL));

ALTER TABLE "call_quality" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "call_quality" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "call_quality"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "call_quality_signals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "call_quality_signals" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "call_quality_signals"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

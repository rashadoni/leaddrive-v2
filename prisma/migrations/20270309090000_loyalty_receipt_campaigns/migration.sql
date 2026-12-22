-- Receipt campaigns in the loyalty module: QR in the store → number and code → photo of the receipt
-- → an accepted receipt opens a box with an instant prize → the prize is handed over by its code.
--
-- The tables name their organization by id with the cascade here and no relation in schema.prisma:
-- the schema's generator is at its size limit (CLAUDE.md, «У `Organization` нельзя добавлять колонки»).
SET lock_timeout = '3s';

CREATE TABLE "loyalty_campaigns" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "startsOn" TEXT NOT NULL,
  "endsOn" TEXT NOT NULL,
  "collectUntil" TEXT NOT NULL,
  "minItems" INTEGER NOT NULL DEFAULT 1,
  "dailyReceipts" INTEGER NOT NULL DEFAULT 3,
  "products" JSONB NOT NULL DEFAULT '[]',
  "prizes" JSONB NOT NULL DEFAULT '[]',
  "stores" JSONB NOT NULL DEFAULT '[]',
  "collectNote" TEXT,
  "pending" JSONB,
  "scans" INTEGER NOT NULL DEFAULT 0,
  "createdBy" TEXT,
  "startedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "loyalty_campaigns_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "loyalty_campaigns_org_created_idx" ON "loyalty_campaigns"("organizationId", "createdAt");

CREATE TABLE "loyalty_campaign_players" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "phoneKey" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "deviceKey" TEXT,
  "storeId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "codeHash" TEXT,
  "codeExpiresAt" TIMESTAMP(3),
  "codeSentAt" TIMESTAMP(3),
  "codeAttempts" INTEGER NOT NULL DEFAULT 0,
  "codeSendCount" INTEGER NOT NULL DEFAULT 0,
  "codeWindowStartedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "loyalty_campaign_players_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "loyalty_campaign_players_phone_uniq" ON "loyalty_campaign_players"("campaignId", "phoneKey");
CREATE INDEX "loyalty_campaign_players_codes_idx" ON "loyalty_campaign_players"("organizationId", "codeWindowStartedAt");

CREATE TABLE "loyalty_campaign_entries" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "playerId" TEXT NOT NULL,
  "storeId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'review',
  "reason" TEXT,
  "photo" TEXT,
  "photoHash" TEXT NOT NULL,
  "fingerprint" TEXT,
  "read" JSONB,
  "checks" JSONB,
  "readAt" TIMESTAMP(3),
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "result" TEXT,
  "prizeId" TEXT,
  "prizeCode" TEXT,
  "drawnOn" TEXT,
  "handedAt" TIMESTAMP(3),
  "handedBy" TEXT,
  "sentOn" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loyalty_campaign_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "loyalty_campaign_entries_queue_idx" ON "loyalty_campaign_entries"("campaignId", "status", "createdAt");
CREATE INDEX "loyalty_campaign_entries_player_idx" ON "loyalty_campaign_entries"("campaignId", "playerId", "createdAt");

-- What the rows may say, whoever writes them
ALTER TABLE "loyalty_campaigns" ADD CONSTRAINT "loyalty_campaigns_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_campaign_players" ADD CONSTRAINT "loyalty_campaign_players_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_campaign_players" ADD CONSTRAINT "loyalty_campaign_players_campaignId_fkey"
  FOREIGN KEY ("campaignId") REFERENCES "loyalty_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_campaign_entries" ADD CONSTRAINT "loyalty_campaign_entries_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_campaign_entries" ADD CONSTRAINT "loyalty_campaign_entries_campaignId_fkey"
  FOREIGN KEY ("campaignId") REFERENCES "loyalty_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_campaign_entries" ADD CONSTRAINT "loyalty_campaign_entries_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "loyalty_campaign_players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "loyalty_campaigns"
  ADD CONSTRAINT "loyalty_campaigns_status_check" CHECK ("status" IN ('draft', 'active', 'paused', 'finished')),
  ADD CONSTRAINT "loyalty_campaigns_started_check" CHECK ("status" = 'draft' OR "startedAt" IS NOT NULL),
  ADD CONSTRAINT "loyalty_campaigns_days_check" CHECK (
    "startsOn" ~ '^\d{4}-\d{2}-\d{2}$' AND "endsOn" ~ '^\d{4}-\d{2}-\d{2}$' AND "collectUntil" ~ '^\d{4}-\d{2}-\d{2}$'
    AND "startsOn" <= "endsOn" AND "endsOn" <= "collectUntil"),
  ADD CONSTRAINT "loyalty_campaigns_numbers_check" CHECK ("minItems" BETWEEN 1 AND 100 AND "dailyReceipts" BETWEEN 1 AND 50 AND "scans" >= 0),
  ADD CONSTRAINT "loyalty_campaigns_lists_check" CHECK (
    jsonb_typeof("products") = 'array' AND jsonb_typeof("prizes") = 'array' AND jsonb_typeof("stores") = 'array');

ALTER TABLE "loyalty_campaign_players"
  ADD CONSTRAINT "loyalty_campaign_players_key_check" CHECK ("phoneKey" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "loyalty_campaign_players_code_check" CHECK (
    "codeAttempts" >= 0 AND "codeSendCount" >= 0 AND ("codeHash" IS NULL OR "codeExpiresAt" IS NOT NULL));

ALTER TABLE "loyalty_campaign_entries"
  ADD CONSTRAINT "loyalty_campaign_entries_status_check" CHECK ("status" IN ('review', 'approved', 'rejected')),
  ADD CONSTRAINT "loyalty_campaign_entries_reason_check" CHECK ("status" <> 'rejected' OR "reason" IS NOT NULL),
  -- Only an accepted receipt opens a box; a win names its prize, its code and its day, a loss names none.
  ADD CONSTRAINT "loyalty_campaign_entries_result_check" CHECK (
    ("result" IS NULL AND "prizeId" IS NULL AND "prizeCode" IS NULL AND "drawnOn" IS NULL)
    OR ("status" = 'approved' AND "result" = 'lost' AND "prizeId" IS NULL AND "prizeCode" IS NULL AND "drawnOn" IS NOT NULL)
    OR ("status" = 'approved' AND "result" = 'won' AND "prizeId" IS NOT NULL AND "prizeCode" IS NOT NULL AND "drawnOn" IS NOT NULL)),
  ADD CONSTRAINT "loyalty_campaign_entries_handed_check" CHECK (
    "handedAt" IS NULL OR ("result" IS NOT NULL AND "result" = 'won' AND "handedBy" IS NOT NULL));

-- One receipt is accepted once in a campaign, and one code is one prize.
CREATE UNIQUE INDEX "loyalty_campaign_entries_receipt_uniq" ON "loyalty_campaign_entries"("campaignId", "fingerprint")
  WHERE "fingerprint" IS NOT NULL AND "status" = 'approved';
CREATE UNIQUE INDEX "loyalty_campaign_entries_photo_uniq" ON "loyalty_campaign_entries"("campaignId", "photoHash")
  WHERE "status" = 'approved';
CREATE UNIQUE INDEX "loyalty_campaign_entries_code_uniq" ON "loyalty_campaign_entries"("organizationId", "prizeCode")
  WHERE "prizeCode" IS NOT NULL;

-- The rules of a started campaign change only by applying the change a second person approved:
-- the update that alters them is the one that takes `pending` off.
CREATE FUNCTION "loyalty_campaign_rules_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."startedAt" IS NOT NULL AND NEW."startedAt" IS DISTINCT FROM OLD."startedAt" THEN
    RAISE EXCEPTION 'LOYALTY_CAMPAIGN_RULES_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."startedAt" IS NOT NULL
    AND (NEW."startsOn", NEW."endsOn", NEW."collectUntil", NEW."minItems", NEW."dailyReceipts", NEW."products", NEW."prizes")
      IS DISTINCT FROM
        (OLD."startsOn", OLD."endsOn", OLD."collectUntil", OLD."minItems", OLD."dailyReceipts", OLD."products", OLD."prizes")
    AND NOT (OLD."pending" IS NOT NULL AND NEW."pending" IS NULL) THEN
    RAISE EXCEPTION 'LOYALTY_CAMPAIGN_RULES_LOCKED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "loyalty_campaign_rules_locked_trigger" BEFORE UPDATE ON "loyalty_campaigns"
  FOR EACH ROW EXECUTE FUNCTION "loyalty_campaign_rules_locked"();

-- What the box held never changes, and a prize handed over stays handed over.
CREATE FUNCTION "loyalty_campaign_result_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."result" IS NOT NULL
    AND (NEW."status", NEW."result", NEW."prizeId", NEW."prizeCode", NEW."drawnOn")
      IS DISTINCT FROM (OLD."status", OLD."result", OLD."prizeId", OLD."prizeCode", OLD."drawnOn") THEN
    RAISE EXCEPTION 'LOYALTY_CAMPAIGN_RESULT_KEPT' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."handedAt" IS NOT NULL
    AND (NEW."handedAt", NEW."handedBy") IS DISTINCT FROM (OLD."handedAt", OLD."handedBy") THEN
    RAISE EXCEPTION 'LOYALTY_CAMPAIGN_RESULT_KEPT' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "loyalty_campaign_result_kept_trigger" BEFORE UPDATE ON "loyalty_campaign_entries"
  FOR EACH ROW EXECUTE FUNCTION "loyalty_campaign_result_kept"();

ALTER TABLE "loyalty_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_campaigns" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_campaigns"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "loyalty_campaign_players" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_campaign_players" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_campaign_players"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "loyalty_campaign_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_campaign_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_campaign_entries"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

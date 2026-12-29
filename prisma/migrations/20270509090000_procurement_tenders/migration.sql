-- «Təchizat», stage 4 (docs/module-plans/procurement-merge.md): a sealed tender. New, empty tables; one wider CHECK.
SET lock_timeout = '3s';

ALTER TABLE "supplier_inquiries" DROP CONSTRAINT "supplier_inquiries_kind_check";
ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_kinds_check" CHECK ("kind" IN ('open', 'sealed'));

CREATE TABLE "procurement_tenders" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "inquiryId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'collecting',
    "lots" JSONB NOT NULL,
    "criteria" JSONB NOT NULL,
    "currency" TEXT NOT NULL,
    "pauseDays" INTEGER NOT NULL DEFAULT 3,
    "openedAt" TIMESTAMP(3),
    "openedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "pauseUntil" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "procurement_tenders_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_tenders" ADD CONSTRAINT "procurement_tenders_shape_check" CHECK (
  "stage" IN ('collecting', 'waiting', 'empty', 'opened', 'decided', 'done', 'cancelled') AND "pauseDays" BETWEEN 0 AND 30
  AND (("stage" IN ('opened', 'decided', 'done')) <= ("openedAt" IS NOT NULL))
  AND (("stage" IN ('decided', 'done')) = ("decidedAt" IS NOT NULL AND "pauseUntil" IS NOT NULL))
  AND (("stage" = 'cancelled') = ("cancelledAt" IS NOT NULL AND "cancelReason" IS NOT NULL)));

-- What a supplier answered. Until the opening there is only the sealed text; `offer` appears with the opening.
CREATE TABLE "procurement_tender_bids" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "sealed" TEXT NOT NULL,
    "seal" TEXT NOT NULL,
    "sealedAt" TIMESTAMP(3) NOT NULL,
    "times" INTEGER NOT NULL DEFAULT 1,
    "openedAt" TIMESTAMP(3),
    "offer" JSONB,
    "rate" DECIMAL(18,6),
    "outAt" TIMESTAMP(3),
    "outById" TEXT,
    "outReason" TEXT,
    CONSTRAINT "procurement_tender_bids_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_tender_bids" ADD CONSTRAINT "procurement_tender_bids_open_check" CHECK (("openedAt" IS NULL) = ("offer" IS NULL) AND ("outAt" IS NULL) = ("outReason" IS NULL) AND ("outAt" IS NULL OR "openedAt" IS NOT NULL));

-- A question of a supplier with the one answer everybody reads, or a word of the company to all of them.
CREATE TABLE "procurement_tender_questions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "inviteId" TEXT,
    "question" TEXT,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "answer" TEXT,
    "answeredAt" TIMESTAMP(3),
    "answeredById" TEXT,
    CONSTRAINT "procurement_tender_questions_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_tender_questions" ADD CONSTRAINT "procurement_tender_questions_shape_check" CHECK (("question" IS NOT NULL OR "answer" IS NOT NULL) AND (("answer" IS NULL) = ("answeredAt" IS NULL)) AND (("question" IS NULL) = ("inviteId" IS NULL)));

CREATE TABLE "procurement_tender_scores" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "bidId" TEXT NOT NULL,
    "criterionId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "procurement_tender_scores_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_tender_scores" ADD CONSTRAINT "procurement_tender_scores_stars_check" CHECK ("stars" BETWEEN 1 AND 5);

CREATE TABLE "procurement_tender_awards" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "bidId" TEXT,
    "reason" TEXT,
    "orderId" TEXT,
    CONSTRAINT "procurement_tender_awards_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_tender_awards" ADD CONSTRAINT "procurement_tender_awards_nobody_check" CHECK ("bidId" IS NOT NULL OR ("reason" IS NOT NULL AND "orderId" IS NULL));

CREATE TABLE "procurement_tender_events" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tenderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_tender_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "procurement_tenders_inquiryId_key" ON "procurement_tenders"("inquiryId");
CREATE UNIQUE INDEX "procurement_tenders_organizationId_seq_key" ON "procurement_tenders"("organizationId", "seq");
CREATE INDEX "procurement_tenders_organizationId_requestId_idx" ON "procurement_tenders"("organizationId", "requestId");
CREATE UNIQUE INDEX "procurement_tender_bids_inviteId_key" ON "procurement_tender_bids"("inviteId");
CREATE INDEX "procurement_tender_bids_organizationId_tenderId_idx" ON "procurement_tender_bids"("organizationId", "tenderId");
CREATE INDEX "procurement_tender_questions_organizationId_tenderId_idx" ON "procurement_tender_questions"("organizationId", "tenderId");
CREATE UNIQUE INDEX "procurement_tender_scores_bidId_criterionId_personId_key" ON "procurement_tender_scores"("bidId", "criterionId", "personId");
CREATE INDEX "procurement_tender_scores_organizationId_tenderId_idx" ON "procurement_tender_scores"("organizationId", "tenderId");
CREATE UNIQUE INDEX "procurement_tender_awards_tenderId_lotId_key" ON "procurement_tender_awards"("tenderId", "lotId");
CREATE INDEX "procurement_tender_awards_organizationId_tenderId_idx" ON "procurement_tender_awards"("organizationId", "tenderId");
CREATE INDEX "procurement_tender_events_organizationId_tenderId_idx" ON "procurement_tender_events"("organizationId", "tenderId");

ALTER TABLE "procurement_tenders" ADD CONSTRAINT "procurement_tenders_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_bids" ADD CONSTRAINT "procurement_tender_bids_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_questions" ADD CONSTRAINT "procurement_tender_questions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_scores" ADD CONSTRAINT "procurement_tender_scores_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_awards" ADD CONSTRAINT "procurement_tender_awards_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_events" ADD CONSTRAINT "procurement_tender_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tenders" ADD CONSTRAINT "procurement_tenders_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "supplier_inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tenders" ADD CONSTRAINT "procurement_tenders_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "purchase_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_bids" ADD CONSTRAINT "procurement_tender_bids_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "procurement_tenders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_questions" ADD CONSTRAINT "procurement_tender_questions_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "procurement_tenders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_scores" ADD CONSTRAINT "procurement_tender_scores_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "procurement_tenders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_awards" ADD CONSTRAINT "procurement_tender_awards_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "procurement_tenders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_events" ADD CONSTRAINT "procurement_tender_events_tenderId_fkey" FOREIGN KEY ("tenderId") REFERENCES "procurement_tenders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_bids" ADD CONSTRAINT "procurement_tender_bids_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "supplier_inquiry_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_scores" ADD CONSTRAINT "procurement_tender_scores_bidId_fkey" FOREIGN KEY ("bidId") REFERENCES "procurement_tender_bids"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_awards" ADD CONSTRAINT "procurement_tender_awards_bidId_fkey" FOREIGN KEY ("bidId") REFERENCES "procurement_tender_bids"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_tender_awards" ADD CONSTRAINT "procurement_tender_awards_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What was said to every supplier and what was done stays as it was. A bid is not touched once it is opened, and not opened in time it was still taking.
CREATE FUNCTION "procurement_tender_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'procurement_tender_events' THEN
    RAISE EXCEPTION 'PROCUREMENT_TENDER_KEPT: an event is not rewritten';
  ELSIF TG_TABLE_NAME = 'procurement_tender_questions' THEN
    IF OLD."answer" IS NOT NULL OR NEW."question" IS DISTINCT FROM OLD."question" OR NEW."inviteId" IS DISTINCT FROM OLD."inviteId" THEN
      RAISE EXCEPTION 'PROCUREMENT_TENDER_KEPT: what every supplier has read is not rewritten';
    END IF;
  ELSE
    IF OLD."openedAt" IS NOT NULL AND (NEW."offer" IS DISTINCT FROM OLD."offer" OR NEW."seal" IS DISTINCT FROM OLD."seal" OR NEW."openedAt" IS DISTINCT FROM OLD."openedAt" OR NEW."rate" IS DISTINCT FROM OLD."rate") THEN
      RAISE EXCEPTION 'PROCUREMENT_TENDER_KEPT: an opened bid is not rewritten';
    END IF;
    IF OLD."openedAt" IS NULL AND NEW."openedAt" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "supplier_inquiry_invites" i JOIN "supplier_inquiries" q ON q."id" = i."inquiryId" WHERE i."id" = NEW."inviteId" AND q."dueAt" <= NEW."openedAt") THEN
      RAISE EXCEPTION 'PROCUREMENT_TENDER_KEPT: a bid is not opened before the last minute';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "procurement_tender_events_kept" BEFORE UPDATE ON "procurement_tender_events" FOR EACH ROW EXECUTE FUNCTION "procurement_tender_kept"();
CREATE TRIGGER "procurement_tender_questions_kept" BEFORE UPDATE ON "procurement_tender_questions" FOR EACH ROW EXECUTE FUNCTION "procurement_tender_kept"();
CREATE TRIGGER "procurement_tender_bids_kept" BEFORE UPDATE ON "procurement_tender_bids" FOR EACH ROW EXECUTE FUNCTION "procurement_tender_kept"();

ALTER TABLE "procurement_tenders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_tenders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_tenders"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_tender_bids" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_tender_bids" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_tender_bids"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_tender_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_tender_questions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_tender_questions"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_tender_scores" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_tender_scores" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_tender_scores"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_tender_awards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_tender_awards" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_tender_awards"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_tender_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_tender_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_tender_events"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

-- «Təchizat», stage 6 (docs/module-plans/procurement-merge.md): a reverse auction — suppliers see the lowest price without a name
-- and go below it until the time is over. It is an asking of prices of its own kind.
ALTER TABLE "supplier_inquiries" DROP CONSTRAINT "supplier_inquiries_kinds_check";
ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_three_kinds_check" CHECK ("kind" IN ('open', 'sealed', 'auction'));

CREATE TABLE "procurement_auctions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "inquiryId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "stepPct" DECIMAL(5,2) NOT NULL,
    "extendMinutes" INTEGER NOT NULL DEFAULT 5,
    "extended" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'set',
    "winnerInviteId" TEXT,
    "reason" TEXT,
    "orderId" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_auctions_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_auctions" ADD CONSTRAINT "procurement_auctions_shape_check" CHECK ("stepPct" BETWEEN 0.1 AND 50 AND "extendMinutes" BETWEEN 0 AND 60 AND "status" IN ('set', 'decided', 'cancelled') AND ("status" = 'set') = ("closedAt" IS NULL) AND ("status" = 'decided') = ("winnerInviteId" IS NOT NULL) AND ("status" <> 'cancelled' OR length(btrim(coalesce("reason", ''))) > 0));

CREATE TABLE "procurement_auction_bids" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_auction_bids_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_auction_bids" ADD CONSTRAINT "procurement_auction_bids_total_check" CHECK ("total" > 0);

CREATE UNIQUE INDEX "procurement_auctions_inquiryId_key" ON "procurement_auctions"("inquiryId");
CREATE UNIQUE INDEX "procurement_auctions_organizationId_seq_key" ON "procurement_auctions"("organizationId", "seq");
CREATE INDEX "procurement_auctions_organizationId_requestId_idx" ON "procurement_auctions"("organizationId", "requestId");
CREATE INDEX "procurement_auction_bids_organizationId_auctionId_idx" ON "procurement_auction_bids"("organizationId", "auctionId");

ALTER TABLE "procurement_auctions" ADD CONSTRAINT "procurement_auctions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_auction_bids" ADD CONSTRAINT "procurement_auction_bids_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_auctions" ADD CONSTRAINT "procurement_auctions_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "supplier_inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_auctions" ADD CONSTRAINT "procurement_auctions_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "purchase_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_auction_bids" ADD CONSTRAINT "procurement_auction_bids_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "procurement_auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_auction_bids" ADD CONSTRAINT "procurement_auction_bids_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "supplier_inquiry_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What was bid was bid: a bid is neither changed nor taken back. It goes only with its auction.
CREATE OR REPLACE FUNCTION procurement_auction_bid_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'PROCUREMENT_AUCTION_KEPT: a bid stands';
END $$;
CREATE TRIGGER procurement_auction_bids_kept BEFORE UPDATE OR DELETE ON "procurement_auction_bids" FOR EACH ROW EXECUTE FUNCTION procurement_auction_bid_kept();

ALTER TABLE "procurement_auctions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_auctions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_auctions"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_auction_bids" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_auction_bids" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_auction_bids"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

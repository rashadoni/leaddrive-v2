-- «Təchizat», stage 8 (docs/module-plans/procurement-merge.md): questions to suppliers before a purchase (RFI), questions inside a
-- tender (RFP), and contracts that other modules ask «Müqavilələr» for.

-- Whose contract it is: `sell` — we are paid by it (every contract so far), `buy` — we pay. Nobody is invoiced by a contract of buying.
ALTER TABLE "contracts" ADD COLUMN "side" TEXT NOT NULL DEFAULT 'sell';
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_side_check" CHECK ("side" IN ('sell', 'buy'));

CREATE TABLE "contract_requests" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "sourceNumber" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "companyId" TEXT,
    "partyName" TEXT,
    "amount" DECIMAL(18,2),
    "currency" TEXT NOT NULL,
    "draft" JSONB NOT NULL DEFAULT '{}',
    "lacks" JSONB NOT NULL DEFAULT '[]',
    "contractId" TEXT,
    "droppedAt" TIMESTAMP(3),
    "droppedById" TEXT,
    "dropReason" TEXT,
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "contract_requests_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "contract_requests" ADD CONSTRAINT "contract_requests_shape_check" CHECK ("side" IN ('sell', 'buy') AND length("sourceKey") > 0 AND ("droppedAt" IS NULL OR length(btrim(coalesce("dropReason", ''))) > 0));
-- One thing asks for one contract, however many times it is asked.
CREATE UNIQUE INDEX "contract_requests_organizationId_sourceKey_key" ON "contract_requests"("organizationId", "sourceKey");
CREATE INDEX "contract_requests_organizationId_createdAt_idx" ON "contract_requests"("organizationId", "createdAt");
CREATE INDEX "contract_requests_contractId_idx" ON "contract_requests"("contractId");
ALTER TABLE "contract_requests" ADD CONSTRAINT "contract_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "contract_requests" ADD CONSTRAINT "contract_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contract_requests" ADD CONSTRAINT "contract_requests_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "procurement_tenders" ADD COLUMN "questions" JSONB NOT NULL DEFAULT '[]';

CREATE TABLE "procurement_info_requests" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "about" TEXT,
    "questions" JSONB NOT NULL,
    "requestId" TEXT,
    "lang" TEXT NOT NULL DEFAULT 'az',
    "status" TEXT NOT NULL DEFAULT 'open',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "allAnsweredAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_info_requests_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_info_requests" ADD CONSTRAINT "procurement_info_requests_shape_check" CHECK ("status" IN ('open', 'closed') AND ("status" = 'open') = ("closedAt" IS NULL) AND jsonb_array_length("questions") BETWEEN 1 AND 30);
CREATE TABLE "procurement_info_invites" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "infoId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "emailedAt" TIMESTAMP(3),
    "emailFailedAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "answers" JSONB,
    "contactName" TEXT,
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,
    "remindedAt" TIMESTAMP(3),
    "reminders" INTEGER NOT NULL DEFAULT 0,
    "fits" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_info_invites_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_info_invites" ADD CONSTRAINT "procurement_info_invites_shape_check" CHECK ("token" ~ '^[0-9a-f]{64}$' AND ("answeredAt" IS NULL) = ("answers" IS NULL) AND NOT ("answeredAt" IS NOT NULL AND "declinedAt" IS NOT NULL));
CREATE UNIQUE INDEX "procurement_info_requests_organizationId_seq_key" ON "procurement_info_requests"("organizationId", "seq");
CREATE INDEX "procurement_info_requests_status_dueAt_idx" ON "procurement_info_requests"("status", "dueAt");
CREATE UNIQUE INDEX "procurement_info_invites_token_key" ON "procurement_info_invites"("token");
CREATE UNIQUE INDEX "procurement_info_invites_infoId_supplierId_key" ON "procurement_info_invites"("infoId", "supplierId");
ALTER TABLE "procurement_info_requests" ADD CONSTRAINT "procurement_info_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_info_invites" ADD CONSTRAINT "procurement_info_invites_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_info_requests" ADD CONSTRAINT "procurement_info_requests_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "purchase_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "procurement_info_invites" ADD CONSTRAINT "procurement_info_invites_infoId_fkey" FOREIGN KEY ("infoId") REFERENCES "procurement_info_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_info_invites" ADD CONSTRAINT "procurement_info_invites_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A file the supplier sent with the answers.
ALTER TABLE "procurement_files" ADD COLUMN "infoInviteId" TEXT;
ALTER TABLE "procurement_files" DROP CONSTRAINT "procurement_files_single_owner_check";
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_has_one_owner_check" CHECK (num_nonnulls("requestId", "inviteId", "quoteId", "orderId", "paperId", "infoInviteId") = 1);
CREATE INDEX "procurement_files_organizationId_infoInviteId_idx" ON "procurement_files"("organizationId", "infoInviteId");
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_infoInviteId_fkey" FOREIGN KEY ("infoInviteId") REFERENCES "procurement_info_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "contract_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contract_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "contract_requests"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_info_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_info_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_info_requests"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "procurement_info_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_info_invites" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_info_invites"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

-- «Təchizat», stage 1 (docs/module-plans/procurement-merge.md): suppliers are asked for prices and answer at their own link.
-- New, empty tables and one new empty column: nothing to backfill.
SET lock_timeout = '3s';

ALTER TABLE "supplier_quotes" ADD COLUMN "inviteId" TEXT;
CREATE UNIQUE INDEX "supplier_quotes_inviteId_key" ON "supplier_quotes"("inviteId");

CREATE TABLE "supplier_inquiries" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'open',
    "status" TEXT NOT NULL DEFAULT 'open',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "message" TEXT,
    "lang" TEXT NOT NULL DEFAULT 'az',
    "createdById" TEXT,
    "closedAt" TIMESTAMP(3),
    "allAnsweredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "supplier_inquiries_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_kind_check" CHECK ("kind" IN ('open'));
ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_status_check" CHECK ("status" IN ('open', 'closed', 'cancelled'));
ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_lang_check" CHECK ("lang" IN ('az', 'ru', 'en'));
ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_closed_check" CHECK (("status" = 'open') = ("closedAt" IS NULL));

CREATE TABLE "supplier_inquiry_invites" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "inquiryId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "emailedAt" TIMESTAMP(3),
    "emailFailedAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,
    "contactName" TEXT,
    "remindedAt" TIMESTAMP(3),
    "reminders" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "supplier_inquiry_invites_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "supplier_inquiry_invites" ADD CONSTRAINT "supplier_inquiry_invites_token_check" CHECK ("token" ~ '^[0-9a-f]{64}$');
ALTER TABLE "supplier_inquiry_invites" ADD CONSTRAINT "supplier_inquiry_invites_one_answer_check" CHECK ("answeredAt" IS NULL OR "declinedAt" IS NULL);

CREATE TABLE "procurement_files" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestId" TEXT,
    "inviteId" TEXT,
    "quoteId" TEXT,
    "fileName" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "procurement_files_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_owner_check" CHECK (num_nonnulls("requestId", "inviteId", "quoteId") = 1);

CREATE INDEX "supplier_inquiries_organizationId_requestId_idx" ON "supplier_inquiries"("organizationId", "requestId");
CREATE INDEX "supplier_inquiries_status_dueAt_idx" ON "supplier_inquiries"("status", "dueAt");
-- One asking at a time: a second press adds suppliers to the open one.
CREATE UNIQUE INDEX "supplier_inquiries_one_open" ON "supplier_inquiries"("requestId") WHERE "status" = 'open';
CREATE UNIQUE INDEX "supplier_inquiry_invites_token_key" ON "supplier_inquiry_invites"("token");
CREATE UNIQUE INDEX "supplier_inquiry_invites_inquiryId_supplierId_key" ON "supplier_inquiry_invites"("inquiryId", "supplierId");
CREATE INDEX "supplier_inquiry_invites_organizationId_supplierId_idx" ON "supplier_inquiry_invites"("organizationId", "supplierId");
CREATE UNIQUE INDEX "procurement_files_fileName_key" ON "procurement_files"("fileName");
CREATE INDEX "procurement_files_organizationId_requestId_idx" ON "procurement_files"("organizationId", "requestId");
CREATE INDEX "procurement_files_organizationId_inviteId_idx" ON "procurement_files"("organizationId", "inviteId");
CREATE INDEX "procurement_files_organizationId_quoteId_idx" ON "procurement_files"("organizationId", "quoteId");

ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_inquiry_invites" ADD CONSTRAINT "supplier_inquiry_invites_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_inquiries" ADD CONSTRAINT "supplier_inquiries_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "purchase_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_inquiry_invites" ADD CONSTRAINT "supplier_inquiry_invites_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "supplier_inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_inquiry_invites" ADD CONSTRAINT "supplier_inquiry_invites_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "purchase_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "supplier_inquiry_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "procurement_files" ADD CONSTRAINT "procurement_files_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "supplier_quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_quotes" ADD CONSTRAINT "supplier_quotes_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "supplier_inquiry_invites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "supplier_inquiries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_inquiries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier_inquiries"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "supplier_inquiry_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_inquiry_invites" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier_inquiry_invites"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "procurement_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "procurement_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "procurement_files"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');

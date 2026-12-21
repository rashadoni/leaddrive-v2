-- «Сценарии продаж», шаг 3: a sequence starts from a deal — by hand on the deal page, when the deal
-- moves to a chosen stage, or when a quote is sent to the client. Additive columns only.
ALTER TABLE "sales_sequences" ADD COLUMN "autoStartStage" TEXT;
ALTER TABLE "sales_sequences" ADD COLUMN "autoStartOnQuote" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "sequence_enrollments" ADD COLUMN "dealId" TEXT;
CREATE INDEX "sequence_enrollments_organizationId_dealId_idx" ON "sequence_enrollments"("organizationId", "dealId");

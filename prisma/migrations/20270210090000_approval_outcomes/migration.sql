-- «Sorğular», step 3 (docs/module-plans/sign-approvals.md): what an approved request prepares. An expense —
-- a draft payment order, a purchase — a request in «Təchizat», any approved request — a document for
-- signature. Money never moves by itself: the order is a draft and goes its own way.
--
-- Additive: the previous build knows none of it.
ALTER TABLE "approval_types" ADD COLUMN "after" TEXT;
ALTER TABLE "approval_types" ADD CONSTRAINT "approval_types_after_check" CHECK ("after" IS NULL OR "after" IN ('payment', 'purchase', 'none'));

ALTER TABLE "approval_requests" ADD COLUMN "after" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN "outcomeKind" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN "outcomeId" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN "signDocumentId" TEXT;
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_signDocumentId_fkey"
  FOREIGN KEY ("signDocumentId") REFERENCES "sign_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "approval_requests_signDocumentId_key" ON "approval_requests"("signDocumentId");
-- Nothing is prepared before the approval, and only what the kind said.
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_outcome_check"
  CHECK (
    ("after" IS NULL OR "after" IN ('payment', 'purchase'))
    AND ("outcomeKind" IS NULL) = ("outcomeId" IS NULL)
    AND ("outcomeKind" IS NULL OR ("status" = 'approved' AND (("after" = 'payment' AND "outcomeKind" = 'payment_order') OR ("after" = 'purchase' AND "outcomeKind" = 'purchase_request')) IS TRUE))
    AND ("signDocumentId" IS NULL OR "status" = 'approved')
  );

CREATE OR REPLACE FUNCTION approval_requests_frozen_fn()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW."organizationId", NEW."number", NEW."typeKey", NEW."typeName", NEW."title", NEW."note", NEW."amount", NEW."currency", NEW."date",
      NEW."periodStart", NEW."periodEnd", NEW."startTime", NEW."endTime", NEW."items", NEW."createdBy", NEW."requestKey", NEW."after")
     IS DISTINCT FROM
     (OLD."organizationId", OLD."number", OLD."typeKey", OLD."typeName", OLD."title", OLD."note", OLD."amount", OLD."currency", OLD."date",
      OLD."periodStart", OLD."periodEnd", OLD."startTime", OLD."endTime", OLD."items", OLD."createdBy", OLD."requestKey", OLD."after")
     OR (NEW."companyId" IS NOT NULL AND NEW."companyId" IS DISTINCT FROM OLD."companyId")
     OR (NEW."contactId" IS NOT NULL AND NEW."contactId" IS DISTINCT FROM OLD."contactId") THEN
    RAISE EXCEPTION 'approval_requests: what was asked does not change (request %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'pending' AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'approval_requests: already decided (request %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."outcomeId" IS NOT NULL AND (NEW."outcomeKind", NEW."outcomeId") IS DISTINCT FROM (OLD."outcomeKind", OLD."outcomeId") THEN
    RAISE EXCEPTION 'approval_requests: its outcome is written once (request %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE "approval_events" DROP CONSTRAINT "approval_events_kind_check";
ALTER TABLE "approval_events" ADD CONSTRAINT "approval_events_kind_check"
  CHECK ("kind" IN ('submitted', 'approved', 'rejected', 'question', 'answer', 'withdrawn', 'reminded', 'payment_order', 'purchase_request', 'sign_document')
         AND ("kind" NOT IN ('rejected', 'question', 'answer') OR length(btrim("text")) > 0));

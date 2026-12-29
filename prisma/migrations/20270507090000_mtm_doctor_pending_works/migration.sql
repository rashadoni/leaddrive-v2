-- A new doctor works from the moment the agent asks for him (Zeytun via the
-- owner, 2026-12-29: «чтоб и работа не останавливалась и запросы чтоб были
-- под контролем»). The doctor, and a clinic the request had to make, are
-- written at once and carry the request that brought them until a manager
-- decides it: approval clears the mark, refusal hides them and keeps their
-- visits.
ALTER TABLE "mtm_contacts" ADD COLUMN "pendingRequestId" TEXT;
ALTER TABLE "mtm_customers" ADD COLUMN "pendingRequestId" TEXT;
CREATE INDEX "mtm_contacts_org_pending_request_idx" ON "mtm_contacts" ("organizationId", "pendingRequestId") WHERE "pendingRequestId" IS NOT NULL;
CREATE INDEX "mtm_customers_org_pending_request_idx" ON "mtm_customers" ("organizationId", "pendingRequestId") WHERE "pendingRequestId" IS NOT NULL;

-- The agent said the doctor is one the base already has: he gets the doctor
-- at once, beside whoever has him, and the request names both.
ALTER TABLE "mtm_contact_create_requests" ADD COLUMN "existingContactId" TEXT;
ALTER TABLE "mtm_contact_create_requests" ADD COLUMN "pendingAssignmentId" TEXT;
-- The manager was reminded of a request that waits: once a day at most.
ALTER TABLE "mtm_contact_create_requests" ADD COLUMN "remindedAt" TIMESTAMP(3);

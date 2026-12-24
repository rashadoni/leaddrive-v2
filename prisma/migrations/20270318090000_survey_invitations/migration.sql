-- «Опросы»: who was asked, when and by which event (owner 2026-12-23, «Да, начни»).
--
-- Until now only the answers were kept. A client who had not answered was asked again by every press and
-- every event, and an answer came back with an e-mail typed in the link, tied to nobody. An invitation is
-- now a row; its signed number is the link, so the answer knows the client and the ticket by itself.
CREATE TABLE "survey_invitations" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "surveyId" TEXT NOT NULL,
  "contactId" TEXT,
  "ticketId" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "reason" TEXT NOT NULL,
  "batchId" TEXT,
  "channel" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'sending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentAt" TIMESTAMP(3),
  CONSTRAINT "survey_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "survey_invitations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "survey_invitations_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- A deleted client leaves no address behind here.
  CONSTRAINT "survey_invitations_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "survey_invitations_reason_check" CHECK ("reason" IN ('manual', 'ticket', 'deal', 'lead', 'invoice')),
  CONSTRAINT "survey_invitations_status_check" CHECK ("status" IN ('sending', 'sent', 'failed'))
);

CREATE INDEX "survey_invitations_recent_idx" ON "survey_invitations"("surveyId", "createdAt");
CREATE INDEX "survey_invitations_org_idx" ON "survey_invitations"("organizationId", "createdAt");
CREATE INDEX "survey_invitations_contact_idx" ON "survey_invitations"("contactId");
CREATE INDEX "survey_invitations_ticket_idx" ON "survey_invitations"("ticketId");

ALTER TABLE "survey_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "survey_invitations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "survey_invitations"
  USING (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true))
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on' OR "organizationId" = current_setting('app.org_id', true));

-- One invitation — one answer, however many times its link is pressed.
ALTER TABLE "survey_responses" ADD COLUMN "invitationId" TEXT;
CREATE UNIQUE INDEX "survey_responses_invitationId_key" ON "survey_responses"("invitationId");
ALTER TABLE "survey_responses"
  ADD CONSTRAINT "survey_responses_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "survey_invitations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

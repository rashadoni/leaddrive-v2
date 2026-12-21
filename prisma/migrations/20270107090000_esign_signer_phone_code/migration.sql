-- Signing by a WhatsApp link and a confirmation code (owner 2026-12-01,
-- «Давай» on the mock «Подпись с кодом в WhatsApp»).
--
-- Until now a signer was a name and an e-mail: the link went by e-mail only,
-- and whoever opened it could sign. A signer now may have a mobile number;
-- the link goes there by WhatsApp, and the signature is confirmed by a code
-- sent to that number.
--
-- Additive: new columns are nullable or defaulted, `email` only loses NOT
-- NULL. The previous build keeps working against this schema, except that it
-- cannot sign for a signer whose code is required — the CHECK below refuses
-- it, which is the point.

ALTER TABLE "esign_signers" ALTER COLUMN "email" DROP NOT NULL;

ALTER TABLE "esign_signers"
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "codeRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "codeHash" TEXT,
  ADD COLUMN "codeExpiresAt" TIMESTAMP(3),
  ADD COLUMN "codeSentAt" TIMESTAMP(3),
  ADD COLUMN "codeAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "codeSendCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "codeWindowStartedAt" TIMESTAMP(3),
  ADD COLUMN "codeVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "codeChannel" TEXT,
  ADD COLUMN "codePhone" TEXT,
  ADD COLUMN "whatsappMessageId" TEXT,
  ADD COLUMN "whatsappStatus" TEXT,
  ADD COLUMN "whatsappStatusAt" TIMESTAMP(3),
  ADD COLUMN "whatsappError" TEXT,
  ADD COLUMN "emailSentAt" TIMESTAMP(3),
  ADD COLUMN "manualRemindedAt" TIMESTAMP(3);

-- An invitation has to go somewhere.
ALTER TABLE "esign_signers"
  ADD CONSTRAINT "esign_signers_contact_check"
  CHECK ("email" IS NOT NULL OR "phone" IS NOT NULL);

-- A code can only be required of a signer who has a number to send it to.
ALTER TABLE "esign_signers"
  ADD CONSTRAINT "esign_signers_code_phone_check"
  CHECK (NOT "codeRequired" OR "phone" IS NOT NULL);

-- The rule the feature exists for, held by the database: where a code is
-- required, the signer is not `signed` until the code was confirmed.
ALTER TABLE "esign_signers"
  ADD CONSTRAINT "esign_signers_code_before_signed_check"
  CHECK ("status" <> 'signed' OR NOT "codeRequired" OR "codeVerifiedAt" IS NOT NULL);

ALTER TABLE "esign_signers"
  ADD CONSTRAINT "esign_signers_code_channel_check"
  CHECK ("codeChannel" IS NULL OR "codeChannel" IN ('whatsapp'));

ALTER TABLE "esign_signers"
  ADD CONSTRAINT "esign_signers_whatsapp_status_check"
  CHECK ("whatsappStatus" IS NULL OR "whatsappStatus" IN ('sent', 'delivered', 'read', 'failed', 'unavailable'));

-- WhatsApp reports delivery by its own message id, with no tenant in hand.
CREATE INDEX "esign_signers_whatsappMessageId_idx" ON "esign_signers"("whatsappMessageId");

-- The audit trail learns the new events. `envelope_declined` joins them: the
-- decline route has written it since «FIX 6», and this CHECK never listed it,
-- so a signer's «decline» that closed the envelope failed on the constraint.
ALTER TABLE "esign_audit_events" DROP CONSTRAINT "esign_audit_events_event_type_check";
ALTER TABLE "esign_audit_events"
  ADD CONSTRAINT "esign_audit_events_event_type_check"
  CHECK ("eventType" IN (
    'envelope_created', 'envelope_sent', 'envelope_voided', 'envelope_declined',
    'envelope_expired', 'envelope_completed',
    'signer_invited', 'signer_viewed', 'signer_signed', 'signer_declined', 'signer_expired',
    'signer_code_sent', 'signer_code_verified', 'signer_code_failed',
    'signer_reminded', 'signer_contact_changed', 'signer_copy_sent',
    'token_issued', 'token_verified_ok', 'token_verified_failed'
  ));

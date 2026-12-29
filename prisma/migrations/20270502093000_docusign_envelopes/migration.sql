-- Contracts sent for signature through DocuSign (src/lib/esign/docusign). Additive: every envelope
-- the CRM's own signature handled stays "native" and has none of these set.

ALTER TABLE "esign_envelopes"
    -- What DocuSign last said about the envelope, in its own word (sent, delivered, completed, declined, voided).
    ADD COLUMN IF NOT EXISTS "externalStatus"    TEXT,
    ADD COLUMN IF NOT EXISTS "externalCheckedAt" TIMESTAMP(3),
    -- Nothing is left to do at DocuSign: it is over there too, or the envelope was never made there.
    ADD COLUMN IF NOT EXISTS "externalClosedAt"  TIMESTAMP(3),
    -- The signed PDF with DocuSign's certificate, kept as a file of the contract.
    ADD COLUMN IF NOT EXISTS "externalFileId"    TEXT,
    ADD COLUMN IF NOT EXISTS "externalError"     TEXT;

-- One envelope of DocuSign is one envelope here.
CREATE UNIQUE INDEX IF NOT EXISTS "esign_envelopes_provider_externalEnvelopeId_key"
    ON "esign_envelopes"("provider", "externalEnvelopeId");

-- What the minute task looks through; native envelopes are not in it.
CREATE INDEX IF NOT EXISTS "esign_envelopes_external_open_idx"
    ON "esign_envelopes"("externalCheckedAt") WHERE "provider" <> 'native';

-- A signature taken by DocuSign is neither drawn nor typed here.
ALTER TABLE "esign_signers" DROP CONSTRAINT IF EXISTS "esign_signers_method_check";
ALTER TABLE "esign_signers"
    ADD CONSTRAINT "esign_signers_method_check"
    CHECK ("signatureMethod" IS NULL OR "signatureMethod" IN ('drawn', 'typed', 'uploaded', 'external'));

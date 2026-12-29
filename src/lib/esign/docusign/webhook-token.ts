/**
 * The address DocuSign calls when something happens to an envelope: ours alone, one per envelope.
 *
 * The call itself is believed in nothing but this: it says «look at that envelope», and what happened is
 * read from DocuSign with the organization's own key (sync.ts). So a forged or repeated call can at most make
 * the CRM ask again. DocuSign's HMAC keys belong to a whole account and would have to be set by hand there.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

const mark = (secret: string, envelopeId: string) => createHmac("sha256", secret).update(`docusign-webhook:v1:${envelopeId}`).digest("base64url")

export function docuSignWebhookToken(secret: string, envelopeId: string): string {
  return `${envelopeId}.${mark(secret, envelopeId)}`
}

export function readDocuSignWebhookToken(secret: string, token: string): string | null {
  const dot = token.indexOf(".")
  if (dot < 1 || token.length > 200) return null
  const envelopeId = token.slice(0, dot)
  const given = Buffer.from(token.slice(dot + 1))
  const expected = Buffer.from(mark(secret, envelopeId))
  return given.length === expected.length && timingSafeEqual(given, expected) ? envelopeId : null
}

/** The envelope of a tender: the answer under the organization's key, and a fingerprint that a re-encryption does not change. */
import { createHash, randomBytes } from "node:crypto"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import type { Offer } from "@/lib/procurement/inquiry/rules"

const TABLE = "procurement_tender_bids"
const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, "$1-")
/** The salt lies inside: without it a fingerprint of a short answer could be guessed. */
export function sealOffer(orgId: string, offer: Offer): { sealed: string; seal: string } {
  const text = JSON.stringify({ salt: randomBytes(16).toString("hex"), offer })
  return { sealed: encryptForTenantBound(orgId, TABLE, "sealed", text), seal: fingerprint(text) }
}
/** `null` — what lies here is not what the supplier sent. */
export function unsealOffer(orgId: string, bid: { sealed: string; seal: string }): Offer | null {
  const text = decryptForTenantBound(orgId, TABLE, "sealed", bid.sealed)
  return fingerprint(text) === bid.seal ? (JSON.parse(text) as { offer: Offer }).offer : null
}

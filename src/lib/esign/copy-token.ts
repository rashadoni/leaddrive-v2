/**
 * The token of «download my copy» (what it may and may not do — signed-copy.ts).
 *
 * In a file of its own: every signing route asks for a token, and only the ones that draw a PDF
 * should bring the PDF code and its fonts into their bundle (the production build ran out of
 * memory on 2026-12-13).
 */
import { createHmac } from "node:crypto"
import { issueToken, verifyToken } from "@/lib/esign/token-issuer"

/** How long «download my copy» works after signing. */
export const COPY_TOKEN_DAYS = 30

function copySecret(secret: string): string {
  return createHmac("sha256", secret).update("esign-copy:v1").digest("hex")
}

export function issueCopyToken(secret: string, claims: { eid: string; sid: string }, now: Date = new Date()): string {
  const exp = Math.floor(now.getTime() / 1000) + COPY_TOKEN_DAYS * 86_400
  return issueToken({ claims: { ...claims, exp }, secret: copySecret(secret) }).token
}

export function verifyCopyToken(
  secret: string,
  token: string,
  now: Date = new Date(),
): { ok: true; eid: string; sid: string } | { ok: false; reason: "expired" | "invalid" } {
  const verified = verifyToken({ token, secret: copySecret(secret), asOfUnix: Math.floor(now.getTime() / 1000) })
  if (verified.ok) return { ok: true, eid: verified.claims.eid, sid: verified.claims.sid }
  return { ok: false, reason: verified.reason === "expired" ? "expired" : "invalid" }
}

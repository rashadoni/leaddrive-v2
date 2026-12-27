import { createHmac, timingSafeEqual } from "node:crypto"
import type { AskKind } from "./rules"

/**
 * The address in the owner's letter: `/allow/<token>`. The token is a signature, not a row — it names
 * one ask and is good for a month. Whoever holds the letter decides: it goes to one mailbox, and the
 * page works from a phone without signing in (the mockup: «с телефона тоже, без входа в программу»).
 *
 * Opening it does nothing: mail scanners open links. A decision is a press on the page, a POST.
 */
export const DECISION_LINK_MS = 30 * 24 * 60 * 60_000

type Env = Record<string, string | undefined>

function secretOf(env: Env = process.env): string | null {
  const value = env.NEXTAUTH_SECRET || env.AUTH_SECRET
  return value && value.length >= 16 ? value : null
}

const mac = (secret: string, kind: AskKind, id: string, expires: number) =>
  createHmac("sha256", secret).update(`access-decision:v1:${kind}:${id}:${expires}`).digest("base64url")

export function decisionToken(kind: AskKind, id: string, now: Date = new Date()): string | null {
  const secret = secretOf()
  if (!secret) return null
  // Whole hours: the same ask opened twice in Demo Center has the same address.
  const expires = Math.ceil((now.getTime() + DECISION_LINK_MS) / 3_600_000) * 3_600_000
  return `${kind}.${id}.${expires}.${mac(secret, kind, id, expires)}`
}

export function readDecisionToken(token: unknown, now: Date = new Date()): { kind: AskKind; id: string } | null {
  const secret = secretOf()
  if (!secret || typeof token !== "string" || token.length > 200) return null
  const [kind, id, expiresText, given, ...rest] = token.split(".")
  const expires = Number(expiresText)
  if (rest.length || (kind !== "demo" && kind !== "trial") || !id || !given || !Number.isSafeInteger(expires) || expires <= now.getTime()) return null
  const expected = Buffer.from(mac(secret, kind, id, expires))
  const presented = Buffer.from(given)
  return expected.length === presented.length && timingSafeEqual(expected, presented) ? { kind, id } : null
}

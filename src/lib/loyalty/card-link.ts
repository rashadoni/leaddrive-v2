/**
 * The member's own card link: `/k/<token>` (owner 2026-12-04, «клиент видит
 * баллы»). It opens the card — QR for the till, balance, tier, rewards, recent
 * history — without a login, and it is the button of every WhatsApp message
 * about points.
 *
 * The link is the capability, so it is a signature and nothing else is stored:
 * `<accountId>.<version>.<mac>`, the MAC an HMAC of the account and its
 * `cardLinkVersion` under a key derived from the server's auth secret. The
 * server can therefore write the same link again for «Скопировать ссылку» and
 * for every message, and «Новая ссылка» only raises the version: every link
 * signed with an earlier one stops opening the card. There is no expiry — the
 * button of last month's message is still the member's card.
 *
 * The card's QR is the same token: the till resolves it only while it is the
 * account's current one, so «Новая ссылка» retires the code a forwarded link
 * showed, not only the page.
 *
 * A sample link (`sample.<orgId>.<mac>`) opens a card with made-up numbers in
 * the organization's name: it is what «Отправить пробное себе» points at, so an
 * admin sees exactly what a member sees without being a member.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

const CONTEXT = "loyalty-card:v1"
/** 16 bytes of HMAC — 22 characters, far beyond guessing, short enough for a URL button. */
const MAC_BYTES = 16
const ID = /^[A-Za-z0-9_-]{6,64}$/

type Env = Partial<Record<string, string | undefined>>

function secret(env: Env): string | null {
  const value = env.NEXTAUTH_SECRET || env.AUTH_SECRET
  return value && value.length >= 16 ? value : null
}

function mac(payload: string, key: string): string {
  return createHmac("sha256", key).update(`${CONTEXT}\n${payload}`).digest().subarray(0, MAC_BYTES).toString("base64url")
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function publicAppBase(env: Env = process.env): string {
  return (env.NEXT_PUBLIC_APP_URL || "https://app.leaddrivecrm.org").replace(/\/+$/, "")
}

/** The token for an account at a link version, or null when the server has no secret. */
export function cardToken(accountId: string, version: number, env: Env = process.env): string | null {
  const key = secret(env)
  if (!key || !ID.test(accountId) || !Number.isInteger(version) || version < 1) return null
  const payload = `${accountId}.${version}`
  return `${payload}.${mac(payload, key)}`
}

export function sampleCardToken(organizationId: string, env: Env = process.env): string | null {
  const key = secret(env)
  if (!key || !ID.test(organizationId)) return null
  const payload = `sample.${organizationId}`
  return `${payload}.${mac(payload, key)}`
}

export function cardUrl(token: string, env: Env = process.env): string {
  return `${publicAppBase(env)}/k/${token}`
}

export type CardTokenClaim =
  | { kind: "member"; accountId: string; version: number }
  | { kind: "sample"; organizationId: string }

/**
 * What a presented token claims, or null for anything not signed by this
 * server. The member's version is only a claim: whoever reads the account must
 * still compare it with `cardLinkVersion`.
 */
export function readCardToken(token: unknown, env: Env = process.env): CardTokenClaim | null {
  const key = secret(env)
  if (!key || typeof token !== "string" || token.length > 160) return null
  const parts = token.split(".")
  if (parts.length !== 3) return null
  const [first, second, signature] = parts
  if (!same(mac(`${first}.${second}`, key), signature)) return null
  if (first === "sample") return ID.test(second) ? { kind: "sample", organizationId: second } : null
  const version = Number(second)
  if (!ID.test(first) || !/^[1-9]\d{0,8}$/.test(second) || !Number.isInteger(version)) return null
  return { kind: "member", accountId: first, version }
}

/** «7Q4K D2XA» — the member number the till also accepts, in two groups. */
export function memberNumber(contactId: string): string {
  const raw = contactId.slice(-8).toUpperCase()
  return raw.length === 8 ? `${raw.slice(0, 4)} ${raw.slice(4)}` : raw
}

/**
 * «•••• D2XA» — what the card shows. The whole number is what the till accepts
 * typed and it never changes, so a forwarded link must not carry it: the card's
 * QR is the link's own token, which «Новая ссылка» retires (see the till's
 * resolve route), and four characters are enough to recognise one's card.
 */
export function maskedMemberNumber(contactId: string): string {
  return `•••• ${contactId.slice(-4).toUpperCase()}`
}

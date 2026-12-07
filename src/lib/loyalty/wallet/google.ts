/**
 * The member's card in Google Wallet (owner 2026-12-07, «Сразу оба»).
 *
 * One loyalty class per company (its name, its mark, its colour) and one loyalty
 * object per card (member, balance, tier, the till's QR). Both are written
 * through Google's REST API before the member is given the link, so the link
 * itself is a short signed JWT that only names the object — Google's own
 * advice for links, which have a length limit a whole card would overrun.
 * Later changes go to the object by PATCH, and the card in the phone follows.
 */
import { createSign } from "node:crypto"
import { requestServiceAccountToken } from "@/lib/ai/gateway/google-service-account"
import { publicAppBase } from "../card-link"
import { WALLET_WORDS, logoKey, rewardLine, type WalletCardFace } from "./card-face"
import type { GoogleWalletConfig } from "./config"

export const GOOGLE_WALLET_API = "https://walletobjects.googleapis.com/walletobjects/v1"
export const GOOGLE_WALLET_SCOPE = "https://www.googleapis.com/auth/wallet_object.issuer"
const SAVE_URL = "https://pay.google.com/gp/v/save/"
const CALL_TIMEOUT_MS = 8_000

export const googleClassId = (issuerId: string, organizationId: string) => `${issuerId}.ld_org_${organizationId}`
export const googleObjectId = (issuerId: string, accountId: string) => `${issuerId}.ld_card_${accountId}`

export function googleLogoUrl(organizationId: string, env: Partial<Record<string, string | undefined>> = process.env): string | null {
  const key = logoKey(organizationId, env)
  return key ? `${publicAppBase(env)}/api/v1/public/loyalty-wallet-service/logo/${key}` : null
}

const text = (language: string, value: string) => ({ defaultValue: { language, value } })

/** The company's programme: what every card of that company shares. */
export function googleLoyaltyClass(face: WalletCardFace, issuerId: string, logoUrl: string) {
  const words = WALLET_WORDS[face.locale]
  return {
    id: googleClassId(issuerId, face.organizationId),
    issuerName: face.company.slice(0, 60),
    programName: words.program,
    programLogo: { sourceUri: { uri: logoUrl }, contentDescription: text(face.locale, face.company) },
    hexBackgroundColor: face.color,
    reviewStatus: "UNDER_REVIEW",
    multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES",
    countryCode: "AZ",
  }
}

/** One member's card. */
export function googleLoyaltyObject(face: WalletCardFace, issuerId: string) {
  const words = WALLET_WORDS[face.locale]
  const modules: Array<{ id: string; header: string; body: string }> = []
  if (face.tier) modules.push({ id: "tier", header: words.tier, body: face.tier })
  if (face.next) modules.push({ id: "next", header: words.next, body: words.nextToGo(face.next.name, face.next.pointsToGo) })
  const reward = rewardLine(face)
  if (reward) modules.push({ id: "reward", header: words.reward, body: reward })
  modules.push({ id: "till", header: words.number, body: `${face.number}. ${words.showAtTill}` })
  return {
    id: googleObjectId(issuerId, face.accountId),
    classId: googleClassId(issuerId, face.organizationId),
    state: "ACTIVE",
    accountId: face.number,
    accountName: face.memberName ?? face.number,
    loyaltyPoints: { label: words.points, balance: { int: face.points } },
    barcode: { type: "QR_CODE", value: face.token, alternateText: face.number },
    hexBackgroundColor: face.color,
    textModulesData: modules,
    linksModuleData: { uris: [{ id: "card", uri: face.cardUrl, description: words.openCard }] },
  }
}

/** The «Add to Google Wallet» link for an object already written: a JWT that only names it. */
export function googleSaveUrl(config: GoogleWalletConfig, objectId: string, origins: string[], nowMs: number = Date.now()): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const claims = {
    iss: config.account.client_email,
    aud: "google",
    typ: "savetowallet",
    iat: Math.floor(nowMs / 1000),
    origins,
    payload: { loyaltyObjects: [{ id: objectId }] },
  }
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}`
  return `${SAVE_URL}${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(config.account.private_key, "base64url")}`
}

/* ─── Google's API ─────────────────────────────────────────────────── */

const tokens = new Map<string, { value: string; expiresAt: number }>()

async function accessToken(config: GoogleWalletConfig, request: typeof fetch): Promise<string> {
  const key = config.account.client_email
  const kept = tokens.get(key)
  if (kept && kept.expiresAt - Date.now() > 5 * 60_000) return kept.value
  const token = await requestServiceAccountToken(config.account, { fetch: request, scope: GOOGLE_WALLET_SCOPE })
  tokens.set(key, token)
  return token.value
}

export function forgetGoogleWalletTokens(): void {
  tokens.clear()
  classes.clear()
}

async function call(config: GoogleWalletConfig, request: typeof fetch, method: string, path: string, body: unknown): Promise<number> {
  const token = await accessToken(config, request)
  const response = await request(`${GOOGLE_WALLET_API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  })
  await response.text().catch(() => "")
  return response.status
}

/** Insert, or — when it exists — patch. Throws `google_wallet_<status>` on anything else. */
async function upsert(config: GoogleWalletConfig, request: typeof fetch, kind: "loyaltyClass" | "loyaltyObject", body: { id: string }) {
  const inserted = await call(config, request, "POST", `/${kind}`, body)
  if (inserted >= 200 && inserted < 300) return
  if (inserted !== 409) throw new Error(`google_wallet_${kind}_${inserted}`)
  const patched = await call(config, request, "PATCH", `/${kind}/${encodeURIComponent(body.id)}`, body)
  if (patched < 200 || patched >= 300) throw new Error(`google_wallet_${kind}_${patched}`)
}

/** The class each process has written, by its content — a company's class is written once per change. */
const classes = new Map<string, string>()

async function ensureClass(config: GoogleWalletConfig, face: WalletCardFace, request: typeof fetch, logoUrl: string) {
  const body = googleLoyaltyClass(face, config.issuerId, logoUrl)
  const shape = JSON.stringify(body)
  if (classes.get(body.id) === shape) return
  await upsert(config, request, "loyaltyClass", body)
  classes.set(body.id, shape)
}

/** Writes the company's class and the member's card, and gives the link that adds it. */
export async function googleAddLink(
  config: GoogleWalletConfig,
  face: WalletCardFace,
  options: { fetch?: typeof fetch; nowMs?: number; env?: Partial<Record<string, string | undefined>> } = {},
): Promise<string> {
  const request = options.fetch ?? fetch
  const env = options.env ?? process.env
  const logoUrl = googleLogoUrl(face.organizationId, env)
  if (!logoUrl) throw new Error("google_wallet_no_secret")
  await ensureClass(config, face, request, logoUrl)
  const object = googleLoyaltyObject(face, config.issuerId)
  await upsert(config, request, "loyaltyObject", object)
  return googleSaveUrl(config, object.id, [publicAppBase(env)], options.nowMs)
}

/**
 * Tells Google a card's new face. `missing` when Google has no such card (it was
 * never written) — nothing to update, and nothing wrong.
 */
export async function googleUpdateCard(
  config: GoogleWalletConfig,
  face: WalletCardFace,
  options: { fetch?: typeof fetch; env?: Partial<Record<string, string | undefined>> } = {},
): Promise<"updated" | "missing"> {
  const request = options.fetch ?? fetch
  const logoUrl = googleLogoUrl(face.organizationId, options.env ?? process.env)
  if (!logoUrl) throw new Error("google_wallet_no_secret")
  await ensureClass(config, face, request, logoUrl)
  const object = googleLoyaltyObject(face, config.issuerId)
  const status = await call(config, request, "PATCH", `/loyaltyObject/${encodeURIComponent(object.id)}`, object)
  if (status === 404) return "missing"
  if (status < 200 || status >= 300) throw new Error(`google_wallet_loyaltyObject_${status}`)
  return "updated"
}

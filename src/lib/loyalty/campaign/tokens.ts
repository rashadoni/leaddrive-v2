/**
 * Receipt campaigns — the signed names on the outside: the QR of a store
 * (`/k/win/<token>`) and the number's own session on the shopper's phone.
 * Nothing is stored for either; a finished campaign answers for itself.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { joinSecret } from "@/lib/loyalty/self-join"
import { publicAppBase } from "@/lib/loyalty/card-link"

const ID = /^[A-Za-z0-9_-]{6,64}$/
const STORE = /^[a-z0-9]{1,12}$/
/** The code of a prize stays on the phone that won it for as long as a campaign may run. */
export const PLAYER_SESSION_SECONDS = 120 * 24 * 60 * 60

const mac = (key: string, context: string, value: string) =>
  createHmac("sha256", key).update(`${context}\n${value}`).digest().subarray(0, 16).toString("base64url")

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** `storeId` null — the campaign's common QR. */
export function campaignToken(orgId: string, campaignId: string, storeId: string | null): string | null {
  const key = joinSecret()
  const store = storeId ?? "0"
  if (!key || !ID.test(orgId) || !ID.test(campaignId) || !STORE.test(store)) return null
  const value = `${orgId}.${campaignId}.${store}`
  return `${value}.${mac(key, "loyalty-campaign:v1", value)}`
}

export const campaignUrl = (token: string): string => `${publicAppBase()}/k/win/${token}`

export function readCampaignToken(token: unknown): { orgId: string; campaignId: string; storeId: string | null } | null {
  const key = joinSecret()
  if (!key || typeof token !== "string" || token.length > 200) return null
  const parts = token.split(".")
  if (parts.length !== 4 || !ID.test(parts[0]) || !ID.test(parts[1]) || !STORE.test(parts[2])) return null
  if (!sameText(mac(key, "loyalty-campaign:v1", parts.slice(0, 3).join(".")), parts[3])) return null
  return { orgId: parts[0], campaignId: parts[1], storeId: parts[2] === "0" ? null : parts[2] }
}

export function playerToken(campaignId: string, playerId: string, now: Date): string | null {
  const key = joinSecret()
  if (!key) return null
  const value = `${playerId}.${Math.floor(now.getTime() / 1000) + PLAYER_SESSION_SECONDS}`
  return `${value}.${mac(key, `loyalty-campaign-player:v1:${campaignId}`, value)}`
}

export function readPlayerToken(campaignId: string, token: unknown, now: Date): string | null {
  const key = joinSecret()
  if (!key || typeof token !== "string" || token.length > 160) return null
  const [playerId, until, signature, extra] = token.split(".")
  if (extra !== undefined || !signature || !ID.test(playerId) || !/^\d{10,11}$/.test(until)) return null
  if (!sameText(mac(key, `loyalty-campaign-player:v1:${campaignId}`, `${playerId}.${until}`), signature)) return null
  return Number(until) * 1000 > now.getTime() ? playerId : null
}

export function campaignPhoneKey(secret: string, campaignId: string, phone: string): string {
  return createHmac("sha256", secret).update(`loyalty-campaign-phone:v1:${campaignId}:${phone}`).digest("hex")
}

export function campaignCodeHash(secret: string, playerId: string, code: string): string {
  return createHmac("sha256", secret).update(`loyalty-campaign-code:v1:${playerId}:${code}`).digest("hex")
}

import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { requireAuthSecret } from "@/lib/auth-secret"
import { ACCESS_LIFETIME_MS } from "./config"

/**
 * Everything a client holds is a signature, not a stored secret: `ldm_<kind>_<body>.<hmac>`. A copy of the database
 * gives nobody access, and a forged or foreign token is refused before the database is asked. A valid signature is
 * only a name: whether the connection still stands is read from its row on every request (./connections).
 *
 * The prefix must never begin with `ld_` — that is the API keys' own, and they act as an administrator.
 */
type Kind = "client" | "code" | "access" | "refresh" | "confirm"
const PREFIX: Record<Kind, string> = { client: "ldm_i_", code: "ldm_c_", access: "ldm_a_", refresh: "ldm_r_", confirm: "ldm_y_" }

function mac(kind: Kind, body: string): string {
  return createHmac("sha256", requireAuthSecret()).update(`leaddrive-mcp-v1\0${kind}\0${body}`).digest("base64url")
}

export function signed(kind: Kind, body: string): string {
  return `${PREFIX[kind]}${body}.${mac(kind, body)}`
}

export function openSigned(kind: Kind, value: unknown): string | null {
  if (typeof value !== "string" || value.length > 4000 || !value.startsWith(PREFIX[kind])) return null
  const at = value.lastIndexOf(".")
  if (at < 0) return null
  const body = value.slice(PREFIX[kind].length, at)
  const presented = Buffer.from(value.slice(at + 1))
  const expected = Buffer.from(mac(kind, body))
  return presented.length === expected.length && timingSafeEqual(presented, expected) ? body : null
}

export const codeFor = (connectionId: string) => signed("code", connectionId)
export const openCode = (value: unknown) => openSigned("code", value)

export function accessTokenFor(connectionId: string, now: Date): string {
  return signed("access", `${connectionId}.${Math.floor((now.getTime() + ACCESS_LIFETIME_MS) / 1000)}`)
}

export function openAccessToken(value: unknown, now: Date): string | null {
  const [id, until] = openSigned("access", value)?.split(".") ?? []
  return id && Number(until) * 1000 > now.getTime() ? id : null
}

export const refreshTokenFor = (connectionId: string, generation: number) => signed("refresh", `${connectionId}.${generation}`)

export function openRefreshToken(value: unknown): { connectionId: string; generation: number } | null {
  const [connectionId, generation] = openSigned("refresh", value)?.split(".") ?? []
  return connectionId && generation ? { connectionId, generation: Number(generation) } : null
}

export function isCodeChallenge(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value)
}

/** PKCE, S256 only. */
export function verifierMatches(verifier: unknown, challenge: string): boolean {
  return typeof verifier === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(verifier)
    && createHash("sha256").update(verifier).digest("base64url") === challenge
}

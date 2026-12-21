/**
 * A Google Cloud service-account key — the JSON file Google gives for a
 * service account — and the hour's access token made from it.
 *
 * Owner, 2026-11-30: «все расходы по звонку нужно на него поставить… будем его
 * API подключать, каждый тенант отдельно». The phone line's second recognizer
 * (Speech-to-Text) and its voice (Vertex AI) take no API key of the kind an
 * organization types for Gemini: they take this file. An organization enters
 * its own in «Настройки → ИИ и расходы», and those services then run in its
 * Google Cloud project, on its bill.
 *
 * The private key never leaves the server: only the signed assertion and the
 * token Google answers with go anywhere.
 */
import { createSign } from "node:crypto"
import { z } from "zod"

/** The whole file as pasted: Google's own is about 2.4 KB. */
export const SERVICE_ACCOUNT_MAX_CHARS = 16_384

export const serviceAccountSchema = z.object({
  type: z.literal("service_account"),
  project_id: z.string().regex(/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/),
  client_email: z.string().email().max(320),
  private_key: z.string().startsWith("-----BEGIN PRIVATE KEY-----").max(8192),
})
export type GoogleServiceAccount = z.infer<typeof serviceAccountSchema>

/** The file's content, as an object or as the text of the file; null when it is not a service-account key. */
export function parseServiceAccount(raw: unknown): GoogleServiceAccount | null {
  let value = raw
  if (typeof raw === "string") {
    if (raw.length > SERVICE_ACCOUNT_MAX_CHARS) return null
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  const parsed = serviceAccountSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** What is kept of the file: the four fields the calls need, nothing Google added besides. */
export function serviceAccountSecret(account: GoogleServiceAccount): string {
  return JSON.stringify({
    type: account.type, project_id: account.project_id, client_email: account.client_email, private_key: account.private_key,
  })
}

/** Whether the file's private key can sign at all: a damaged paste fails here, before Google is asked. */
export function serviceAccountKeyUsable(account: GoogleServiceAccount): boolean {
  try {
    createSign("RSA-SHA256").update("check").sign(account.private_key)
    return true
  } catch {
    return false
  }
}

const TOKEN_URL = "https://oauth2.googleapis.com/token"

/**
 * An access token for the account, good for an hour. Throws
 * `Error("token_http_<status>")` when Google refuses the assertion (a deleted
 * or disabled key answers 400 `invalid_grant`), and whatever `fetch` throws
 * when Google cannot be reached.
 */
export async function requestServiceAccountToken(
  account: GoogleServiceAccount,
  options: { fetch?: typeof fetch; signal?: AbortSignal; nowMs?: number; scope?: string } = {},
): Promise<{ value: string; expiresAt: number }> {
  const request = options.fetch ?? fetch
  const nowMs = options.nowMs ?? Date.now()
  const now = Math.floor(nowMs / 1000)
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: account.client_email,
    scope: options.scope ?? "https://www.googleapis.com/auth/cloud-platform", aud: TOKEN_URL, iat: now, exp: now + 3600 })}`
  const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(account.private_key, "base64url")}`
  const response = await request(TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), signal: options.signal,
  })
  const json = await response.json().catch(() => null) as { access_token?: unknown; expires_in?: unknown } | null
  if (!response.ok || typeof json?.access_token !== "string") throw new Error(`token_http_${response.status}`)
  const lifetime = typeof json.expires_in === "number" && json.expires_in > 0 ? json.expires_in : 3600
  return { value: json.access_token, expiresAt: nowMs + lifetime * 1000 }
}

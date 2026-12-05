import type { StoredRecord } from "./model"

/**
 * The provider's side of a company domain: Resend's Domains API, on the platform's key.
 *
 * Creating and checking a domain needs a key with full access — a key limited to sending is refused
 * (`KEY_NOT_ALLOWED`), and the page says so rather than «something went wrong». A domain the provider
 * already holds is never taken over (`DOMAIN_TAKEN`): it may be the platform's own or another tenant's,
 * and DNS proves a domain to the account, not to us.
 *
 * Every answer is read field by field; nothing the provider sends goes to the page unread.
 */

const API = "https://api.resend.com"
/** Ireland: the closest of the provider's regions to Baku. */
export const COMPANY_MAIL_REGION = "eu-west-1"

export type ProviderFailure =
  | { ok: false; code: "NOT_CONFIGURED" }
  | { ok: false; code: "KEY_NOT_ALLOWED" }
  | { ok: false; code: "DOMAIN_TAKEN" }
  | { ok: false; code: "NOT_FOUND" }
  | { ok: false; code: "REFUSED"; message: string }
  | { ok: false; code: "UNAVAILABLE" }

export type ProviderDomain = {
  ok: true
  id: string
  /** not_started | pending | verified | failed | temporary_failure — as the provider says it. */
  status: string
  records: Omit<StoredRecord, "seen">[]
  /** Records the provider has proven, by `type name`. */
  provenRecords: string[]
}

function key(): string | null {
  return process.env.RESEND_API_KEY || null
}

/** True when this host can connect company domains at all. */
export function companyMailProviderConfigured(): boolean {
  return !!key()
}

async function call(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<{ status: number; json: unknown } | null> {
  const apiKey = key()
  if (!apiKey) return null
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${apiKey}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await res.text()
    let json: unknown = null
    try { json = text ? JSON.parse(text) : null } catch { json = null }
    return { status: res.status, json }
  } catch {
    return { status: 0, json: null }
  }
}

function failure(status: number, json: unknown): ProviderFailure {
  if (status === 0 || status >= 500 || status === 429) return { ok: false, code: "UNAVAILABLE" }
  const body = (json && typeof json === "object" ? json : {}) as { name?: unknown; message?: unknown }
  const name = typeof body.name === "string" ? body.name : ""
  const message = typeof body.message === "string" ? body.message.slice(0, 300) : ""
  if (name === "restricted_api_key" || /restricted|only send emails/i.test(message)) return { ok: false, code: "KEY_NOT_ALLOWED" }
  if (status === 401) return { ok: false, code: "KEY_NOT_ALLOWED" }
  if (status === 404) return { ok: false, code: "NOT_FOUND" }
  if (/already|registered|exists|taken/i.test(message)) return { ok: false, code: "DOMAIN_TAKEN" }
  return { ok: false, code: "REFUSED", message: message || `HTTP ${status}` }
}

function readDomain(json: unknown): ProviderDomain | null {
  if (!json || typeof json !== "object") return null
  const d = json as { id?: unknown; status?: unknown; records?: unknown }
  if (typeof d.id !== "string" || !d.id) return null
  const records: Omit<StoredRecord, "seen">[] = []
  const proven: string[] = []
  if (Array.isArray(d.records)) {
    for (const item of d.records) {
      if (!item || typeof item !== "object") continue
      const r = item as { type?: unknown; name?: unknown; value?: unknown; priority?: unknown; status?: unknown }
      const type = typeof r.type === "string" ? r.type.toUpperCase() : ""
      if ((type !== "TXT" && type !== "MX" && type !== "CNAME") || typeof r.name !== "string" || typeof r.value !== "string") continue
      // A tracking CNAME is asked only when tracking is configured; it is not ours to ask for.
      if (type === "CNAME") continue
      records.push({ type, name: r.name, value: r.value, ...(typeof r.priority === "number" ? { priority: r.priority } : {}) })
      if (r.status === "verified") proven.push(`${type} ${r.name}`)
    }
  }
  return { ok: true, id: d.id, status: typeof d.status === "string" ? d.status : "not_started", records, provenRecords: proven }
}

export async function createProviderDomain(domain: string): Promise<ProviderDomain | ProviderFailure> {
  const res = await call("POST", "/domains", { name: domain, region: COMPANY_MAIL_REGION })
  if (!res) return { ok: false, code: "NOT_CONFIGURED" }
  if (res.status < 200 || res.status >= 300) return failure(res.status, res.json)
  return readDomain(res.json) ?? { ok: false, code: "UNAVAILABLE" }
}

export async function getProviderDomain(id: string): Promise<ProviderDomain | ProviderFailure> {
  const res = await call("GET", `/domains/${encodeURIComponent(id)}`)
  if (!res) return { ok: false, code: "NOT_CONFIGURED" }
  if (res.status < 200 || res.status >= 300) return failure(res.status, res.json)
  return readDomain(res.json) ?? { ok: false, code: "UNAVAILABLE" }
}

/** Asks the provider to look at the records now; the answer comes later (`getProviderDomain`). */
export async function verifyProviderDomain(id: string): Promise<{ ok: true } | ProviderFailure> {
  const res = await call("POST", `/domains/${encodeURIComponent(id)}/verify`)
  if (!res) return { ok: false, code: "NOT_CONFIGURED" }
  if (res.status < 200 || res.status >= 300) return failure(res.status, res.json)
  return { ok: true }
}

/** Removes the domain at the provider; one already gone counts as removed. */
export async function deleteProviderDomain(id: string): Promise<{ ok: true } | ProviderFailure> {
  const res = await call("DELETE", `/domains/${encodeURIComponent(id)}`)
  if (!res) return { ok: false, code: "NOT_CONFIGURED" }
  if (res.status === 404 || (res.status >= 200 && res.status < 300)) return { ok: true }
  return failure(res.status, res.json)
}

/** A key's reach without touching anything: listing domains needs full access too. */
export async function probeProviderKey(): Promise<{ ok: true } | ProviderFailure> {
  const res = await call("GET", "/domains")
  if (!res) return { ok: false, code: "NOT_CONFIGURED" }
  if (res.status < 200 || res.status >= 300) return failure(res.status, res.json)
  return { ok: true }
}

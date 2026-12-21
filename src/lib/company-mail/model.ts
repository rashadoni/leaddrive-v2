/**
 * The company's own mail — what the page, the routes and the senders agree on.
 *
 * Owner 2026-12-05: campaigns leave «только со своей почты», connected «через домен» (mockup «Почта
 * компании» — «Давай»). An organization names an address at its own domain, adds three DNS records the
 * provider gives, and once the provider has proven them every letter of the organization leaves from that
 * address: campaigns only from it, everything else from it when it is there.
 *
 * Pure: the settings page (a client component) reads it as well as the server.
 */

/** Domains that belong to a mail service: their owner is not the company, so they can never be proven. */
export const FREE_MAIL_DOMAINS: readonly string[] = [
  "gmail.com", "googlemail.com", "mail.ru", "inbox.ru", "list.ru", "bk.ru", "internet.ru",
  "yandex.ru", "yandex.com", "yandex.az", "ya.ru", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "yahoo.com", "ymail.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com",
  "rambler.ru", "box.az", "mail.az",
]

export type AddressProblem =
  | { code: "ADDRESS_INVALID" }
  | { code: "FREE_MAIL_DOMAIN"; domain: string }
  | { code: "RESERVED_DOMAIN"; domain: string }

const LOCAL_PART = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/i
const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** The address in the form it is stored: trimmed, the domain in lower case. */
export function normalizeAddress(raw: string): { address: string; local: string; domain: string } | null {
  const value = raw.trim()
  const at = value.lastIndexOf("@")
  if (at < 1 || at !== value.indexOf("@")) return null
  const local = value.slice(0, at)
  const domain = value.slice(at + 1).toLowerCase().replace(/\.$/, "")
  if (!LOCAL_PART.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null
  if (!DOMAIN.test(domain)) return null
  return { address: `${local}@${domain}`, local, domain }
}

/** The bare domain of an address, or null. */
export function domainOf(address: string | null | undefined): string | null {
  return address ? normalizeAddress(address)?.domain ?? null : null
}

/** One domain is the other or lies under it. */
function sameOrUnder(domain: string, other: string): boolean {
  return domain === other || domain.endsWith(`.${other}`) || other.endsWith(`.${domain}`)
}

/**
 * What is wrong with an address offered as the company's sending address, or null.
 * `reserved` — the platform's own domains (its sender and its site): no tenant may claim them.
 */
export function addressProblem(raw: string, reserved: readonly string[]): AddressProblem | null {
  const parsed = normalizeAddress(raw)
  if (!parsed) return { code: "ADDRESS_INVALID" }
  if (FREE_MAIL_DOMAINS.includes(parsed.domain)) return { code: "FREE_MAIL_DOMAIN", domain: parsed.domain }
  if (reserved.some((own) => sameOrUnder(parsed.domain, own))) return { code: "RESERVED_DOMAIN", domain: parsed.domain }
  return null
}

/** The sender's name as it may stand in a From header: no quotes, no line breaks, not empty. */
export function cleanFromName(raw: string | null | undefined, fallback: string): string {
  const name = (raw ?? "").replace(/["\r\n<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100)
  return name || fallback.replace(/["\r\n<>]/g, " ").trim().slice(0, 100) || "LeadDrive"
}

/** A DNS record the provider asks for, and what was last seen of it. */
export interface StoredRecord {
  type: "TXT" | "MX" | "CNAME"
  /** The host as the provider names it: relative to the domain ("send"), or the full name. */
  name: string
  value: string
  priority?: number
  /** found — public DNS shows it (or the provider proved it); missing — looked and not there. */
  seen: "unchecked" | "found" | "missing"
}

export type CompanyMailStatus = "pending" | "verified" | "failed"

/** What the settings page shows. */
export type CompanyMailView =
  | { state: "none" }
  | {
      state: "records" | "live"
      status: CompanyMailStatus
      domain: string
      fromEmail: string
      fromName: string
      replyTo: string
      records: StoredRecord[]
      checkedAt: string | null
      verifiedAt: string | null
    }

export function companyMailView(row: {
  status: string
  domain: string
  fromEmail: string
  fromName: string
  replyTo: string
  records: unknown
  checkedAt: Date | null
  verifiedAt: Date | null
} | null): CompanyMailView {
  if (!row) return { state: "none" }
  const status = (["pending", "verified", "failed"].includes(row.status) ? row.status : "pending") as CompanyMailStatus
  return {
    state: status === "verified" ? "live" : "records",
    status,
    domain: row.domain,
    fromEmail: row.fromEmail,
    fromName: row.fromName,
    replyTo: row.replyTo,
    records: readRecords(row.records),
    checkedAt: row.checkedAt ? row.checkedAt.toISOString() : null,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
  }
}

export function readRecords(raw: unknown): StoredRecord[] {
  if (!Array.isArray(raw)) return []
  const out: StoredRecord[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const r = item as Record<string, unknown>
    const type = String(r.type ?? "").toUpperCase()
    if (type !== "TXT" && type !== "MX" && type !== "CNAME") continue
    if (typeof r.name !== "string" || typeof r.value !== "string") continue
    const seen = r.seen === "found" || r.seen === "missing" ? r.seen : "unchecked"
    out.push({
      type, name: r.name, value: r.value,
      ...(typeof r.priority === "number" ? { priority: r.priority } : {}),
      seen,
    })
  }
  return out
}

/** The full DNS name of a record of `domain`. */
export function recordHost(record: Pick<StoredRecord, "name">, domain: string): string {
  const name = record.name.toLowerCase().replace(/\.$/, "")
  if (name === "" || name === "@" || name === domain) return domain
  return name.endsWith(`.${domain}`) ? name : `${name}.${domain}`
}

/** The host as a registrar's «Host» field wants it: relative to the domain. */
export function recordShortHost(record: Pick<StoredRecord, "name">, domain: string): string {
  const host = recordHost(record, domain)
  return host === domain ? "@" : host.slice(0, -(domain.length + 1))
}

/** All three records as one block of text — «Скопировать все три», for the person who keeps the domain. */
export function recordsAsText(records: StoredRecord[], domain: string): string {
  return records
    .map((r) => [r.type, recordShortHost(r, domain), r.type === "MX" && r.priority != null ? `${r.priority} ${r.value}` : r.value].join("\t"))
    .join("\n")
}

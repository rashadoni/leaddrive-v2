import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { createNotification } from "@/lib/notifications"
import { platformSenderAddress } from "@/lib/email-sender"
import {
  addressProblem, cleanFromName, companyMailView, normalizeAddress, readRecords,
  type AddressProblem, type CompanyMailView, type StoredRecord,
} from "./model"
import {
  companyMailProviderConfigured, createProviderDomain, deleteProviderDomain, getProviderDomain, verifyProviderDomain,
  type ProviderFailure,
} from "./provider"
import { lookAtRecords } from "./dns-check"
import { COMPANY_MAIL_NOTIFICATION_ENTITY, companyMailNotificationText, type CompanyMailEvent } from "./notification"

/**
 * Connecting, checking and giving up the company's mail domain (src/lib/company-mail/model.ts says what
 * it is for). Every write is the organization's own row; the one thing shared between tenants is the
 * unique index on the domain, which is what keeps a domain one organization proved from sending for another.
 *
 * The check is two looks: public DNS, record by record, at once (what the page shows); and the provider's
 * own verification, the only word that makes the mail «connected». The provider is asked to verify only
 * when DNS already shows every record — no call while nothing is there.
 */

/** A claim that never got its records is given up after this many days, so a domain cannot be held hostage. */
export const COMPANY_MAIL_RELEASE_DAYS = 14
/** How often the schedule looks at a domain still waiting for its records. */
const PENDING_RECHECK_MS = 10 * 60_000
/** How often it looks again at a connected one, to notice a record that disappeared. */
const VERIFIED_RECHECK_MS = 24 * 60 * 60_000
/** A claim the provider never answered (a crash between the row and the call) is cleared after this. */
const UNFINISHED_CLAIM_MS = 60 * 60_000
/** Rows the schedule looks at per tick: the provider's rate limit is shared with every letter. */
const PER_TICK = 5

export type CompanyMailRefusal =
  | (AddressProblem & { status: 400 | 422 })
  | { status: 409; code: "DOMAIN_TAKEN"; domain: string }
  | { status: 409; code: "BUSY" }
  | { status: 404; code: "NOT_CONNECTED" }
  | { status: 503; code: "NOT_AVAILABLE" }
  | { status: 503; code: "KEY_NOT_ALLOWED" }
  | { status: 503; code: "PROVIDER_UNAVAILABLE" }
  | { status: 422; code: "PROVIDER_REFUSED"; message: string }
  | { status: 400; code: "REPLY_TO_INVALID" }

export type CompanyMailResult = { ok: true; view: CompanyMailView } | ({ ok: false } & CompanyMailRefusal)

/** The platform's own domains: its sender's and its site's. No tenant may claim them or anything under them. */
export function reservedMailDomains(): string[] {
  const out = new Set<string>(["leaddrivecrm.org"])
  const platform = platformSenderAddress()
  const platformDomain = platform ? normalizeAddress(platform)?.domain : null
  if (platformDomain) out.add(platformDomain)
  try {
    const host = new URL(process.env.NEXTAUTH_URL || "").hostname.toLowerCase()
    if (host && host.includes(".") && host !== "localhost") out.add(host)
  } catch { /* no site address on this host */ }
  return [...out]
}

function providerRefusal(failure: ProviderFailure): CompanyMailRefusal {
  switch (failure.code) {
    case "NOT_CONFIGURED": return { status: 503, code: "NOT_AVAILABLE" }
    case "KEY_NOT_ALLOWED": return { status: 503, code: "KEY_NOT_ALLOWED" }
    case "UNAVAILABLE": return { status: 503, code: "PROVIDER_UNAVAILABLE" }
    case "REFUSED": return { status: 422, code: "PROVIDER_REFUSED", message: failure.message }
    // Never adopt a domain the provider already holds: DNS proves it to the account, not to this tenant.
    case "DOMAIN_TAKEN": return { status: 409, code: "DOMAIN_TAKEN", domain: "" }
    case "NOT_FOUND": return { status: 503, code: "PROVIDER_UNAVAILABLE" }
  }
}

function fail(refusal: CompanyMailRefusal): CompanyMailResult {
  return { ok: false, ...refusal }
}

function uniqueTarget(error: unknown): "organization" | "domain" | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return null
  const target = JSON.stringify(error.meta?.target ?? "")
  return target.includes("organizationId") ? "organization" : "domain"
}

const ROW = {
  id: true, organizationId: true, domain: true, providerDomainId: true, fromEmail: true, fromName: true, replyTo: true,
  status: true, records: true, createdAt: true, checkedAt: true, verifiedAt: true,
} as const

async function readRow(organizationId: string) {
  return prisma.orgMailDomain.findUnique({ where: { organizationId }, select: ROW })
}

/** What the settings page shows. Call inside the organization's tenant context. */
export async function readCompanyMail(organizationId: string): Promise<CompanyMailView> {
  return companyMailView(await readRow(organizationId))
}

/**
 * Removes the organization's domain: at the provider first, then here. A provider that cannot be reached
 * keeps the row — a domain left at the provider would stay proven with nobody here to own it.
 */
async function dropRow(row: { id: string; providerDomainId: string | null }): Promise<CompanyMailRefusal | null> {
  if (row.providerDomainId) {
    const removed = await deleteProviderDomain(row.providerDomainId)
    if (!removed.ok) return providerRefusal(removed)
  }
  await prisma.orgMailDomain.deleteMany({ where: { id: row.id } })
  return null
}

/**
 * «Дальше: записи для домена». A new domain is claimed here first (the unique index decides between two
 * organizations), then created at the provider; the same domain again only renames the sender.
 */
export async function connectCompanyMail(
  organizationId: string,
  input: { fromEmail: string; fromName?: string | null; organizationName: string },
  userId: string | null,
): Promise<CompanyMailResult> {
  const problem = addressProblem(input.fromEmail, reservedMailDomains())
  if (problem) return fail({ ...problem, status: problem.code === "ADDRESS_INVALID" ? 400 : 422 })
  const parsed = normalizeAddress(input.fromEmail)!
  const fromName = cleanFromName(input.fromName, input.organizationName)
  if (!companyMailProviderConfigured()) return fail({ status: 503, code: "NOT_AVAILABLE" })

  const existing = await readRow(organizationId)
  if (existing && existing.domain === parsed.domain && existing.providerDomainId) {
    await prisma.orgMailDomain.updateMany({
      where: { id: existing.id },
      data: {
        fromEmail: parsed.address, fromName,
        // The reply address follows the sender until someone chose another one.
        ...(existing.replyTo === existing.fromEmail ? { replyTo: parsed.address } : {}),
      },
    })
    return { ok: true, view: await readCompanyMail(organizationId) }
  }
  if (existing) {
    const refused = await dropRow(existing)
    if (refused) return fail(refused)
  }

  let claimId: string
  try {
    const claim = await prisma.orgMailDomain.create({
      data: {
        organizationId, domain: parsed.domain, fromEmail: parsed.address, fromName, replyTo: parsed.address,
        status: "pending", records: [], createdBy: userId,
      },
      select: { id: true },
    })
    claimId = claim.id
  } catch (error) {
    const target = uniqueTarget(error)
    if (target === "domain") return fail({ status: 409, code: "DOMAIN_TAKEN", domain: parsed.domain })
    if (target === "organization") return fail({ status: 409, code: "BUSY" })
    throw error
  }

  const created = await createProviderDomain(parsed.domain)
  if (!created.ok) {
    await prisma.orgMailDomain.deleteMany({ where: { id: claimId } })
    const refusal = providerRefusal(created)
    return fail(refusal.code === "DOMAIN_TAKEN" ? { ...refusal, domain: parsed.domain } : refusal)
  }
  const records: StoredRecord[] = created.records.map((r) => ({ ...r, seen: "unchecked" }))
  await prisma.orgMailDomain.updateMany({
    where: { id: claimId },
    data: { providerDomainId: created.id, records: records as unknown as Prisma.InputJsonValue },
  })
  return { ok: true, view: await readCompanyMail(organizationId) }
}

type Transition = { from: string; to: string }

/**
 * One look at the domain: DNS record by record, and the provider's verdict when DNS shows them all (or,
 * for a connected domain, its plain status). Writes what it saw; says which way the status moved.
 */
async function look(
  row: NonNullable<Awaited<ReturnType<typeof readRow>>>,
  now: Date,
): Promise<{ transition: Transition | null; refusal: CompanyMailRefusal | null }> {
  if (!row.providerDomainId) return { transition: null, refusal: { status: 404, code: "NOT_CONNECTED" } }
  let records = await lookAtRecords(readRecords(row.records), row.domain)
  const allSeen = records.length > 0 && records.every((r) => r.seen === "found")

  let providerStatus: string | null = null
  if (allSeen || row.status === "verified") {
    if (allSeen && row.status !== "verified") {
      const asked = await verifyProviderDomain(row.providerDomainId)
      if (!asked.ok && asked.code !== "UNAVAILABLE") return { transition: null, refusal: providerRefusal(asked) }
    }
    const domain = await getProviderDomain(row.providerDomainId)
    if (domain.ok) {
      providerStatus = domain.status
      if (domain.provenRecords.length) {
        records = records.map((r) => (domain.provenRecords.includes(`${r.type} ${r.name}`) ? { ...r, seen: "found" } : r))
      }
    } else if (domain.code === "NOT_FOUND") {
      providerStatus = "failed"
    } else if (domain.code !== "UNAVAILABLE") {
      return { transition: null, refusal: providerRefusal(domain) }
    }
  }

  let status = row.status
  if (providerStatus === "verified") status = "verified"
  else if (row.status === "verified" && (providerStatus === "failed" || providerStatus === "temporary_failure")) status = "failed"

  // Compare-and-swap on the status read: two looks at once tell the change once.
  const written = await prisma.orgMailDomain.updateMany({
    where: { id: row.id, status: row.status },
    data: {
      records: records as unknown as Prisma.InputJsonValue,
      checkedAt: now,
      status,
      ...(status === "verified" && row.status !== "verified" ? { verifiedAt: now } : {}),
    },
  })
  return { transition: written.count === 1 && status !== row.status ? { from: row.status, to: status } : null, refusal: null }
}

/** «Проверить записи». Call inside the organization's tenant context. */
export async function checkCompanyMail(organizationId: string, now = new Date()): Promise<CompanyMailResult> {
  const row = await readRow(organizationId)
  if (!row) return fail({ status: 404, code: "NOT_CONNECTED" })
  const { refusal } = await look(row, now)
  if (refusal) return fail(refusal)
  return { ok: true, view: await readCompanyMail(organizationId) }
}

/** «Ответы клиентов приходят на» → «Сохранить». */
export async function setCompanyMailReplyTo(organizationId: string, raw: string): Promise<CompanyMailResult> {
  const parsed = normalizeAddress(raw)
  if (!parsed) return fail({ status: 400, code: "REPLY_TO_INVALID" })
  const written = await prisma.orgMailDomain.updateMany({ where: { organizationId }, data: { replyTo: parsed.address } })
  if (written.count === 0) return fail({ status: 404, code: "NOT_CONNECTED" })
  return { ok: true, view: await readCompanyMail(organizationId) }
}

/** «Отключить почту». */
export async function disconnectCompanyMail(organizationId: string): Promise<CompanyMailResult> {
  const row = await readRow(organizationId)
  if (!row) return { ok: true, view: { state: "none" } }
  const refused = await dropRow(row)
  if (refused) return fail(refused)
  return { ok: true, view: { state: "none" } }
}

async function tell(organizationId: string, event: CompanyMailEvent, row: { domain: string; fromEmail: string }, key: string): Promise<void> {
  const admins: { id: string; preferredLanguage: string | null }[] = await prisma.user.findMany({
    where: { organizationId, isActive: true, role: "admin" },
    orderBy: { id: "asc" },
    select: { id: true, preferredLanguage: true },
  })
  for (const admin of admins) {
    const words = companyMailNotificationText(admin.preferredLanguage, event, { address: row.fromEmail, domain: row.domain })
    await createNotification({
      organizationId,
      userId: admin.id,
      type: event === "verified" ? "success" : "warning",
      title: words.title,
      message: words.message,
      entityType: COMPANY_MAIL_NOTIFICATION_ENTITY,
      entityId: organizationId,
      email: true,
      idempotencyKey: `${key}:${admin.id}`,
    })
  }
}

/**
 * The schedule's part (the minute tick of `campaign-scheduled-send`): domains waiting for their records
 * are looked at every ten minutes, connected ones once a day; the administrators hear when one gets
 * connected or stops working; a claim without records for two weeks is given up.
 */
export async function runCompanyMailChecks(now = new Date()): Promise<{ looked: number; connected: number; stopped: number; released: number }> {
  const summary = { looked: 0, connected: 0, stopped: 0, released: 0 }
  if (!companyMailProviderConfigured()) return summary
  const releaseBefore = new Date(now.getTime() - COMPANY_MAIL_RELEASE_DAYS * 24 * 60 * 60_000)

  const { stale, unfinished, due } = await runWithRlsBypass(async () => ({
    stale: await prisma.orgMailDomain.findMany({
      where: { verifiedAt: null, createdAt: { lt: releaseBefore }, providerDomainId: { not: null } },
      select: ROW, take: PER_TICK,
    }),
    unfinished: await prisma.orgMailDomain.findMany({
      where: { providerDomainId: null, createdAt: { lt: new Date(now.getTime() - UNFINISHED_CLAIM_MS) } },
      select: { id: true, organizationId: true },
    }),
    due: await prisma.orgMailDomain.findMany({
      where: {
        providerDomainId: { not: null },
        OR: [
          { status: { in: ["pending", "failed"] }, OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(now.getTime() - PENDING_RECHECK_MS) } }] },
          { status: "verified", OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(now.getTime() - VERIFIED_RECHECK_MS) } }] },
        ],
      },
      orderBy: [{ checkedAt: { sort: "asc", nulls: "first" } }],
      select: ROW, take: PER_TICK,
    }),
  }))

  for (const claim of unfinished) {
    await runWithTenant(claim.organizationId, () => prisma.orgMailDomain.deleteMany({ where: { id: claim.id, providerDomainId: null } }))
  }

  for (const row of stale) {
    if (row.verifiedAt) continue
    const released = await runWithTenant(row.organizationId, async () => {
      const refused = await dropRow(row)
      if (refused) return false
      await tell(row.organizationId, "released", row, `company-mail:${row.organizationId}:released:${row.domain}:${row.createdAt.toISOString()}`)
      return true
    })
    if (released) summary.released += 1
  }

  for (const row of due) {
    if (!row.verifiedAt && row.createdAt < releaseBefore) continue
    summary.looked += 1
    await runWithTenant(row.organizationId, async () => {
      const { transition } = await look(row, now)
      if (transition?.to === "verified") {
        summary.connected += 1
        await tell(row.organizationId, "verified", row, `company-mail:${row.organizationId}:verified:${row.domain}:${now.toISOString().slice(0, 10)}`)
      } else if (transition?.from === "verified" && transition.to === "failed") {
        summary.stopped += 1
        await tell(row.organizationId, "failed", row, `company-mail:${row.organizationId}:failed:${row.domain}:${now.toISOString().slice(0, 10)}`)
      }
    }).catch((error: unknown) => {
      console.error("[company mail] check failed:", error instanceof Error ? error.message : typeof error)
    })
  }
  return summary
}

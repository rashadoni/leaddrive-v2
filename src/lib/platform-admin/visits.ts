/**
 * «Открыть CRM» of a client (owner's mock-up, 2026-12-14): one reason, and the administrator is inside —
 * as «LeadDrive dəstəyi», for thirty minutes, with a strip on every page and a line in the journal.
 *
 * The visitor is a row of the client's own `users` (`platformSupport`), inactive and without a password
 * (a database check): no list of people offers it, no password opens it. The CRM session made for a visit
 * is an ordinary administrator's of that one company, and is asked against the visit on every request
 * (lib/auth.ts), so ending the visit ends the session.
 */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { hashToken, newToken } from "./secrets"

export const VISIT_MS = 30 * 60_000
/** The way from one address to the other takes a second; the ticket lives no longer than it must. */
export const TICKET_MS = 60_000
export const PLATFORM_VISIT_PROVIDER = "platform-visit"
export const PLATFORM_VISIT_ROLE = "admin"
export const SUPPORT_NAME = "LeadDrive dəstəyi"
/** Not a bcrypt hash: no password matches it (the database check wants exactly this). */
const NO_PASSWORD = "none"

async function supportUser(organizationId: string): Promise<string> {
  const find = () => prisma.user.findFirst({ where: { organizationId, platformSupport: true }, select: { id: true } })
  const existing = await find()
  if (existing) return existing.id
  try {
    return (await prisma.user.create({
      data: {
        organizationId, name: SUPPORT_NAME, email: `support+${organizationId}@leaddrivecrm.org`,
        role: PLATFORM_VISIT_ROLE, isActive: false, passwordHash: NO_PASSWORD, platformSupport: true,
      },
      select: { id: true },
    })).id
  } catch (error) {
    const made = await find() // two windows at once: the company has one
    if (made) return made.id
    throw error
  }
}

export async function openVisit(input: { adminUserId: string; platformSessionId: string; organizationId: string; reason: string }) {
  return runWithRlsBypass(async () => {
    const company = await prisma.organization.findUnique({ where: { id: input.organizationId }, select: { id: true, name: true, isActive: true } })
    if (!company) return { ok: false as const, reason: "not_found" as const }
    if (!company.isActive) return { ok: false as const, reason: "suspended" as const }
    const supportUserId = await supportUser(company.id)
    const ticket = newToken()
    const now = new Date()
    const visit = await prisma.platformVisit.create({
      data: {
        adminUserId: input.adminUserId, platformSessionId: input.platformSessionId, organizationId: company.id, supportUserId,
        reason: input.reason, ticketHash: hashToken(ticket), createdAt: now, expiresAt: new Date(now.getTime() + VISIT_MS),
      },
      select: { id: true },
    })
    return { ok: true as const, visitId: visit.id, ticket, company: company.name }
  })
}

const standing = (now: Date) => ({
  endedAt: null,
  expiresAt: { gt: now },
  admin: { user: { role: "superadmin", isActive: true } },
  session: { endedAt: null, passkey: { revokedAt: null } },
})

/** The ticket, once. Returns whose session to open. */
export async function takeVisitTicket(ticket: unknown): Promise<{ visitId: string; userId: string } | null> {
  if (typeof ticket !== "string" || !ticket || ticket.length > 128) return null
  return runWithRlsBypass(async () => {
    const now = new Date()
    const where = { ticketHash: hashToken(ticket), ticketUsedAt: null, createdAt: { gt: new Date(now.getTime() - TICKET_MS) }, ...standing(now) }
    const visit = await prisma.platformVisit.findFirst({ where, select: { id: true, supportUserId: true } })
    if (!visit) return null
    const taken = await prisma.platformVisit.updateMany({ where: { id: visit.id, ticketUsedAt: null, endedAt: null }, data: { ticketUsedAt: now } })
    return taken.count === 1 ? { visitId: visit.id, userId: visit.supportUserId } : null
  })
}

/** Until when this visit stands for this person; null — it is over. */
export async function visitUntil(visitId: unknown, userId: string): Promise<string | null> {
  if (typeof visitId !== "string" || !visitId) return null
  const visit = await runWithRlsBypass(() => prisma.platformVisit.findFirst({
    where: { id: visitId, supportUserId: userId, ticketUsedAt: { not: null }, ...standing(new Date()) },
    select: { expiresAt: true },
  }))
  return visit?.expiresAt.toISOString() ?? null
}

export async function endVisit(visitId: string, userId: string): Promise<{ organizationId: string; adminUserId: string } | null> {
  return runWithRlsBypass(async () => {
    const ended = await prisma.platformVisit.updateMany({ where: { id: visitId, supportUserId: userId, endedAt: null }, data: { endedAt: new Date() } })
    if (ended.count !== 1) return null
    return prisma.platformVisit.findUnique({ where: { id: visitId }, select: { organizationId: true, adminUserId: true } })
  })
}

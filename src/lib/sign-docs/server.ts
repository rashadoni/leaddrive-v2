/**
 * What the routes of «İmzalar» share: who reads, whether contracts belong in
 * the list, the document's page and the organization's month.
 */
import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import type { AuthResult } from "@/lib/api-auth"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { readerHasModule } from "@/lib/org-module-check"
import { mayManageSignDocument, visibleSignDocuments, type SignReader } from "@/lib/sign-docs/access"
import { SIGNER_VIEW_SELECT, signerView, type SignerRow } from "@/lib/esign/signer-view"
import { placedSigners, readDraft, readPlaces } from "@/lib/sign-docs/places"
import { documentStatus, signerState, type SignerFacts } from "@/lib/sign-docs/view"
import type { Actor } from "@/lib/sign-docs/envelope"

export const readerOf = (auth: Pick<AuthResult, "orgId" | "userId" | "role">): SignReader => ({ orgId: auth.orgId, userId: auth.userId, role: auth.role })

export const actorOf = (req: NextRequest, auth: Pick<AuthResult, "userId">): Actor => ({
  userId: auth.userId ?? null,
  ip: req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null,
  ua: req.headers.get("user-agent") ?? null,
})

/** Contracts stand in the list only for those who can open them. */
export async function readsContracts(auth: AuthResult): Promise<boolean> {
  return checkPermission(auth.role as Role, "contracts", "read", orgRoleAccess(auth.orgId)) && (await readerHasModule(auth, "contracts"))
}

/** The first instant of the month on the organization's clock. */
export function monthStartIn(timeZone: string, now: Date): Date {
  const at = (date: Date) => {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date)
    const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value)
    return { y: get("year"), m: get("month"), utc: Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) }
  }
  const { y, m } = at(now)
  const guess = Date.UTC(y, m - 1, 1)
  // the zone's offset at that moment, read from its own wall clock
  return new Date(guess - (at(new Date(guess)).utc - guess))
}

const LINKS = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, fullName: true } },
  deal: { select: { id: true, name: true } },
} as const

/** What happened, from the append-only audit trail; `data` the screen has no words for stays there. */
const HISTORY_EVENTS = [
  "envelope_sent", "envelope_voided", "envelope_declined", "envelope_expired", "envelope_completed",
  "signer_invited", "signer_viewed", "signer_signed", "signer_declined", "signer_reminded", "signer_contact_changed", "signer_copy_sent",
]

export async function loadSignDocument(auth: AuthResult, id: string, now: Date = new Date()) {
  const reader = readerOf(auth)
  const document = await prisma.signDocument.findFirst({
    where: { AND: [{ id }, visibleSignDocuments(reader)] },
    select: {
      id: true, title: true, fileName: true, fileSize: true, pages: true, places: true, draft: true, createdBy: true, createdAt: true, updatedAt: true, batchId: true,
      ...LINKS,
      envelopes: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true, status: true, message: true, sentAt: true, completedAt: true, voidedAt: true, expiresAt: true,
          signers: { orderBy: { order: "asc" }, select: { ...SIGNER_VIEW_SELECT, userId: true, declineReason: true } },
          auditEvents: { where: { eventType: { in: HISTORY_EVENTS } }, orderBy: { createdAt: "asc" }, take: 200, select: { id: true, eventType: true, signerId: true, actorType: true, actorId: true, createdAt: true } },
        },
      },
    },
  })
  if (!document) return null
  type Signer = SignerRow & { userId: string | null; declineReason: string | null }
  type Event = { id: string; eventType: string; signerId: string | null; actorType: string; actorId: string | null; createdAt: Date }
  type Envelope = { id: string; status: string; message: string | null; sentAt: Date | null; completedAt: Date | null; voidedAt: Date | null; expiresAt: Date | null; signers: Signer[]; auditEvents: Event[] }
  const envelopes = document.envelopes as Envelope[]
  const latest = envelopes[0] ?? null
  const status = documentStatus(latest, now)
  const manage = mayManageSignDocument(reader, document)

  const userIds = [...new Set([document.createdBy, ...envelopes.flatMap((e) => e.auditEvents.filter((a) => a.actorType === "user").map((a) => a.actorId))])].filter((v): v is string => Boolean(v))
  const users: Array<{ id: string; name: string | null }> = userIds.length > 0 ? await prisma.user.findMany({ where: { organizationId: auth.orgId, id: { in: userIds } }, select: { id: true, name: true } }) : []
  const nameOf = new Map(users.map((u) => [u.id, u.name]))

  const draft = readDraft(document.draft)
  const pageCount = Array.isArray(document.pages) ? document.pages.length : 0
  const signerCount = latest && status !== "recalled" ? latest.signers.filter((s) => s.role === "signer").length : placedSigners(draft)
  return {
    id: document.id,
    title: document.title,
    fileName: document.fileName,
    fileSize: document.fileSize,
    pages: document.pages,
    places: readPlaces(document.places, pageCount, Math.max(signerCount, placedSigners(draft))) ?? [],
    draft,
    status,
    // the other copies of the sending are its sender's business, not a signer's
    batchId: manage ? document.batchId : null,
    company: document.company,
    contact: document.contact,
    deal: document.deal,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    sentBy: document.createdBy ? (nameOf.get(document.createdBy) ?? null) : null,
    may: {
      manage,
      // A recalled, refused or run-out document is prepared and sent again; what is out or signed is not edited.
      edit: manage && status !== "waiting" && status !== "signed",
      sign: status === "waiting" && Boolean(latest?.signers.some((s) => signerState(s as SignerFacts, latest, auth.userId, now) === "turn")),
    },
    envelope: latest
      ? {
          id: latest.id,
          message: latest.message,
          sentAt: latest.sentAt,
          completedAt: latest.completedAt,
          expiresAt: latest.expiresAt,
          signers: latest.signers.map((s) => ({
            ...signerView(s, now),
            declineReason: s.declineReason,
            me: Boolean(auth.userId) && s.userId === auth.userId,
            state: s.role === "signer" ? signerState(s as SignerFacts, latest, auth.userId, now) : null,
          })),
        }
      : null,
    history: envelopes
      .flatMap((envelope) =>
        envelope.auditEvents.map((event) => ({
          id: event.id,
          kind: event.eventType,
          at: event.createdAt,
          person: event.signerId ? (envelope.signers.find((s) => s.id === event.signerId)?.fullName ?? null) : null,
          by: event.actorType === "user" && event.actorId ? (nameOf.get(event.actorId) ?? null) : null,
        })),
      )
      .sort((a, b) => b.at.getTime() - a.at.getTime()),
  }
}

/** The card a document belongs to: one of the organization's own, or a refusal — an id is not a way to read one. */
export async function readLinks(
  orgId: string,
  input: { companyId?: string | null; contactId?: string | null; dealId?: string | null },
): Promise<{ companyId?: string | null; contactId?: string | null; dealId?: string | null } | null> {
  const out: { companyId?: string | null; contactId?: string | null; dealId?: string | null } = {}
  if (input.companyId !== undefined) {
    if (input.companyId && !(await prisma.company.findFirst({ where: { id: input.companyId, organizationId: orgId }, select: { id: true } }))) return null
    out.companyId = input.companyId || null
  }
  if (input.contactId !== undefined) {
    if (input.contactId && !(await prisma.contact.findFirst({ where: { id: input.contactId, organizationId: orgId }, select: { id: true } }))) return null
    out.contactId = input.contactId || null
  }
  if (input.dealId !== undefined) {
    if (input.dealId && !(await prisma.deal.findFirst({ where: { id: input.dealId, organizationId: orgId }, select: { id: true } }))) return null
    out.dealId = input.dealId || null
  }
  return out
}

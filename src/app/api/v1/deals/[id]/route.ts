import { NextResponse } from "next/server"
import { discussionFileNames, removeDiscussionFiles } from "@/lib/discussions/files"
import { prisma, logAudit } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { getFieldPermissions, filterEntityFields, filterWritableFields, filterEmbedded } from "@/lib/field-filter"
import { fireWebhooks } from "@/lib/webhooks"
import { normalizeDealRow } from "@/lib/prisma-decimal"
import { clearTaskRelations } from "@/lib/tasks/clear-task-relations"
import { updateDealCommand, DealStageValidationError, dealInclude } from "@/lib/crm-commands/deal/update-deal"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import type { Role } from "@/lib/permissions"
import { withDealEvents } from "@/lib/deals/deal-events"
import { ownFieldProblemOf } from "@/lib/custom-fields/own-fields-store"

export const GET = withRls(async (_req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  const role = session?.role || "admin"
  const { id } = await params

  try {
    const deal = await prisma.deal.findFirst({
      where: { id, organizationId: orgId },
      include: dealInclude,
    })

    if (!deal) return NextResponse.json({ error: "Deal not found" }, { status: 404 })

    // Enrich team members with user info
    // The owner too: the card shows a person, not the id stored in `assignedTo`.
    const userIds = [...new Set([...deal.teamMembers.map((m: any) => m.userId), ...(deal.assignedTo ? [deal.assignedTo] : [])])]
    const users = userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds }, organizationId: orgId },
          select: { id: true, name: true, email: true, avatar: true, role: true },
        })
      : []
    const userMap = Object.fromEntries(users.map((u: any) => [u.id, u]))

    const enrichedTeam = deal.teamMembers.map((m: any) => ({
      ...m,
      user: userMap[m.userId] || { id: m.userId, name: null, email: "", avatar: null, role: null },
    }))

    // Enrich contact info if contactId exists
    let contact = null
    if (deal.contactId) {
      contact = await prisma.contact.findFirst({
        where: { id: deal.contactId, organizationId: orgId },
        select: { id: true, fullName: true, position: true, email: true, phone: true, avatar: true, companyId: true },
      })
    }

    // Load contact roles separately
    const contactRoles = await prisma.dealContactRole.findMany({
      where: { dealId: id, deal: { organizationId: orgId } },
      orderBy: { createdAt: "asc" },
    })

    // Enrich contact roles with contact info
    const roleContactIds = contactRoles.map((r: any) => r.contactId)
    const roleContacts = roleContactIds.length > 0
      ? await prisma.contact.findMany({
          where: { id: { in: roleContactIds }, organizationId: orgId },
          select: { id: true, fullName: true, position: true, email: true, phone: true },
        })
      : []
    const roleContactMap = Object.fromEntries(roleContacts.map((c: any) => [c.id, c]))
    const enrichedRoles = contactRoles.map((r: any) => ({
      ...r,
      contact: roleContactMap[r.contactId] || { id: r.contactId, fullName: "Unknown", position: null, email: null, phone: null },
    }))

    // The embedded contact(s) carry their own field permissions: a phone hidden
    // for this role on the contact type must not leak through the deal payload
    // (pentest M-1). Filter them by the contact type's permissions.
    const contactPerms = await getFieldPermissions(orgId, role, "contact")
    const contactFiltered = filterEmbedded(contact, contactPerms, role)
    const enrichedRolesFiltered = enrichedRoles.map((r: any) => ({ ...r, contact: filterEmbedded(r.contact, contactPerms, role) }))

    const fieldPerms = await getFieldPermissions(orgId, role, "deal")
    const dealNorm = { ...normalizeDealRow(deal), teamMembers: enrichedTeam, contact: contactFiltered, contactRoles: enrichedRolesFiltered }
    const filteredDeal = filterEntityFields(dealNorm, fieldPerms, role) as Record<string, unknown>
    // Only next to an owner the reader may see (field permissions above).
    if (typeof filteredDeal.assignedTo === "string" && userMap[filteredDeal.assignedTo]?.name) {
      filteredDeal.assignedToName = userMap[filteredDeal.assignedTo].name
    }

    // «The quote has gone to the customer» — what a stage step can wait for (src/lib/deals/stage-steps.ts).
    filteredDeal.quoteSent = (await prisma.quote.count({ where: { organizationId: orgId, dealId: id, sentAt: { not: null } } })) > 0

    return NextResponse.json({ success: true, data: filteredDeal })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message?.substring(0, 300) || "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRls(async (req, { orgId, session }, { params }: { params: Promise<{ id: string }> }) => {
  const role = session?.role || "admin"
  const { id } = await params
  const body = await req.json()
  // REST keeps its historical contract: fields the role may not write are
  // dropped, not refused. The command itself is the single implementation
  // shared with voice receipts (roadmap C1.13).
  const fieldPerms = await getFieldPermissions(orgId, role, "deal")
  const filtered = filterWritableFields(body, fieldPerms, role)

  try {
    const result = await updateDealCommand(createRestActorContext({
      organizationId: orgId,
      userId: session?.userId ?? null,
      role: (session?.role as Role | undefined) ?? null,
      requestId: req.headers.get("x-request-id"),
    }), id, filtered)
    return NextResponse.json({ success: true, data: normalizeDealRow(result.entity) })
  } catch (error) {
    if (error instanceof DealStageValidationError) {
      return NextResponse.json({
        success: false,
        error: "Stage transition blocked by validation rules",
        validationErrors: error.validationErrors,
      }, { status: 422 })
    }
    if (error instanceof CrmCommandError) {
      // An own field refused by name (required, locked, wrong type): the screen
      // says it in the person's language from `ownField`.
      const ownField = ownFieldProblemOf(error)
      if (error.status === 403) {
        return NextResponse.json({ error: "Forbidden", message: error.message, ...(ownField ? { ownField } : {}) }, { status: 403 })
      }
      // A typed name while the organisation assembles names by its rule (src/lib/deals/deal-naming.ts).
      const nameByRule = error.safeDetails?.nameByRule === true
      return NextResponse.json({ error: error.message, ...(ownField ? { ownField } : {}), ...(nameByRule ? { code: "NAME_BY_RULE" } : {}) }, { status: error.status })
    }
    console.error(error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

// PATCH = partial-update alias of PUT (inline-edit consumers use PATCH verb).
// PUT already does partial updates; only fields present in the body are written.
export const PATCH = PUT

export const DELETE = withRls(async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  try {
    const existing = await prisma.deal.findFirst({ where: { id, organizationId: orgId }, select: { name: true } })
    const discussionFiles = await discussionFileNames(orgId, { deals: [id] })
    const result = await withDealEvents(prisma, orgId, [id], async (tx) => ({
      value: await tx.deal.deleteMany({ where: { id, organizationId: orgId } }),
    }))

    if (result.count === 0) return NextResponse.json({ error: "Deal not found" }, { status: 404 })
    // «Müzakirə» went with the deal (foreign key); its files are still on the disk.
    await removeDiscussionFiles(discussionFiles)
    // Null out tasks that linked to this now-deleted deal (no FK → not auto-nulled).
    await clearTaskRelations(orgId, "deal", id)
    logAudit(orgId, "delete", "deal", id, existing?.name || "")
    fireWebhooks(orgId, "deal.deleted", { id, name: existing?.name }).catch(() => {})
    return NextResponse.json({ success: true, data: { deleted: id } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

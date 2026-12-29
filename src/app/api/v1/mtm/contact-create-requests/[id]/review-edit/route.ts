import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { canManageFieldMasterData } from "@/lib/mtm/field-scope"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { changesOf, DoctorRequestEditSchema, OPEN_REQUEST_STATUSES, REQUEST_EDIT_CODES } from "@/lib/mtm/request-review-edit"

type RouteContext = { params: Promise<{ id: string }> }

/**
 * A manager corrects a new-doctor request before deciding it — the same people who may decide it (request-review-edit.ts).
 * A clinic picked from the base sets the request's clinic to it; a typed name lets the approval find or create one.
 */
export const PATCH = withRouteFieldRlsAuth<RouteContext>("write", async (req, auth, { params }) => {
  const actor = await resolveMtmRouteActor(prisma, { organizationId: auth.orgId, userId: auth.userId, webRole: auth.role, agentId: auth.agentId })
  if (!actor || !canManageFieldMasterData(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const parsed = DoctorRequestEditSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid correction", code: REQUEST_EDIT_CODES.field, field: parsed.error.issues[0]?.path[0] ?? null }, { status: 400 })
  }
  const { id } = await params
  const before = await prisma.mtmContactCreateRequest.findFirst({ where: { id, organizationId: auth.orgId } })
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (actor.scopedAgentIds !== null && !actor.scopedAgentIds.includes(before.requestedByAgentId)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  if (actor.agentId === before.requestedByAgentId) return NextResponse.json({ error: "A requester cannot review their own request", code: REQUEST_EDIT_CODES.own }, { status: 403 })
  if (!(OPEN_REQUEST_STATUSES as readonly string[]).includes(before.status)) return NextResponse.json({ error: "Request already decided", code: REQUEST_EDIT_CODES.decided }, { status: 409 })

  const { expectedUpdatedAt, clinicCustomerId, ...fields } = parsed.data
  const next: Record<string, unknown> = { ...fields }
  if (clinicCustomerId !== undefined) {
    if (clinicCustomerId === null) {
      next.requestedCustomerId = null
    } else {
      const clinic = await prisma.mtmCustomer.findFirst({
        where: { id: clinicCustomerId, organizationId: auth.orgId, deletedAt: null, objectType: { not: "DOCTOR" } },
        select: { id: true, name: true },
      })
      if (!clinic) return NextResponse.json({ error: "No such clinic", code: REQUEST_EDIT_CODES.clinic }, { status: 400 })
      next.requestedCustomerId = clinic.id
      next.clinicName = clinic.name
      // A clinic of the base stands where it stands: the agent's point for a new one no longer applies.
      next.placeLatitude = null
      next.placeLongitude = null
    }
  } else if (fields.clinicName !== undefined && fields.clinicName !== before.clinicName) {
    // A typed name is a different clinic than the one picked from the base.
    next.requestedCustomerId = null
  }
  const changes = changesOf(before as unknown as Record<string, unknown>, next)
  if (changes.length === 0) return NextResponse.json({ success: true, data: before, changes: [] })

  // Only the version the manager read is corrected: another manager's correction is not overwritten.
  const written = await prisma.mtmContactCreateRequest.updateMany({
    where: { id, organizationId: auth.orgId, updatedAt: new Date(expectedUpdatedAt), status: { in: [...OPEN_REQUEST_STATUSES] } },
    data: next,
  })
  if (written.count !== 1) return NextResponse.json({ error: "The request changed meanwhile", code: REQUEST_EDIT_CODES.stale }, { status: 409 })
  const after = await prisma.mtmContactCreateRequest.findFirst({ where: { id, organizationId: auth.orgId } })
  await writeMtmAudit({
    organizationId: auth.orgId,
    agentId: before.requestedByAgentId,
    action: "CONTACT_CREATE_REQUEST_EDITED",
    entity: "contact_create_request",
    entityId: id,
    metadataKind: "request_review_edit",
    oldData: Object.fromEntries(changes.map((change) => [change.field, change.from])),
    newData: Object.fromEntries(changes.map((change) => [change.field, change.to])),
    req,
  }).catch((error) => console.warn("[MTM/contact-create-request edit] audit failed", error))
  return NextResponse.json({ success: true, data: after, changes })
})

import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { canReviewMtmRouteRequest, resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { writeMtmAudit } from "@/lib/mtm-audit"
import { changesOf, OPEN_REQUEST_STATUSES, PlaceRequestEditSchema, REQUEST_EDIT_CODES } from "@/lib/mtm/request-review-edit"

type RouteContext = { params: Promise<{ id: string }> }

/** A manager corrects a new-institution request before deciding it — whoever may decide it (request-review-edit.ts). */
export const PATCH = withRouteFieldRlsAuth<RouteContext>("write", async (req, auth, { params }) => {
  const actor = await resolveMtmRouteActor(prisma, { organizationId: auth.orgId, userId: auth.userId, webRole: auth.role, agentId: auth.agentId })
  if (!actor) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const parsed = PlaceRequestEditSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid correction", code: REQUEST_EDIT_CODES.field, field: parsed.error.issues[0]?.path[0] ?? null }, { status: 400 })
  }
  const { id } = await params
  const before = await prisma.mtmCustomerCreateRequest.findFirst({ where: { id, organizationId: auth.orgId } })
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (actor.agentId === before.requestedByAgentId) return NextResponse.json({ error: "A requester cannot review their own request", code: REQUEST_EDIT_CODES.own }, { status: 403 })
  if (!canReviewMtmRouteRequest(actor, before.requestedByAgentId)) return NextResponse.json({ error: "Forbidden", code: "MTM_ROUTE_SCOPE_DENIED" }, { status: 403 })
  if (!(OPEN_REQUEST_STATUSES as readonly string[]).includes(before.status)) return NextResponse.json({ error: "Request already decided", code: REQUEST_EDIT_CODES.decided }, { status: 409 })

  const { expectedUpdatedAt, ...fields } = parsed.data
  const changes = changesOf(before as unknown as Record<string, unknown>, fields)
  if (changes.length === 0) return NextResponse.json({ success: true, data: before, changes: [] })
  const data = Object.fromEntries(changes.map((change) => [change.field, change.to]))
  const written = await prisma.mtmCustomerCreateRequest.updateMany({
    where: { id, organizationId: auth.orgId, updatedAt: new Date(expectedUpdatedAt), status: { in: [...OPEN_REQUEST_STATUSES] } },
    data,
  })
  if (written.count !== 1) return NextResponse.json({ error: "The request changed meanwhile", code: REQUEST_EDIT_CODES.stale }, { status: 409 })
  const after = await prisma.mtmCustomerCreateRequest.findFirst({ where: { id, organizationId: auth.orgId } })
  await writeMtmAudit({
    organizationId: auth.orgId,
    agentId: before.requestedByAgentId,
    action: "CUSTOMER_CREATE_REQUEST_EDITED",
    entity: "customer_create_request",
    entityId: id,
    metadataKind: "request_review_edit",
    oldData: Object.fromEntries(changes.map((change) => [change.field, change.from])),
    newData: Object.fromEntries(changes.map((change) => [change.field, change.to])),
    req,
  }).catch((error) => console.warn("[MTM/customer-create-request edit] audit failed", error))
  return NextResponse.json({ success: true, data: after, changes })
})

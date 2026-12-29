import type { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { canManageFieldMasterData, contactScopeForActor } from "@/lib/mtm/field-scope"
import { ContactUpdateSchema, ContactWorkplaceRequestSchema } from "@/lib/mtm-validators"
import { getMtmSettings } from "@/lib/mtm-settings"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { isValidTimezone } from "@/lib/timezone"
import { writeMtmAudit } from "@/lib/mtm-audit"
import {
  DataRequestEditSchema,
  editedContactPayload,
  editedWorkplacePayload,
  OPEN_REQUEST_STATUSES,
  REQUEST_EDIT_CODES,
  WorkplaceRequestEditSchema,
} from "@/lib/mtm/request-review-edit"

type RouteContext = { params: Promise<{ id: string }> }

const refused = (field: PropertyKey | null | undefined, error = "Invalid correction") =>
  NextResponse.json({ error, code: REQUEST_EDIT_CODES.field, field: field == null ? null : String(field) }, { status: 400 })

/**
 * A manager corrects a doctor's data or workplace request before deciding it — whoever may decide it. The corrected
 * payload is checked by the same schema the agent's request was, so the decision applies exactly what was saved.
 */
export const PATCH = withRouteFieldRlsAuth<RouteContext>("write", async (req, auth, { params }) => {
  const [actor, settings] = await Promise.all([
    resolveMtmRouteActor(prisma, { organizationId: auth.orgId, userId: auth.userId, webRole: auth.role, agentId: auth.agentId }),
    getMtmSettings(auth.orgId),
  ])
  if (!actor || !canManageFieldMasterData(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
  const asOf = new Date(`${currentDateKey(new Date(), timezone)}T00:00:00.000Z`)
  const { id } = await params
  const before = await prisma.mtmContactChangeRequest.findFirst({
    where: { id, organizationId: auth.orgId, contact: actor.role === "ADMIN" ? {} : contactScopeForActor(actor, asOf) },
  })
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (actor.agentId === before.requestedByAgentId) return NextResponse.json({ error: "A requester cannot review their own change", code: REQUEST_EDIT_CODES.own }, { status: 403 })
  if (!(OPEN_REQUEST_STATUSES as readonly string[]).includes(before.status)) return NextResponse.json({ error: "Request already decided", code: REQUEST_EDIT_CODES.decided }, { status: 409 })

  const raw = await req.json().catch(() => null)
  const payload = (before.payload ?? {}) as Record<string, unknown>
  let edited: { payload: Record<string, unknown>; changes: Array<{ field: string; from: unknown; to: unknown }> } | { refused: string }
  let expectedUpdatedAt: string
  if (before.kind === "CONTACT_UPDATE") {
    const parsed = DataRequestEditSchema.safeParse(raw)
    if (!parsed.success) return refused(parsed.error.issues[0]?.path[0], parsed.error.issues[0]?.message)
    expectedUpdatedAt = parsed.data.expectedUpdatedAt
    edited = editedContactPayload(payload, parsed.data.fields)
    if (!("refused" in edited)) {
      const checked = ContactUpdateSchema.safeParse(edited.payload)
      if (!checked.success) return refused(checked.error.issues[0]?.path[0], checked.error.issues[0]?.message)
    }
  } else if (before.kind === "WORKPLACE_UPSERT") {
    const parsed = WorkplaceRequestEditSchema.safeParse(raw)
    if (!parsed.success) return refused(parsed.error.issues[0]?.path[0], parsed.error.issues[0]?.message)
    expectedUpdatedAt = parsed.data.expectedUpdatedAt
    edited = editedWorkplacePayload(payload, parsed.data)
    if (!("refused" in edited)) {
      const checked = ContactWorkplaceRequestSchema.safeParse(edited.payload)
      if (!checked.success) return refused(checked.error.issues[0]?.path.join("."), checked.error.issues[0]?.message)
    }
  } else {
    return NextResponse.json({ error: "This kind of request is decided as it came", code: REQUEST_EDIT_CODES.kind }, { status: 409 })
  }
  if ("refused" in edited) return refused(edited.refused, "This field cannot be corrected here")
  if (edited.changes.length === 0) return NextResponse.json({ success: true, data: before, changes: [] })

  const written = await prisma.mtmContactChangeRequest.updateMany({
    where: { id, organizationId: auth.orgId, updatedAt: new Date(expectedUpdatedAt), status: { in: [...OPEN_REQUEST_STATUSES] } },
    data: { payload: edited.payload as Prisma.InputJsonValue },
  })
  if (written.count !== 1) return NextResponse.json({ error: "The request changed meanwhile", code: REQUEST_EDIT_CODES.stale }, { status: 409 })
  const after = await prisma.mtmContactChangeRequest.findFirst({ where: { id, organizationId: auth.orgId } })
  await writeMtmAudit({
    organizationId: auth.orgId,
    agentId: before.requestedByAgentId,
    action: "CONTACT_CHANGE_REQUEST_EDITED",
    entity: "contact_change_request",
    entityId: id,
    metadataKind: "request_review_edit",
    oldData: { contactId: before.contactId, ...Object.fromEntries(edited.changes.map((change) => [change.field, change.from])) },
    newData: { contactId: before.contactId, ...Object.fromEntries(edited.changes.map((change) => [change.field, change.to])) },
    req,
  }).catch((error) => console.warn("[MTM/contact-change-request edit] audit failed", error))
  return NextResponse.json({ success: true, data: after, changes: edited.changes })
})

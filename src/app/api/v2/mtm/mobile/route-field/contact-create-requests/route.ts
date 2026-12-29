import type { Prisma } from "@prisma/client"
import { z } from "zod"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { requireMobilePermission } from "@/lib/mtm/mobile-capabilities"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { getMtmSettings } from "@/lib/mtm-settings"
import { agentPermissionDeniedBody, agentPermissionEnabled } from "@/lib/mtm/agent-permissions"
import { contactRequestHash, rankContactDuplicates } from "@/lib/mtm/contact-create-request"
import { notifyContactCreateRequestReviewers } from "@/lib/mtm/contact-create-request-notify"
import { workplaceClinicWhere } from "@/lib/mtm/workplace-clinics"
import { normalizeMtmCoordinates } from "@/lib/mtm/geo-coordinates"
import { PendingDoctorRefusal, startPendingDoctor } from "@/lib/mtm/doctor-pending"

const bodySchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(128),
  displayName: z.string().trim().min(2).max(160),
  specialtyName: z.string().trim().max(160).nullable().optional(),
  phone: z.string().trim().max(64).nullable().optional(),
  clinicName: z.string().trim().min(2).max(200),
  address: z.string().trim().max(500).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  // Where the doctor works (owner 2026-12-02): a clinic of the base, or a new
  // place with its street or the agent's point. Phones before 3.12 send only
  // `clinicName` and `address`, and read as before.
  customerId: z.string().trim().min(1).max(128).nullable().optional(),
  placeLatitude: z.number().finite().gte(-90).lte(90).nullable().optional(),
  placeLongitude: z.number().finite().gte(-180).lte(180).nullable().optional(),
  requesterLatitude: z.number().finite().gte(-90).lte(90).nullable().optional(),
  requesterLongitude: z.number().finite().gte(-180).lte(180).nullable().optional(),
  // «Bu odur» (2026-12-29): the doctor of the base the agent says this is —
  // one of the similar doctors the phone showed him before sending.
  existingContactId: z.string().trim().min(1).max(128).nullable().optional(),
}).superRefine((value, ctx) => {
  for (const [lat, lng] of [["placeLatitude", "placeLongitude"], ["requesterLatitude", "requesterLongitude"]] as const) {
    if ((value[lat] == null) !== (value[lng] == null)) {
      ctx.addIssue({ code: "custom", path: [lat], message: "Latitude and longitude must be provided together" })
    }
  }
  if (value.customerId && value.placeLatitude != null) {
    ctx.addIssue({ code: "custom", path: ["placeLatitude"], message: "A clinic of the base has its own point" })
  }
})

/** The doctor a stored request lets the agent visit: the waiting one it wrote, or the doctor of the base named. */
async function doctorOfRequest(organizationId: string, request: { id: string; existingContactId: string | null; approvedContactId: string | null }) {
  const id = request.approvedContactId ?? request.existingContactId
  const doctor = await prisma.mtmContact.findFirst({
    where: { organizationId, deletedAt: null, ...(id ? { id } : { pendingRequestId: request.id }) },
    select: { id: true, displayName: true, pendingRequestId: true },
  })
  return doctor ? { id: doctor.id, displayName: doctor.displayName, waiting: Boolean(doctor.pendingRequestId) } : null
}

const duplicateSelect = { id: true, displayName: true, specialtyName: true, phone: true } as const

/**
 * The agent's own requests, newest first.
 *
 * Until now a request left the phone and vanished: the field app had no way
 * to say whether a manager had approved the doctor, asked for more or turned
 * it down, and the agent's only signal was the doctor quietly appearing in
 * their list days later — or never. Scope is the agent themselves; a request
 * belongs to whoever filed it.
 */
export const GET = withMobileRls(async (req, auth) => {
  const permission = requireMobilePermission(auth, "ROUTE_EXECUTE")
  if (permission) return permission
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor?.agentId || actor.role !== "AGENT" || actor.agentId !== auth.agentId) {
    return NextResponse.json({ error: "Forbidden", code: "MTM_ROUTE_FIELD_AGENT_REQUIRED" }, { status: 403 })
  }
  // `Number(null)` is 0, not NaN: without the explicit "absent" case a request
  // with no `limit` asked for one row.
  const limitParam = new URL(req.url).searchParams.get("limit")
  const requested = limitParam === null ? Number.NaN : Number(limitParam)
  const limit = Number.isFinite(requested) && requested >= 1 ? Math.min(50, Math.floor(requested)) : 20
  const requests = await prisma.mtmContactCreateRequest.findMany({
    where: { organizationId: auth.orgId, requestedByAgentId: actor.agentId },
    orderBy: { submittedAt: "desc" },
    take: limit,
    select: {
      id: true,
      status: true,
      displayName: true,
      specialtyName: true,
      clinicName: true,
      phone: true,
      decisionComment: true,
      submittedAt: true,
      reviewedAt: true,
      approvedContactId: true,
      approvedCustomerId: true,
      requestedCustomerId: true,
      existingContactId: true,
    },
  })
  return NextResponse.json({ success: true, data: { requests } })
}, { requiredCapability: "route-field" })

export const POST = withMobileRls(async (req, auth) => {
  const permission = requireMobilePermission(auth, "ROUTE_EXECUTE")
  if (permission) return permission
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor?.agentId || actor.role !== "AGENT" || actor.agentId !== auth.agentId) {
    return NextResponse.json({ error: "Forbidden", code: "MTM_ROUTE_FIELD_AGENT_REQUIRED" }, { status: 403 })
  }
  const agentId = actor.agentId
  // The organization may switch the request itself off ("what an agent may
  // do"). Reading the agent's earlier requests (GET) stays open.
  if (!agentPermissionEnabled(await getMtmSettings(auth.orgId), "contactCreateRequest")) {
    return NextResponse.json(agentPermissionDeniedBody("contactCreateRequest"), { status: 403 })
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request" }, { status: 400 })
  }
  const body = parsed.data
  // A clinic the agent picked from the list: any clinic of the company, as
  // the list offers them (src/lib/mtm/workplace-clinics.ts). Its own name and
  // street then stand in the request, not what the phone typed.
  let picked: { id: string; name: string; address: string | null } | null = null
  if (body.customerId) {
    picked = await prisma.mtmCustomer.findFirst({
      where: workplaceClinicWhere(auth.orgId, body.customerId),
      select: { id: true, name: true, address: true },
    })
    if (!picked) {
      return NextResponse.json({ error: "Clinic is outside the Agent scope", code: "MTM_WORKPLACE_REFERENCE_INVALID" }, { status: 400 })
    }
  }
  const place = normalizeMtmCoordinates({ latitude: body.placeLatitude ?? null, longitude: body.placeLongitude ?? null })
  const requester = normalizeMtmCoordinates({ latitude: body.requesterLatitude ?? null, longitude: body.requesterLongitude ?? null })
  const normalized = {
    displayName: body.displayName,
    specialtyName: body.specialtyName || null,
    phone: body.phone || null,
    clinicName: picked?.name ?? body.clinicName,
    address: picked ? picked.address : body.address || null,
    notes: body.notes || null,
    // Absent fields stay out of the hash, so a repeat from an older phone
    // hashes as it did before this change.
    ...(picked ? { requestedCustomerId: picked.id } : {}),
    ...(place.latitude !== null ? { placeLatitude: place.latitude, placeLongitude: place.longitude } : {}),
    ...(requester.latitude !== null ? { requesterLatitude: requester.latitude, requesterLongitude: requester.longitude } : {}),
    ...(body.existingContactId ? { existingContactId: body.existingContactId } : {}),
  }
  const requestHash = contactRequestHash(normalized)
  const existing = await prisma.mtmContactCreateRequest.findFirst({
    where: { organizationId: auth.orgId, idempotencyKey: body.idempotencyKey },
    include: { approvedContact: { select: { id: true, displayName: true } } },
  })
  if (existing) {
    if (existing.requestHash !== requestHash) {
      return NextResponse.json({ error: "Idempotency key was reused", code: "MTM_CONTACT_CREATE_IDEMPOTENCY_MISMATCH" }, { status: 409 })
    }
    return NextResponse.json({ success: true, data: { ...existing, doctor: await doctorOfRequest(auth.orgId, existing) }, idempotent: true })
  }

  const pool = await prisma.mtmContact.findMany({
    where: { organizationId: auth.orgId, deletedAt: null },
    select: duplicateSelect,
    orderBy: { updatedAt: "desc" },
    take: 5000,
  })
  const duplicates = rankContactDuplicates(normalized, pool)
  // Only a doctor the name the agent typed points to: never «any doctor of the base».
  if (body.existingContactId && !duplicates.some((match) => match.id === body.existingContactId)) {
    return NextResponse.json({ error: "The doctor named is not like the one asked for", code: "MTM_CONTACT_CREATE_MATCH_GONE" }, { status: 400 })
  }
  let created: Awaited<ReturnType<typeof prisma.mtmContactCreateRequest.create>>
  let working: Awaited<ReturnType<typeof startPendingDoctor>>
  try {
    // The request and the doctor the agent can visit now: both, or neither.
    ;({ created, working } = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const request = await tx.mtmContactCreateRequest.create({
        data: {
          organizationId: auth.orgId,
          requestedByAgentId: agentId,
          idempotencyKey: body.idempotencyKey,
          requestHash,
          ...normalized,
          duplicateSnapshot: duplicates,
        },
      })
      const started = await startPendingDoctor(tx, request)
      const stored = started.kind === "existing" && started.assignmentId
        ? await tx.mtmContactCreateRequest.update({ where: { id: request.id }, data: { pendingAssignmentId: started.assignmentId } })
        : request
      return { created: stored, working: started }
    }))
  } catch (error) {
    if (error instanceof PendingDoctorRefusal) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }
    throw error
  }
  // Whoever may decide it is told now (owner, 2026-10-20: the first request had
  // waited twelve days unseen). Not awaited, never fails the request; a repeat
  // of the same sending returned above and tells nobody twice.
  void notifyContactCreateRequestReviewers({
    organizationId: auth.orgId,
    requestId: created.id,
    requestedByAgentId: actor.agentId,
    doctorName: created.displayName,
    clinicName: created.clinicName,
  })
  return NextResponse.json({
    success: true,
    // `doctor`: the doctor the agent can visit now — new and waiting, or the doctor of the base he named.
    data: { ...created, duplicateCandidates: duplicates, doctor: { id: working.contactId, displayName: working.displayName, waiting: working.kind === "doctor" } },
  }, { status: 201 })
}, { requiredCapability: "route-field" })

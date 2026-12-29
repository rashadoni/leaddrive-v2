import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { canManageFieldMasterData } from "@/lib/mtm/field-scope"
import { haversineMeters } from "@/lib/mtm/photo-watermark/haversine"
import { describeDoctorMatches, loadContactPool, rankContactDuplicates } from "@/lib/mtm/contact-create-request"

export const GET = withRouteFieldRlsAuth("read", async (_req, auth) => {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor || !canManageFieldMasterData(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const requests = await prisma.mtmContactCreateRequest.findMany({
    where: {
      organizationId: auth.orgId,
      status: { in: ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"] },
      ...(actor.scopedAgentIds === null ? {} : { requestedByAgentId: { in: [...actor.scopedAgentIds] } }),
    },
    include: { requestedByAgent: { select: { id: true, name: true } } },
    orderBy: { submittedAt: "asc" },
    take: 200,
  })
  // Where the new doctor works, for the manager's card (owner 2026-12-02): the
  // clinic picked from the base or the new place, and how far the agent's
  // phone was from it when he sent the request.
  const pickedIds = [...new Set(requests.map((row: { requestedCustomerId: string | null }) => row.requestedCustomerId).filter(Boolean))] as string[]
  const picked: Array<{ id: string; name: string; address: string | null; latitude: number | null; longitude: number | null }> = pickedIds.length
    ? await prisma.mtmCustomer.findMany({
        where: { organizationId: auth.orgId, id: { in: pickedIds } },
        select: { id: true, name: true, address: true, latitude: true, longitude: true },
      })
    : []
  const pickedById = new Map(picked.map((row) => [row.id, row]))
  const withPlace = requests.map((row: {
    requestedCustomerId: string | null
    clinicName: string
    address: string | null
    placeLatitude: number | null
    placeLongitude: number | null
    requesterLatitude: number | null
    requesterLongitude: number | null
  }) => {
    const base = row.requestedCustomerId ? pickedById.get(row.requestedCustomerId) ?? null : null
    const place = {
      name: base?.name ?? row.clinicName,
      address: base ? base.address : row.address,
      latitude: base ? base.latitude : row.placeLatitude,
      longitude: base ? base.longitude : row.placeLongitude,
      isNew: !base,
    }
    const requesterToPlaceMeters = row.requesterLatitude != null && row.requesterLongitude != null && place.latitude != null && place.longitude != null
      ? Math.round(haversineMeters({ latitude: row.requesterLatitude, longitude: row.requesterLongitude }, { latitude: place.latitude, longitude: place.longitude }))
      : null
    return { ...row, place, requesterToPlaceMeters }
  })
  // The doctors of the base each request may be about, as the base is now —
  // not the snapshot taken when the agent sent it: the doctor may have been
  // added since (another request approved, an import), and approval would then
  // be refused without the card saying why.
  const pool = withPlace.length ? await loadContactPool(prisma as never, auth.orgId) : []
  const withMatches = await Promise.all(withPlace.map(async (row: { id: string; displayName: string; phone: string | null }) => ({
    ...row,
    // The matches help the manager decide; failing to read them never hides the queue. The doctor
    // this request already wrote (2026-12-29) is not a doctor of the base it may be about.
    matches: await describeDoctorMatches(
      prisma as never,
      auth.orgId,
      rankContactDuplicates(row, pool.filter((contact) => contact.pendingRequestId !== row.id)),
    ).catch(() => []),
  })))
  return NextResponse.json({ success: true, data: { requests: withMatches } })
})

import type { Prisma } from "@prisma/client"
import { activeFieldAssignmentWindow } from "@/lib/mtm/field-scope"
import { validateMtmMobileRouteTargetEligibility } from "@/lib/mtm/route-targets"

/**
 * A doctor who works in two clinics: the agent decides on the spot where he
 * is (owner, 2026-11-13: «чтоб агент сам уже принимал решение где находится
 * врач»).
 *
 * The route stop keeps the clinic it was planned at — a published route is
 * the plan a manager approved, and a check-in queued offline cannot wait for
 * a route edit. The VISIT carries the clinic where it happened: the check-in
 * names the stop (`routePointId`), the doctor (`contactId`) and the other
 * clinic (`customerId`). Check-out marks the stop by its id, plan/fact keys a
 * doctor stop by the doctor, so «planned at A, visited at B» counts once and
 * reads honestly.
 *
 * The other clinic is accepted only by the rule the planner offers and saves
 * a doctor stop with (`validateMtmMobileRouteTargetEligibility`): an active
 * workplace of this doctor on that day, and the doctor given to this agent —
 * directly, or through that very clinic. Never «any workplace»: a doctor the
 * agent reaches only through clinic A is not his to visit at clinic B.
 */

/** Which stop a check-in addresses. With the stop's id and its doctor named,
 * the clinic is left out of the lookup — it is checked by
 * `doctorVisitPlace`; otherwise the clinic stays part of the address, as before. */
export function routePointCheckInWhere(input: {
  routePointId?: string | null
  routeId?: string | null
  customerId: string
  contactId?: string | null
}): Prisma.MtmRoutePointWhereInput {
  const byDoctorStop = Boolean(input.routePointId) && typeof input.contactId === "string" && input.contactId.length > 0
  return {
    ...(input.routePointId ? { id: input.routePointId } : {}),
    ...(input.routeId ? { routeId: input.routeId } : {}),
    ...(byDoctorStop ? {} : { customerId: input.customerId }),
    ...(input.contactId !== undefined ? { contactId: input.contactId } : {}),
  }
}

export type DoctorVisitPlace =
  | { ok: true; customerId: string; otherClinic: boolean; pendingPlace?: boolean }
  | { ok: false }

const OPEN_REQUEST = ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"] as const

/**
 * The doctor moved (2026-12-29, Zeytun via the owner: «чтоб и работа не
 * останавливалась»): the place an agent named in his own waiting «İş yerini
 * dəyiş» request — a clinic of the base — is where he may visit that doctor
 * already, before the manager approves the move. The doctor's workplaces do
 * not change: nobody else sees the new place until it is approved.
 */
export async function pendingWorkplaceClinics(
  client: Pick<Prisma.TransactionClient, "mtmContactChangeRequest">,
  input: { organizationId: string; agentId: string; contactIds: readonly string[] },
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>()
  if (input.contactIds.length === 0) return result
  const rows: Array<{ contactId: string; payload: unknown }> = await client.mtmContactChangeRequest.findMany({
    where: {
      organizationId: input.organizationId,
      requestedByAgentId: input.agentId,
      contactId: { in: [...new Set(input.contactIds)] },
      kind: "WORKPLACE_UPSERT",
      status: { in: [...OPEN_REQUEST] },
    },
    select: { contactId: true, payload: true },
  })
  for (const row of rows) {
    const customerId = (row.payload as { customerId?: unknown } | null)?.customerId
    if (typeof customerId !== "string" || !customerId) continue
    result.set(row.contactId, [...(result.get(row.contactId) ?? []), customerId])
  }
  return result
}

/**
 * Where a check-in at a route stop is recorded: the stop's own clinic, or —
 * for a doctor stop only — another clinic of the same doctor that this agent
 * may visit him at on `at`.
 */
export async function doctorVisitPlace(
  client: Pick<Prisma.TransactionClient, "mtmCustomer" | "mtmContact" | "mtmContactChangeRequest">,
  input: {
    organizationId: string
    agentId: string
    point: { customerId: string; contactId: string | null }
    requestedCustomerId: string
    requestedContactId?: string | null
    at: Date
  },
): Promise<DoctorVisitPlace> {
  if (input.requestedCustomerId === input.point.customerId) {
    return { ok: true, customerId: input.point.customerId, otherClinic: false }
  }
  if (!input.point.contactId || input.requestedContactId !== input.point.contactId) return { ok: false }
  const eligibility = await validateMtmMobileRouteTargetEligibility(client, {
    organizationId: input.organizationId,
    primaryAgentId: input.agentId,
    routeDate: input.at,
    points: [{ customerId: input.requestedCustomerId, contactId: input.point.contactId }],
  })
  if (eligibility.ok) return { ok: true, customerId: input.requestedCustomerId, otherClinic: true }
  // The doctor's new place named by this agent's own waiting request: the stop is his, the doctor on it.
  const pending = await pendingWorkplaceClinics(client, { organizationId: input.organizationId, agentId: input.agentId, contactIds: [input.point.contactId] })
  if (!(pending.get(input.point.contactId) ?? []).includes(input.requestedCustomerId)) return { ok: false }
  const clinic = await client.mtmCustomer.findFirst({
    where: { id: input.requestedCustomerId, organizationId: input.organizationId, status: "ACTIVE", deletedAt: null, objectType: { not: "DOCTOR" } },
    select: { id: true },
  })
  return clinic ? { ok: true, customerId: clinic.id, otherClinic: true, pendingPlace: true } : { ok: false }
}

export type DoctorOtherClinic = {
  id: string
  name: string
  address: string | null
  city: string | null
  latitude: number | null
  longitude: number | null
  geofenceRadius: number | null
}

/**
 * For each doctor stop: the doctor's OTHER clinics where `agentId` may visit
 * him on `date` — exactly the places `doctorVisitPlace` would accept, so the
 * phone can tell, offline, that the agent stands in one of them. One query for
 * the whole route.
 */
export async function doctorOtherClinics(
  client: Pick<Prisma.TransactionClient, "mtmContactWorkplace" | "mtmContactChangeRequest" | "mtmCustomer">,
  input: {
    organizationId: string
    agentId: string
    date: Date
    points: ReadonlyArray<{ id: string; customerId: string; contactId: string | null }>
  },
): Promise<Map<string, DoctorOtherClinic[]>> {
  const doctorPoints = input.points.filter((point): point is typeof point & { contactId: string } => Boolean(point.contactId))
  const result = new Map<string, DoctorOtherClinic[]>()
  if (doctorPoints.length === 0) return result
  const assignment = { agentId: input.agentId, ...activeFieldAssignmentWindow(input.date) }
  const rows: Array<{ contactId: string; customer: DoctorOtherClinic }> = await client.mtmContactWorkplace.findMany({
    where: {
      organizationId: input.organizationId,
      contactId: { in: [...new Set(doctorPoints.map((point) => point.contactId))] },
      deletedAt: null,
      AND: [
        { OR: [{ startedOn: null }, { startedOn: { lte: input.date } }] },
        { OR: [{ endedOn: null }, { endedOn: { gt: input.date } }] },
        {
          // The doctor is this agent's, or this clinic is (route-targets.ts).
          OR: [
            { contact: { agentAssignments: { some: assignment } } },
            { customer: { agentAssignments: { some: assignment } } },
          ],
        },
      ],
      contact: { organizationId: input.organizationId, type: "DOCTOR", status: "ACTIVE", deletedAt: null },
      customer: { organizationId: input.organizationId, status: "ACTIVE", deletedAt: null },
    },
    orderBy: [{ isPrimary: "desc" }, { startedOn: "desc" }, { id: "asc" }],
    select: {
      contactId: true,
      customer: { select: { id: true, name: true, address: true, city: true, latitude: true, longitude: true, geofenceRadius: true } },
    },
  })
  // And the new place this agent named for the doctor in his own waiting request (2026-12-29).
  const pending = await pendingWorkplaceClinics(client, {
    organizationId: input.organizationId,
    agentId: input.agentId,
    contactIds: doctorPoints.map((point) => point.contactId),
  })
  const pendingIds = [...new Set([...pending.values()].flat())]
  const pendingClinics: DoctorOtherClinic[] = pendingIds.length
    ? await client.mtmCustomer.findMany({
        where: { organizationId: input.organizationId, id: { in: pendingIds }, status: "ACTIVE", deletedAt: null, objectType: { not: "DOCTOR" } },
        select: { id: true, name: true, address: true, city: true, latitude: true, longitude: true, geofenceRadius: true },
      })
    : []
  for (const [contactId, customerIds] of pending) {
    for (const clinic of pendingClinics) {
      if (customerIds.includes(clinic.id)) rows.push({ contactId, customer: clinic })
    }
  }
  for (const point of doctorPoints) {
    const seen = new Set<string>([point.customerId])
    const clinics: DoctorOtherClinic[] = []
    for (const row of rows) {
      if (row.contactId !== point.contactId || seen.has(row.customer.id)) continue
      seen.add(row.customer.id)
      clinics.push({
        ...row.customer,
        latitude: row.customer.latitude == null ? null : Number(row.customer.latitude),
        longitude: row.customer.longitude == null ? null : Number(row.customer.longitude),
      })
    }
    if (clinics.length > 0) result.set(point.id, clinics)
  }
  return result
}

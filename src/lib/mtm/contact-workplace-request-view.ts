import { ContactWorkplaceRequestSchema } from "@/lib/mtm-validators"
import { haversineMeters } from "@/lib/mtm/photo-watermark/haversine"

/**
 * What the manager's «Təsdiqlər» card shows of a doctor's workplace request
 * (owner 2026-12-02, mockup approved): where the doctor was, where he goes —
 * a clinic of the base or a new place — and how far the agent's phone stood
 * from the new place when he sent it. Read-only; the decision applies the
 * request (contact-change-requests/[id]/decision).
 */

export type WorkplacePlaceView = {
  name: string
  address: string | null
  latitude: number | null
  longitude: number | null
  isNew: boolean
}

export type WorkplaceRequestView = {
  to: WorkplacePlaceView | null
  from: WorkplacePlaceView | null
  requester: { latitude: number; longitude: number; accuracy: number | null } | null
  requesterToNewMeters: number | null
}

type PlaceRow = { name: string; address: string | null; latitude: number | null; longitude: number | null }

interface ViewClient {
  mtmCustomer: { findMany(args: unknown): Promise<Array<PlaceRow & { id: string }>> }
  mtmContactWorkplace: { findMany(args: unknown): Promise<Array<{ id: string; customer: PlaceRow }>> }
}

function place(row: PlaceRow | null | undefined, isNew: boolean): WorkplacePlaceView | null {
  if (!row) return null
  return { name: row.name, address: row.address ?? null, latitude: row.latitude ?? null, longitude: row.longitude ?? null, isNew }
}

/** Views for the workplace requests among `rows`, by request id; other kinds are skipped. */
export async function workplaceRequestViews(
  client: ViewClient,
  organizationId: string,
  rows: ReadonlyArray<{ id: string; kind: string; payload: unknown }>,
): Promise<Map<string, WorkplaceRequestView>> {
  const parsed = rows
    .filter((row) => row.kind === "WORKPLACE_UPSERT")
    .map((row) => ({ id: row.id, payload: ContactWorkplaceRequestSchema.safeParse(row.payload) }))
    .filter((row) => row.payload.success)
    .map((row) => ({ id: row.id, payload: row.payload.data! }))
  if (parsed.length === 0) return new Map()
  const customerIds = [...new Set(parsed.map((row) => row.payload.customerId).filter((id): id is string => Boolean(id)))]
  const endIds = [...new Set(parsed.map((row) => row.payload.endWorkplaceId).filter((id): id is string => Boolean(id)))]
  const [customers, ending] = await Promise.all([
    customerIds.length
      ? client.mtmCustomer.findMany({
          where: { organizationId, id: { in: customerIds } },
          select: { id: true, name: true, address: true, latitude: true, longitude: true },
        })
      : Promise.resolve([]),
    endIds.length
      ? client.mtmContactWorkplace.findMany({
          where: { organizationId, id: { in: endIds } },
          select: { id: true, customer: { select: { name: true, address: true, latitude: true, longitude: true } } },
        })
      : Promise.resolve([]),
  ])
  const customerById = new Map(customers.map((row) => [row.id, row]))
  const endingById = new Map(ending.map((row) => [row.id, row.customer]))
  const views = new Map<string, WorkplaceRequestView>()
  for (const { id, payload } of parsed) {
    const to = payload.newPlace
      ? place({
          name: payload.newPlace.name,
          address: payload.newPlace.address ?? null,
          latitude: payload.newPlace.latitude ?? null,
          longitude: payload.newPlace.longitude ?? null,
        }, true)
      : place(payload.customerId ? customerById.get(payload.customerId) : null, false)
    const requester = payload.requesterPoint
      ? { latitude: payload.requesterPoint.latitude, longitude: payload.requesterPoint.longitude, accuracy: payload.requesterPoint.accuracy ?? null }
      : null
    const requesterToNewMeters = requester && to?.latitude != null && to.longitude != null
      ? Math.round(haversineMeters(requester, { latitude: to.latitude, longitude: to.longitude }))
      : null
    views.set(id, {
      to,
      from: place(payload.endWorkplaceId ? endingById.get(payload.endWorkplaceId) : null, false),
      requester,
      requesterToNewMeters,
    })
  }
  return views
}

import type { Prisma } from "@prisma/client"
import type { MtmRouteActor } from "@/lib/mtm/route-permissions"
import { canManageFieldMasterData } from "@/lib/mtm/field-scope"
import { workplaceRequestViews, type WorkplaceRequestView } from "@/lib/mtm/contact-workplace-request-view"
import { CONTACT_TEXT_FIELDS } from "@/lib/mtm/request-review-edit"

/**
 * «Sorğular» (owner 2026-12-28, mock `docs/mockups/mtm-requests`): everything
 * agents send for a manager to decide, in one list — a new doctor, a doctor's
 * workplace or data, a new place, a place's pin, its hours, a route change.
 * Before this the six kinds stood in four places (a banner over «Müştərilər»,
 * a hidden tab on «Marşrutlar», each doctor's card) with no search at all.
 *
 * The list only reads. Each kind is still decided by its own route, with its
 * own checks; this file decides what a manager sees and in which words the
 * screen can name it (structured fields, not sentences — the screen speaks
 * az/ru/en).
 */

/** The values a manager may correct in an open doctor-data or workplace request, as text. */
function editableChange(row: { kind: string; status: string; payload: unknown; updatedAt?: Date | null }): AgentRequestRow["edit"] | null {
  if (!(OPEN_STATUSES as readonly string[]).includes(row.status) || !row.updatedAt) return null
  const payload = row.payload && typeof row.payload === "object" ? row.payload as Record<string, unknown> : {}
  const asText = (value: unknown) => (typeof value === "string" ? value : value === null || value === undefined ? null : String(value))
  if (row.kind === "CONTACT_UPDATE") {
    const values = Object.fromEntries((CONTACT_TEXT_FIELDS as readonly string[]).filter((field) => field in payload).map((field) => [field, asText(payload[field])]))
    return Object.keys(values).length ? { updatedAt: row.updatedAt.toISOString(), values, newPlace: false } : null
  }
  if (row.kind === "WORKPLACE_UPSERT") {
    const place = payload.newPlace && typeof payload.newPlace === "object" ? payload.newPlace as Record<string, unknown> : null
    return {
      updatedAt: row.updatedAt.toISOString(),
      newPlace: Boolean(place),
      values: {
        jobTitle: asText(payload.jobTitle), department: asText(payload.department), room: asText(payload.room), phone: asText(payload.phone),
        ...(place ? { placeName: asText(place.name), placeAddress: asText(place.address) } : {}),
      },
    }
  }
  return null
}

export const AGENT_REQUEST_KINDS = ["doctor", "workplace", "data", "place", "location", "hours", "route"] as const
export type AgentRequestKind = (typeof AGENT_REQUEST_KINDS)[number]

export const OPEN_STATUSES = ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"] as const
export const DECIDED_STATUSES = ["APPROVED", "REJECTED", "CANCELLED"] as const

export type AgentRequestRow = {
  id: string
  kind: AgentRequestKind
  /** Which queue decides it — the screen opens that queue's card. */
  source: "contact-create" | "contact-change" | "customer-create" | "customer-location" | "customer-hours" | "route-change"
  /** The finer kind: CONTACT_UPDATE, WORKPLACE_END, ADD_STOP… */
  subkind: string | null
  /** The doctor, the place or the route the request is about. */
  subject: string
  specialty: string | null
  /** A clinic named by the request, or the place of the doctor. */
  place: string | null
  from: string | null
  to: string | null
  /** Fields a doctor-data request changes. */
  fields: string[]
  routeDate: string | null
  note: string | null
  contactId: string | null
  customerId: string | null
  routeId: string | null
  agent: { id: string; name: string }
  submittedAt: string
  status: string
  reviewedAt: string | null
  decisionComment: string | null
  /**
   * What a manager may correct before deciding a doctor's data or workplace request (Zeytun 2026-12-29), with the
   * version the correction is checked against. Only on open requests of those two kinds.
   */
  edit?: { updatedAt: string; values: Record<string, string | null>; newPlace: boolean }
  /**
   * A new-doctor request that waits: the doctor already works (2026-12-29) — how many
   * visits the agent made to him so far, and whether he is a doctor of the base the agent named.
   */
  working?: { visits: number; existing: boolean; newPlace?: boolean }
}

export type AgentRequestFilters = {
  status: "open" | "decided"
  kind?: AgentRequestKind | null
  agentId?: string | null
  q?: string | null
  /** Decided requests of the last N days. */
  days?: number
  /** The agent's own requests only («Sorğularım»): a route change counts when he sent it, not when it is on his route. */
  ownOnly?: boolean
}

export type AgentRequestPage = {
  rows: AgentRequestRow[]
  /** Waiting requests per kind (and in all), under the agent and search filters. */
  counts: Record<AgentRequestKind | "all", number>
  /** Everyone who sent something that this reader may see, for the agent filter. */
  agents: Array<{ id: string; name: string }>
}

const TAKE = 300

/** Lower case, the Azerbaijani letters read as the plain ones. */
export function foldRequestText(value: string): string {
  return value.toLocaleLowerCase("tr").replace(/i̇/g, "i").replace(/ı/g, "i").replace(/ə/g, "e").replace(/ö/g, "o")
    .replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
}

/** Who may open the list: the people who decide requests (administrator, manager, supervisor). */
export function mayReviewAgentRequests(actor: MtmRouteActor | null): actor is MtmRouteActor {
  return Boolean(actor && canManageFieldMasterData(actor))
}

function contactChangeKind(kind: string): AgentRequestKind {
  return kind === "WORKPLACE_UPSERT" || kind === "WORKPLACE_END" ? "workplace" : "data"
}

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null)

/** The fields a doctor-data request would change, as the payload names them. */
function changedFields(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return []
  return Object.keys(payload as Record<string, unknown>)
    .filter((key) => !["expectedContactUpdatedAt", "reason"].includes(key))
    .slice(0, 8)
}

export function matchesRequestSearch(row: AgentRequestRow, q: string | null | undefined): boolean {
  const needle = foldRequestText((q ?? "").trim())
  if (!needle) return true
  const hay = foldRequestText([row.subject, row.agent.name, row.specialty, row.place, row.from, row.to, row.note].filter(Boolean).join(" "))
  return needle.split(/\s+/).every((word) => hay.includes(word))
}

type Client = Prisma.TransactionClient

/**
 * Every request agents of the reader's line sent: waiting ones, or the ones
 * decided in the last `days` days. The agent and search filters narrow both
 * the list and the counts; the kind narrows the list only — the tiles keep
 * their numbers so another kind is one press away.
 */
export async function loadAgentRequests(
  client: Client,
  organizationId: string,
  actor: MtmRouteActor,
  filters: AgentRequestFilters,
  now = new Date(),
): Promise<AgentRequestPage> {
  const scoped = actor.scopedAgentIds === null ? null : [...actor.scopedAgentIds]
  const byAgent = () => (scoped ? { requestedByAgentId: { in: scoped } } : {})
  const since = new Date(now.getTime() - Math.max(1, Math.min(filters.days ?? 30, 365)) * 86_400_000)

  const read = async (statuses: readonly string[], decided: boolean) => {
    const status = { in: [...statuses] } as never
    const when = decided ? { reviewedAt: { gte: since } } : {}
    const agent = { select: { id: true, name: true } } as const
    const [doctors, changes, places, pins, hours, routes] = await Promise.all([
      client.mtmContactCreateRequest.findMany({
        where: { organizationId, status, ...when, ...byAgent() },
        select: { id: true, displayName: true, specialtyName: true, clinicName: true, status: true, submittedAt: true, reviewedAt: true, decisionComment: true, approvedContactId: true, existingContactId: true, requestedByAgent: agent },
        orderBy: { submittedAt: "desc" },
        take: TAKE,
      }),
      client.mtmContactChangeRequest.findMany({
        where: { organizationId, status, ...when, ...byAgent() },
        select: { id: true, kind: true, payload: true, reason: true, status: true, submittedAt: true, updatedAt: true, reviewedAt: true, decisionComment: true, contact: { select: { id: true, displayName: true, specialtyName: true } }, requestedByAgent: agent },
        orderBy: { submittedAt: "desc" },
        take: TAKE,
      }),
      client.mtmCustomerCreateRequest.findMany({
        where: { organizationId, status, ...when, ...byAgent() },
        select: { id: true, name: true, objectType: true, address: true, city: true, reason: true, status: true, submittedAt: true, updatedAt: true, reviewedAt: true, decisionComment: true, approvedCustomerId: true, requestedByAgent: agent },
        orderBy: { updatedAt: "desc" },
        take: TAKE,
      }),
      client.mtmCustomerLocationRequest.findMany({
        where: { organizationId, status, ...when, ...byAgent() },
        select: { id: true, comment: true, status: true, submittedAt: true, reviewedAt: true, decisionComment: true, customer: { select: { id: true, name: true } }, requestedByAgent: agent },
        orderBy: { submittedAt: "desc" },
        take: TAKE,
      }),
      client.mtmCustomerHoursRequest.findMany({
        where: { organizationId, status, ...when, ...byAgent() },
        select: { id: true, comment: true, status: true, submittedAt: true, reviewedAt: true, decisionComment: true, customer: { select: { id: true, name: true } }, requestedByAgent: agent },
        orderBy: { submittedAt: "desc" },
        take: TAKE,
      }),
      client.mtmRouteChangeRequest.findMany({
        where: {
          organizationId,
          status,
          ...when,
          // A route change is the manager's when the agent is his or the route is; the agent's own list holds what he sent.
          ...(filters.ownOnly ? byAgent() : scoped ? { OR: [{ requestedByAgentId: { in: scoped } }, { route: { agentId: { in: scoped } } }] } : {}),
        },
        select: { id: true, changeType: true, reason: true, status: true, submittedAt: true, reviewedAt: true, decisionComment: true, route: { select: { id: true, name: true, date: true } }, routePoint: { select: { customer: { select: { name: true } } } }, requestedByAgent: agent },
        orderBy: { submittedAt: "desc" },
        take: TAKE,
      }),
    ])

    // The doctor each waiting request already wrote, and the visits made to him since it was sent.
    const waitingDoctors = decided ? [] : await client.mtmContact.findMany({
      where: { organizationId, pendingRequestId: { in: doctors.map((row) => row.id) }, deletedAt: null },
      select: { id: true, pendingRequestId: true },
    })
    const doctorOf = new Map<string, string>(waitingDoctors.map((row) => [row.pendingRequestId as string, row.id]))
    for (const row of doctors) if (!decided && row.existingContactId) doctorOf.set(row.id, row.existingContactId)
    const visitCounts = new Map<string, number>()
    if (doctorOf.size) {
      const sentAt = new Map(doctors.map((row) => [row.id, row.submittedAt]))
      const visits = await client.mtmVisit.findMany({
        where: { organizationId, deletedAt: null, contactId: { in: [...new Set(doctorOf.values())] } },
        select: { contactId: true, agentId: true, checkInAt: true },
        take: 2000,
      })
      for (const [requestId, contactId] of doctorOf) {
        const from = sentAt.get(requestId)
        const agentId = doctors.find((row) => row.id === requestId)?.requestedByAgent.id
        visitCounts.set(requestId, visits.filter((visit) => visit.contactId === contactId && visit.agentId === agentId && (!from || visit.checkInAt >= from)).length)
      }
    }

    // A waiting move to a clinic of the base: the agent visits the doctor there already (doctor-visit-place.ts) — how often.
    const moves = decided ? [] : changes.flatMap((row) => {
      const customerId = row.kind === "WORKPLACE_UPSERT" ? (row.payload as { customerId?: unknown } | null)?.customerId : null
      return typeof customerId === "string" && customerId ? [{ id: row.id, contactId: row.contact.id, customerId, agentId: row.requestedByAgent.id, since: row.submittedAt }] : []
    })
    const placeVisits = new Map<string, number>()
    if (moves.length) {
      const visits = await client.mtmVisit.findMany({
        where: { organizationId, deletedAt: null, contactId: { in: [...new Set(moves.map((move) => move.contactId))] }, customerId: { in: [...new Set(moves.map((move) => move.customerId))] } },
        select: { contactId: true, customerId: true, agentId: true, checkInAt: true },
        take: 2000,
      })
      for (const move of moves) {
        placeVisits.set(move.id, visits.filter((visit) => visit.contactId === move.contactId && visit.customerId === move.customerId && visit.agentId === move.agentId && visit.checkInAt >= move.since).length)
      }
    }

    const views: Map<string, WorkplaceRequestView> = await workplaceRequestViews(client as never, organizationId, changes as never)
      .catch(() => new Map())

    const base = (row: { id: string; status: string; reviewedAt: Date | null; decisionComment: string | null; requestedByAgent: { id: string; name: string } }) => ({
      id: row.id,
      status: row.status,
      reviewedAt: iso(row.reviewedAt),
      decisionComment: row.decisionComment,
      agent: row.requestedByAgent,
      specialty: null as string | null,
      place: null as string | null,
      from: null as string | null,
      to: null as string | null,
      fields: [] as string[],
      routeDate: null as string | null,
      note: null as string | null,
      contactId: null as string | null,
      customerId: null as string | null,
      routeId: null as string | null,
      subkind: null as string | null,
    })

    const rows: AgentRequestRow[] = [
      ...doctors.map((row) => ({
        ...base(row), kind: "doctor" as const, source: "contact-create" as const,
        subject: row.displayName, specialty: row.specialtyName, place: row.clinicName,
        contactId: row.approvedContactId ?? doctorOf.get(row.id) ?? null, submittedAt: row.submittedAt.toISOString(),
        ...(doctorOf.has(row.id) ? { working: { visits: visitCounts.get(row.id) ?? 0, existing: Boolean(row.existingContactId) } } : {}),
      })),
      ...changes.map((row) => {
        const view = views.get(row.id)
        return {
          ...base(row), kind: contactChangeKind(row.kind), source: "contact-change" as const, subkind: row.kind,
          subject: row.contact.displayName, specialty: row.contact.specialtyName,
          from: view?.from?.name ?? null, to: view?.to?.name ?? null,
          fields: row.kind === "CONTACT_UPDATE" ? changedFields(row.payload) : [],
          note: row.reason || null, contactId: row.contact.id, submittedAt: row.submittedAt.toISOString(),
          ...(editableChange(row) ? { edit: editableChange(row)! } : {}),
          ...(placeVisits.has(row.id) ? { working: { visits: placeVisits.get(row.id) ?? 0, existing: false, newPlace: true } } : {}),
        }
      }),
      ...places.map((row) => ({
        ...base(row), kind: "place" as const, source: "customer-create" as const, subkind: row.objectType,
        subject: row.name, place: [row.address, row.city].filter(Boolean).join(", ") || null,
        note: row.reason || null, customerId: row.approvedCustomerId,
        submittedAt: (row.submittedAt ?? row.updatedAt).toISOString(),
      })),
      ...pins.map((row) => ({
        ...base(row), kind: "location" as const, source: "customer-location" as const,
        subject: row.customer.name, note: row.comment, customerId: row.customer.id, submittedAt: row.submittedAt.toISOString(),
      })),
      ...hours.map((row) => ({
        ...base(row), kind: "hours" as const, source: "customer-hours" as const,
        subject: row.customer.name, note: row.comment, customerId: row.customer.id, submittedAt: row.submittedAt.toISOString(),
      })),
      ...routes.map((row) => ({
        ...base(row), kind: "route" as const, source: "route-change" as const, subkind: row.changeType,
        subject: row.route.name ?? "", place: row.routePoint?.customer?.name ?? null,
        routeDate: row.route.date ? row.route.date.toISOString().slice(0, 10) : null,
        note: row.reason || null, routeId: row.route.id, submittedAt: row.submittedAt.toISOString(),
      })),
    ]
    return rows
  }

  const open = await read(OPEN_STATUSES, false)
  const narrowed = (rows: AgentRequestRow[]) => rows
    .filter((row) => !filters.agentId || row.agent.id === filters.agentId)
    .filter((row) => matchesRequestSearch(row, filters.q))
  const openNarrowed = narrowed(open)
  const counts = Object.fromEntries([["all", openNarrowed.length], ...AGENT_REQUEST_KINDS.map((kind) => [kind, openNarrowed.filter((row) => row.kind === kind).length])]) as AgentRequestPage["counts"]

  const listed = filters.status === "decided" ? narrowed(await read(DECIDED_STATUSES, true)) : openNarrowed
  const rows = listed
    .filter((row) => !filters.kind || row.kind === filters.kind)
    // Waiting: the oldest first — it has waited longest. Decided: the latest decision first.
    .sort((a, b) => filters.status === "decided"
      ? (b.reviewedAt ?? "").localeCompare(a.reviewedAt ?? "")
      : a.submittedAt.localeCompare(b.submittedAt))

  const agents = new Map<string, string>()
  for (const row of open) agents.set(row.agent.id, row.agent.name)
  for (const row of listed) agents.set(row.agent.id, row.agent.name)
  return {
    rows,
    counts,
    agents: [...agents].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "az")),
  }
}

/** How many requests wait for this reader — the menu's number. */
export async function countWaitingAgentRequests(client: Client, organizationId: string, actor: MtmRouteActor): Promise<number> {
  const scoped = actor.scopedAgentIds === null ? null : [...actor.scopedAgentIds]
  const byAgent = scoped ? { requestedByAgentId: { in: scoped } } : {}
  const status = { in: [...OPEN_STATUSES] } as never
  const counts = await Promise.all([
    client.mtmContactCreateRequest.count({ where: { organizationId, status, ...byAgent } }),
    client.mtmContactChangeRequest.count({ where: { organizationId, status, ...byAgent } }),
    client.mtmCustomerCreateRequest.count({ where: { organizationId, status, ...byAgent } }),
    client.mtmCustomerLocationRequest.count({ where: { organizationId, status, ...byAgent } }),
    client.mtmCustomerHoursRequest.count({ where: { organizationId, status, ...byAgent } }),
    client.mtmRouteChangeRequest.count({
      where: { organizationId, status, ...(scoped ? { OR: [{ requestedByAgentId: { in: scoped } }, { route: { agentId: { in: scoped } } }] } : {}) },
    }),
  ])
  return counts.reduce((sum, value) => sum + value, 0)
}

/**
 * «Sorğularım» in the agent's app (owner 2026-12-28): what he sent and what
 * became of it — waiting first, then decided in the last `days` days with the
 * manager's comment. Only his own; nobody else's request is in it.
 */
export async function loadOwnAgentRequests(
  client: Client,
  organizationId: string,
  agentId: string,
  days = 60,
  now = new Date(),
): Promise<{ waiting: AgentRequestRow[]; decided: AgentRequestRow[] }> {
  const own: MtmRouteActor = { agentId, role: "AGENT", scopedAgentIds: [agentId] }
  const [waiting, decided] = await Promise.all([
    loadAgentRequests(client, organizationId, own, { status: "open", ownOnly: true }, now),
    loadAgentRequests(client, organizationId, own, { status: "decided", ownOnly: true, days }, now),
  ])
  // Waiting: the newest first — the agent looks for what he just sent.
  return { waiting: [...waiting.rows].reverse(), decided: decided.rows }
}

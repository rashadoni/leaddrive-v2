import { prisma } from "@/lib/prisma"
import type { ReportRange } from "@/lib/mtm/report-period"
import { visitPlaceSummary } from "@/lib/mtm/visit-place-check"
import { readGovernedCoverageMany } from "@/lib/mtm/coverage-read"
import { CoverageSnapshotExplanationSchema } from "@/lib/mtm/coverage-policy"
import { contactCoverageState } from "@/lib/mtm/contact-list-coverage"
import {
  buildClientVisits, clientKey, CLIENT_VISITS_READ_CAP, normMonthOf,
  type BuiltClientVisits, type ClientFacts, type ClientNorm, type ClientVisitFact, type ClientVisitsFilters, type ZoneState,
} from "@/lib/mtm/client-visits-report-model"

/**
 * Reads «Müştəri üzrə vizitlər» (see client-visits-report-model.ts) for one
 * reader. `agentIds` is the reader's field scope already cut by the report's
 * team / region / agent filters (`reportAgentIds`), `null` — the whole
 * organization. Only those agents' visits are read and counted: a manager
 * never sees, nor counts, another line's visit to the same doctor.
 */
export interface ClientVisitsInput {
  organizationId: string
  range: ReportRange
  timezone: string
  todayKey: string
  agentIds: string[] | null
  filters: ClientVisitsFilters
  geofenceRadius: number | null
  now: Date
}

export interface ClientVisitsReport extends BuiltClientVisits {
  /** More visits than CLIENT_VISITS_READ_CAP in the period: only the newest were read. */
  capped: boolean
  /** The month the norms are for; null — the period is not one month, so there is no norm column. */
  normMonth: string | null
  /** Whether any client of the page has a norm to show. */
  hasNorms: boolean
}

const agentWhere = (agentIds: string[] | null) => (agentIds === null ? {} : { agentId: { in: agentIds } })
const blank = (value: string | null | undefined) => (value && value.trim() !== "" ? value.trim() : null)

type CustomerPlace = { name: string; category: string; district: string | null; cityDistrict: string | null; city: string | null; specialization: string | null }
const customerDistrict = (customer: Pick<CustomerPlace, "district" | "cityDistrict" | "city">) =>
  blank(customer.district) ?? blank(customer.cityDistrict) ?? blank(customer.city)

export async function readClientVisitsReport(input: ClientVisitsInput): Promise<ClientVisitsReport> {
  const empty = input.agentIds !== null && input.agentIds.length === 0
  const visitRows: Array<{
    id: string; checkInAt: Date; status: string; duration: number | null; agentId: string; customerId: string; contactId: string | null
    checkInLat: number | null; checkInLng: number | null; checkOutLat: number | null; checkOutLng: number | null
    checkInCustomerLat: number | null; checkInCustomerLng: number | null; checkInGeofenceRadius: number | null
    agent: { name: string }; customer: { name: string; latitude: number | null; longitude: number | null; geofenceRadius: number | null }
    participants: Array<{ agent: { name: string } }>
  }> = empty ? [] : await prisma.mtmVisit.findMany({
    where: {
      organizationId: input.organizationId,
      deletedAt: null,
      status: { in: ["CHECKED_IN", "CHECKED_OUT"] },
      checkInAt: { gte: input.range.start, lt: input.range.end },
      ...agentWhere(input.agentIds),
    },
    select: {
      id: true, checkInAt: true, status: true, duration: true, agentId: true, customerId: true, contactId: true,
      checkInLat: true, checkInLng: true, checkOutLat: true, checkOutLng: true,
      checkInCustomerLat: true, checkInCustomerLng: true, checkInGeofenceRadius: true,
      agent: { select: { name: true } },
      customer: { select: { name: true, latitude: true, longitude: true, geofenceRadius: true } },
      // «Together with my manager» at check-in — a joint session's observer, not a route's co-assignee.
      participants: { where: { role: "OBSERVER", jointSessionId: { not: null } }, select: { agent: { select: { name: true } } } },
    },
    orderBy: [{ checkInAt: "desc" }, { id: "desc" }],
    take: CLIENT_VISITS_READ_CAP + 1,
  }) ?? []
  const capped = visitRows.length > CLIENT_VISITS_READ_CAP
  const visits: ClientVisitFact[] = visitRows.slice(0, CLIENT_VISITS_READ_CAP).map((visit) => {
    const place = visitPlaceSummary(visit, input.geofenceRadius)
    const zone: ZoneState = place.checkIn.state === "at_point" ? "in" : place.checkIn.state === "outside" ? "out" : "unknown"
    return {
      id: visit.id,
      checkInAt: visit.checkInAt,
      status: visit.status,
      duration: visit.duration,
      agentId: visit.agentId,
      agentName: visit.agent.name,
      customerId: visit.customerId,
      customerName: visit.customer.name,
      contactId: visit.contactId,
      zone,
      distanceMeters: zone === "unknown" ? null : place.checkIn.distanceMeters,
      joint: [...new Set(visit.participants.map((participant) => participant.agent.name))],
    }
  })

  // The clients of the agents in scope nobody in scope came to in the period.
  const assignments: Array<{ contactId: string; agent: { name: string } }> = empty ? [] : await prisma.mtmContactAgentAssignment.findMany({
    where: {
      organizationId: input.organizationId,
      deletedAt: null,
      effectiveFrom: { lt: input.range.end },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: input.range.start } }],
      agent: { status: "ACTIVE" },
      contact: { deletedAt: null, status: "ACTIVE" },
      ...agentWhere(input.agentIds),
    },
    select: { contactId: true, agent: { select: { name: true } } },
  }) ?? []
  const visitedContacts = new Set(visits.flatMap((visit) => (visit.contactId ? [visit.contactId] : [])))
  const unvisited = new Map<string, string[]>()
  for (const assignment of assignments) {
    if (visitedContacts.has(assignment.contactId)) continue
    const key = clientKey("contact", assignment.contactId)
    const names = unvisited.get(key) ?? []
    if (!names.includes(assignment.agent.name)) names.push(assignment.agent.name)
    unvisited.set(key, names)
  }

  const contactIds = [...new Set([...visitedContacts, ...[...unvisited.keys()].map((key) => key.slice("contact:".length))])]
  const customerIds = [...new Set(visits.filter((visit) => !visit.contactId).map((visit) => visit.customerId))]
  const clients = new Map<string, ClientFacts>()
  for (let index = 0; index < contactIds.length; index += 5_000) {
    const contacts: Array<{
      id: string; displayName: string; specialtyName: string | null; category: string; addressDistrict: string | null; addressLocality: string | null
      workplaces: Array<{ customer: Pick<CustomerPlace, "name" | "district" | "cityDistrict" | "city"> }>
    }> = await prisma.mtmContact.findMany({
      where: { organizationId: input.organizationId, id: { in: contactIds.slice(index, index + 5_000) } },
      select: {
        id: true, displayName: true, specialtyName: true, category: true, addressDistrict: true, addressLocality: true,
        workplaces: {
          where: { deletedAt: null, endedOn: null },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
          take: 1,
          select: { customer: { select: { name: true, district: true, cityDistrict: true, city: true } } },
        },
      },
    }) ?? []
    for (const contact of contacts) {
      const work = contact.workplaces[0]?.customer ?? null
      clients.set(clientKey("contact", contact.id), {
        kind: "contact",
        id: contact.id,
        name: contact.displayName,
        specialty: blank(contact.specialtyName),
        category: contact.category,
        district: blank(contact.addressDistrict) ?? blank(contact.addressLocality) ?? (work ? customerDistrict(work) : null),
        place: work?.name ?? null,
      })
    }
  }
  for (let index = 0; index < customerIds.length; index += 5_000) {
    const customers: Array<{ id: string } & CustomerPlace> = await prisma.mtmCustomer.findMany({
      where: { organizationId: input.organizationId, id: { in: customerIds.slice(index, index + 5_000) } },
      select: { id: true, name: true, category: true, district: true, cityDistrict: true, city: true, specialization: true },
    }) ?? []
    for (const customer of customers) {
      clients.set(clientKey("customer", customer.id), {
        kind: "customer",
        id: customer.id,
        name: customer.name,
        specialty: blank(customer.specialization),
        category: customer.category,
        district: customerDistrict(customer),
        place: null,
      })
    }
  }

  const lastVisit = await readLastVisits(input, contactIds, customerIds)
  const normMonth = normMonthOf(input.range, input.todayKey)
  const norms = normMonth ? await readNorms(input, normMonth, contactIds) : new Map<string, ClientNorm>()
  const built = buildClientVisits({ visits, clients, unvisited, lastVisit, norms, filters: input.filters, now: input.now, timezone: input.timezone })
  return { ...built, capped, normMonth, hasNorms: built.rows.some((row) => row.norm !== null) }
}

/** When anyone in scope was last there, whatever the period. */
async function readLastVisits(input: ClientVisitsInput, contactIds: string[], customerIds: string[]): Promise<Map<string, Date>> {
  const last = new Map<string, Date>()
  const base = { organizationId: input.organizationId, deletedAt: null, status: { in: ["CHECKED_IN", "CHECKED_OUT"] as Array<"CHECKED_IN" | "CHECKED_OUT"> }, ...agentWhere(input.agentIds) }
  for (let index = 0; index < contactIds.length; index += 5_000) {
    const groups = await prisma.mtmVisit.groupBy({ by: ["contactId"], where: { ...base, contactId: { in: contactIds.slice(index, index + 5_000) } }, _max: { checkInAt: true } }) as Array<{ contactId: string | null; _max: { checkInAt: Date | null } }>
    for (const group of groups ?? []) if (group.contactId && group._max.checkInAt) last.set(clientKey("contact", group.contactId), group._max.checkInAt)
  }
  for (let index = 0; index < customerIds.length; index += 5_000) {
    const groups = await prisma.mtmVisit.groupBy({ by: ["customerId"], where: { ...base, contactId: null, customerId: { in: customerIds.slice(index, index + 5_000) } }, _max: { checkInAt: true } }) as Array<{ customerId: string; _max: { checkInAt: Date | null } }>
    for (const group of groups ?? []) if (group._max.checkInAt) last.set(clientKey("customer", group.customerId), group._max.checkInAt)
  }
  return last
}

/**
 * The signed visit norm of each doctor for the month, read exactly as the
 * client list reads it (src/app/api/v1/mtm/contacts/route.ts): the frozen
 * snapshot of the doctor's PRIMARY agent. No snapshot, no row — no norm.
 */
async function readNorms(input: ClientVisitsInput, month: string, contactIds: string[]): Promise<Map<string, ClientNorm>> {
  const norms = new Map<string, ClientNorm>()
  if (contactIds.length === 0) return norms
  const [year, monthNumber] = month.split("-").map(Number)
  const start = new Date(Date.UTC(year, monthNumber - 1, 1))
  const end = new Date(Date.UTC(year, monthNumber, 0))
  const owners: Array<{ contactId: string; agentId: string }> = await prisma.mtmContactAgentAssignment.findMany({
    where: {
      organizationId: input.organizationId, contactId: { in: contactIds }, role: "PRIMARY", deletedAt: null,
      effectiveFrom: { lte: end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }],
    },
    select: { contactId: true, agentId: true },
  }) ?? []
  if (owners.length === 0) return norms
  const governed = await readGovernedCoverageMany(prisma, {
    organizationId: input.organizationId,
    agentIds: owners.map((owner) => owner.agentId),
    periodStart: start,
    periodEnd: end,
    periodStartKey: start.toISOString().slice(0, 10),
    periodEndKey: end.toISOString().slice(0, 10),
  })
  const snapshotOf = new Map<string, string>()
  for (const owner of owners) {
    const read = governed.get(owner.agentId)
    if (read?.available && read.snapshot && !snapshotOf.has(owner.contactId)) snapshotOf.set(owner.contactId, read.snapshot.id)
  }
  if (snapshotOf.size === 0) return norms
  const rows: Array<{ snapshotId: string; subjectId: string; requiredCoverage: { toString(): string }; actualCoverage: { toString(): string }; uncoveredMoi: { toString(): string }; explanation: unknown }> =
    await prisma.mtmCoverageSnapshotRow.findMany({
      where: { organizationId: input.organizationId, snapshotId: { in: [...new Set(snapshotOf.values())] }, subjectType: "DOCTOR", subjectId: { in: [...snapshotOf.keys()] } },
      select: { snapshotId: true, subjectId: true, requiredCoverage: true, actualCoverage: true, uncoveredMoi: true, explanation: true },
    }) ?? []
  for (const row of rows) {
    if (snapshotOf.get(row.subjectId) !== row.snapshotId) continue
    if (!CoverageSnapshotExplanationSchema.safeParse(row.explanation).success) continue
    const state = contactCoverageState(row.uncoveredMoi.toString())
    if (state === "COVERAGE_ROW_INVALID") continue
    norms.set(clientKey("contact", row.subjectId), { state, actual: row.actualCoverage.toString(), required: row.requiredCoverage.toString() })
  }
  return norms
}

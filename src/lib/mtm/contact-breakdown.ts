import type { Prisma } from "@prisma/client"
import { activeFieldAssignmentWindow } from "@/lib/mtm/field-scope"
import { azAreasIn, type AzArea } from "@/lib/mtm/az-areas"

/**
 * How many clients «Müştərilər» holds, by specialty, agent and district (owner
 * 2026-12-28: «нет в разделе клиенты сколько их и чтоб можно было выбирать из
 * тех или иных фильтров чтоб увидеть»). Every number is read under the same
 * conditions as the list itself — the filters already chosen narrow it — and
 * a press on a line sets the filter that shows exactly those clients.
 *
 * The district is read the way the area filter reads it: the areas the text of
 * the current workplace names, else the client's own address. A Baku district
 * counts under the district, not under «Bakı».
 */

export type ContactBreakdownLine = { value: string; label: string; count: number }
export type ContactBreakdown = {
  total: number
  specialties: ContactBreakdownLine[]
  agents: ContactBreakdownLine[]
  areas: ContactBreakdownLine[]
  /** Clients with no specialty, no agent, no area found — said beside the bars. */
  without: { specialty: number; agent: number; area: number }
}

const TOP = 12
/** Reading the places of more clients than this for the district bars would cost the page; the bars say so. */
export const AREA_READ_LIMIT = 6000

const PLACE = { city: true, district: true, region: true, administrativeDistrict: true, locality: true, cityDistrict: true } as const

/** The most precise area a client is kept in: a Baku district over Baku, a district over its city. */
export function contactArea(places: Array<Record<string, string | null>>, own: Record<string, string | null>): AzArea | null {
  const pick = (areas: AzArea[]) => areas.find((area) => area.kind === "bakuDistrict") ?? areas.find((area) => area.name !== "Bakı") ?? areas[0] ?? null
  for (const place of places) {
    const found = pick(azAreasIn(Object.values(place).filter(Boolean).join(" ")))
    if (found) return found
  }
  return pick(azAreasIn(Object.values(own).filter(Boolean).join(" ")))
}

export async function readContactBreakdown(
  client: Prisma.TransactionClient,
  organizationId: string,
  where: Prisma.MtmContactWhereInput,
  asOf: Date,
): Promise<ContactBreakdown & { areasCapped: boolean }> {
  const [total, specialtyRows, agentRows, withAgent] = await Promise.all([
    client.mtmContact.count({ where }),
    client.mtmContact.groupBy({ by: ["specialtyName"], where, _count: { _all: true } }),
    client.mtmContactAgentAssignment.groupBy({
      by: ["agentId"],
      where: { organizationId, ...activeFieldAssignmentWindow(asOf), contact: where },
      _count: { _all: true },
    }),
    client.mtmContact.count({ where: { AND: [where, { agentAssignments: { some: activeFieldAssignmentWindow(asOf) } }] } }),
  ])

  const specialties = new Map<string, ContactBreakdownLine>()
  let noSpecialty = 0
  for (const row of specialtyRows as Array<{ specialtyName: string | null; _count: { _all: number } }>) {
    const name = row.specialtyName?.trim()
    if (!name) {
      noSpecialty += row._count._all
      continue
    }
    // One specialty written in two cases is one line.
    const key = name.toLocaleLowerCase("tr")
    const line = specialties.get(key)
    if (line) line.count += row._count._all
    else specialties.set(key, { value: name, label: name, count: row._count._all })
  }

  const agentIds = (agentRows as Array<{ agentId: string }>).map((row) => row.agentId)
  const names = agentIds.length
    ? await client.mtmAgent.findMany({ where: { organizationId, id: { in: agentIds } }, select: { id: true, name: true } })
    : []
  const nameOf = new Map(names.map((row) => [row.id, row.name]))
  const agents = (agentRows as Array<{ agentId: string; _count: { _all: number } }>)
    .map((row) => ({ value: row.agentId, label: nameOf.get(row.agentId) ?? "—", count: row._count._all }))

  const areasCapped = total > AREA_READ_LIMIT
  const areas = new Map<string, ContactBreakdownLine>()
  let noArea = 0
  if (!areasCapped) {
    const rows = await client.mtmContact.findMany({
      where,
      select: {
        addressLocality: true,
        addressDistrict: true,
        addressRegion: true,
        workplaces: { where: { deletedAt: null, endedOn: null }, orderBy: [{ isPrimary: "desc" }], select: { customer: { select: PLACE } } },
      },
      take: AREA_READ_LIMIT,
    })
    for (const row of rows) {
      const area = contactArea(
        row.workplaces.map((place) => place.customer as Record<string, string | null>),
        { locality: row.addressLocality, district: row.addressDistrict, region: row.addressRegion },
      )
      if (!area) {
        noArea += 1
        continue
      }
      const line = areas.get(area.name)
      if (line) line.count += 1
      else areas.set(area.name, { value: area.name, label: area.name, count: 1 })
    }
  }

  const top = (lines: Iterable<ContactBreakdownLine>) => [...lines]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "az"))
    .slice(0, TOP)

  return {
    total,
    specialties: top(specialties.values()),
    agents: top(agents),
    areas: top(areas.values()),
    without: { specialty: noSpecialty, agent: Math.max(0, total - withAgent), area: noArea },
    areasCapped,
  }
}

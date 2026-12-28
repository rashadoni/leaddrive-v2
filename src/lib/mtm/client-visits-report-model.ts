/**
 * «Müştəri üzrə vizitlər» — one line per client: who came, how many times each,
 * on which days, and when anyone in the reader's scope was there last.
 *
 * Owner, 2026-12-25 (Zeytun's manager did not find such a report: the card
 * «Müştəri vizitləri» was a log of single visits): «к какому клиенту какой
 * агент или агенты сколько раз делали визит, в какие даты» — mockup
 * docs/mockups/mtm-client-visits-report, approved with «Давай».
 *
 * Pure: no Prisma, no React — the screen imports the types and the words of
 * the sort, the store (`client-visits-report.ts`) the arithmetic.
 *
 * A client is the doctor of the visit (`contactId`) when there is one, else the
 * institution itself (a pharmacy, a store). Every figure is counted only where
 * it is honest:
 * - the average length leaves out open visits and visits longer than
 *   LONG_VISIT_MINUTES (the agent forgot to press «finish»);
 * - «in the zone» is counted over the visits whose check-in could be measured
 *   (a fix and a pin), never over all of them;
 * - a joint visit is one the agent answered «with my manager» at check-in —
 *   a participant row with a joint session, not a route's co-assignee.
 */

/** Same as field-reports.ts: longer than this, the visit was left open. */
export const LONG_VISIT_MINUTES = 180
/** More visits than this in one report are not read; the screen says so. */
export const CLIENT_VISITS_READ_CAP = 50_000

export const CLIENT_VISITS_SORTS = ["attention", "visits", "last", "name"] as const
export type ClientVisitsSort = (typeof CLIENT_VISITS_SORTS)[number]
export const CLIENT_CATEGORIES = ["VIP", "A", "B", "C", "D"] as const

export interface ClientVisitsFilters {
  categories: string[]
  district: string | null
  specialty: string | null
  q: string | null
  /** Also the clients of the agents in scope nobody came to in the period. */
  withoutVisits: boolean
  sort: ClientVisitsSort
}

export type ZoneState = "in" | "out" | "unknown"

export interface ClientVisitFact {
  id: string
  checkInAt: Date
  status: string
  duration: number | null
  agentId: string
  agentName: string
  customerId: string
  customerName: string
  contactId: string | null
  zone: ZoneState
  distanceMeters: number | null
  /** The managers who came along, by name. */
  joint: string[]
}

export interface ClientFacts {
  kind: "contact" | "customer"
  id: string
  name: string
  specialty: string | null
  category: string | null
  district: string | null
  /** Where the doctor works, or nothing for an institution. */
  place: string | null
}

export interface ClientVisitLine {
  id: string
  at: string
  agent: string
  place: string
  duration: number | null
  open: boolean
  zone: ZoneState
  distanceMeters: number | null
  joint: string[]
}

export interface ClientNorm {
  state: "COVERED" | "GAP"
  actual: string
  required: string
}

export interface ClientVisitsRow {
  /** `contact:<id>` or `customer:<id>`. */
  key: string
  kind: "contact" | "customer"
  id: string
  name: string
  specialty: string | null
  category: string | null
  district: string | null
  place: string | null
  agents: Array<{ id: string; name: string; visits: number }>
  visits: number
  /** Check-ins in the period, oldest first, ISO. */
  dates: string[]
  /** The last visit by anyone in the reader's scope, whatever the period. */
  lastVisit: string | null
  daysSince: number | null
  avgMinutes: number | null
  inZone: number
  measured: number
  joint: number
  /** Who is responsible for a client nobody came to. */
  responsible: string[]
  norm: ClientNorm | null
  lines: ClientVisitLine[]
}

export interface ClientVisitsSummary {
  clients: number
  visits: number
  perClient: number
  notVisited: number
  avgMinutes: number | null
  inZoneShare: number | null
  /** The two numbers behind the share, said under it: the Panel counts «at the client» over all visits, and 91 % here
   *  beside 20 of 46 there read as a contradiction (audit 2026-12-28). */
  inZone: number
  measured: number
  joint: number
}

export const clientKey = (kind: "contact" | "customer", id: string) => `${kind}:${id}`
export const visitClientKey = (visit: Pick<ClientVisitFact, "contactId" | "customerId">) =>
  visit.contactId ? clientKey("contact", visit.contactId) : clientKey("customer", visit.customerId)

const CLASS_ORDER: Record<string, number> = { VIP: 0, A: 1, B: 2, C: 3, D: 4 }
const classOrder = (category: string | null) => CLASS_ORDER[category ?? ""] ?? 9

export function countsForAverage(visit: Pick<ClientVisitFact, "status" | "duration">): boolean {
  return visit.status === "CHECKED_OUT" && visit.duration !== null && visit.duration >= 0 && visit.duration <= LONG_VISIT_MINUTES
}

const mean = (values: number[]) => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null)

/** Calendar days between two organization-local days. */
function calendarDays(at: Date, now: Date, timezone: string): number {
  const day = (value: Date) => Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(value)}T00:00:00Z`)
  return Math.max(0, Math.round((day(now) - day(at)) / 86_400_000))
}

/** Lower case without the Azerbaijani letters, so «memmedova» finds «Məmmədova». */
export function foldClientText(value: string): string {
  return value.toLocaleLowerCase("az")
    .replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/i̇/g, "i")
}

export interface BuildClientVisitsInput {
  visits: ClientVisitFact[]
  clients: Map<string, ClientFacts>
  /** Clients of the agents in scope nobody in scope came to: key → responsible names. */
  unvisited: Map<string, string[]>
  lastVisit: Map<string, Date>
  norms: Map<string, ClientNorm>
  filters: ClientVisitsFilters
  now: Date
  timezone: string
}

export interface BuiltClientVisits {
  rows: ClientVisitsRow[]
  summary: ClientVisitsSummary
  options: { districts: string[]; specialties: string[]; categories: string[] }
}

export function buildClientVisits(input: BuildClientVisitsInput): BuiltClientVisits {
  const byClient = new Map<string, ClientVisitFact[]>()
  for (const visit of input.visits) {
    const key = visitClientKey(visit)
    const list = byClient.get(key)
    if (list) list.push(visit); else byClient.set(key, [visit])
  }

  const rowOf = (key: string, own: ClientVisitFact[], responsible: string[]): ClientVisitsRow | null => {
    const client = input.clients.get(key)
    if (!client) return null
    const sorted = [...own].sort((a, b) => a.checkInAt.getTime() - b.checkInAt.getTime() || a.id.localeCompare(b.id))
    const agents = new Map<string, { id: string; name: string; visits: number }>()
    for (const visit of sorted) {
      const agent = agents.get(visit.agentId) ?? { id: visit.agentId, name: visit.agentName, visits: 0 }
      agent.visits += 1
      agents.set(visit.agentId, agent)
    }
    const last = input.lastVisit.get(key) ?? sorted.at(-1)?.checkInAt ?? null
    return {
      key,
      kind: client.kind,
      id: client.id,
      name: client.name,
      specialty: client.specialty,
      category: client.category,
      district: client.district,
      place: client.place,
      agents: [...agents.values()].sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name)),
      visits: sorted.length,
      dates: sorted.map((visit) => visit.checkInAt.toISOString()),
      lastVisit: last ? last.toISOString() : null,
      daysSince: last ? calendarDays(last, input.now, input.timezone) : null,
      avgMinutes: mean(sorted.filter(countsForAverage).map((visit) => visit.duration as number)),
      inZone: sorted.filter((visit) => visit.zone === "in").length,
      measured: sorted.filter((visit) => visit.zone !== "unknown").length,
      joint: sorted.filter((visit) => visit.joint.length > 0).length,
      responsible,
      norm: input.norms.get(key) ?? null,
      lines: [...sorted].reverse().map((visit) => ({
        id: visit.id,
        at: visit.checkInAt.toISOString(),
        agent: visit.agentName,
        place: visit.customerName,
        duration: visit.status === "CHECKED_OUT" ? visit.duration : null,
        open: visit.status === "CHECKED_IN",
        zone: visit.zone,
        distanceMeters: visit.distanceMeters,
        joint: visit.joint,
      })),
    }
  }

  const visited = [...byClient.entries()].flatMap(([key, own]) => { const row = rowOf(key, own, []); return row ? [row] : [] })
  const notVisited = [...input.unvisited.entries()]
    .filter(([key]) => !byClient.has(key))
    .flatMap(([key, responsible]) => { const row = rowOf(key, [], [...responsible].sort((a, b) => a.localeCompare(b))); return row ? [row] : [] })

  const everything = [...visited, ...notVisited]
  const distinct = (values: Array<string | null>) => [...new Set(values.filter((value): value is string => !!value && value.trim() !== ""))].sort((a, b) => a.localeCompare(b, "az"))
  const options = {
    districts: distinct(everything.map((row) => row.district)),
    specialties: distinct(everything.map((row) => row.specialty)),
    categories: CLIENT_CATEGORIES.filter((category) => everything.some((row) => row.category === category)),
  }

  const { filters } = input
  const query = filters.q ? foldClientText(filters.q.trim()) : ""
  const keep = (row: ClientVisitsRow) =>
    (filters.categories.length === 0 || (row.category !== null && filters.categories.includes(row.category)))
    && (!filters.district || row.district === filters.district)
    && (!filters.specialty || row.specialty === filters.specialty)
    && (!query || foldClientText(`${row.name} ${row.place ?? ""}`).includes(query))
  const shownVisited = visited.filter(keep)
  const shownUnvisited = notVisited.filter(keep)

  const counted = shownVisited.flatMap((row) => byClient.get(row.key) ?? [])
  const measured = counted.filter((visit) => visit.zone !== "unknown")
  const summary: ClientVisitsSummary = {
    clients: shownVisited.length,
    visits: counted.length,
    perClient: shownVisited.length ? Math.round((counted.length / shownVisited.length) * 10) / 10 : 0,
    notVisited: shownUnvisited.length,
    avgMinutes: mean(counted.filter(countsForAverage).map((visit) => visit.duration as number)),
    inZoneShare: measured.length ? Math.round((measured.filter((visit) => visit.zone === "in").length / measured.length) * 100) : null,
    inZone: measured.filter((visit) => visit.zone === "in").length,
    measured: measured.length,
    joint: counted.filter((visit) => visit.joint.length > 0).length,
  }

  const rows = [...shownVisited, ...(filters.withoutVisits ? shownUnvisited : [])].sort(sorter(filters.sort))
  return { rows, summary, options }
}

const lastTime = (row: ClientVisitsRow) => (row.lastVisit ? Date.parse(row.lastVisit) : 0)
const byName = (a: ClientVisitsRow, b: ClientVisitsRow) => a.name.localeCompare(b.name, "az") || a.key.localeCompare(b.key)

function sorter(sort: ClientVisitsSort): (a: ClientVisitsRow, b: ClientVisitsRow) => number {
  switch (sort) {
    case "visits": return (a, b) => b.visits - a.visits || byName(a, b)
    case "last": return (a, b) => lastTime(b) - lastTime(a) || byName(a, b)
    case "name": return byName
    // Nobody came first, the most important class first; then the longest forgotten.
    case "attention": return (a, b) =>
      Number(a.visits > 0) - Number(b.visits > 0)
      || (a.visits === 0 ? classOrder(a.category) - classOrder(b.category) : 0)
      || lastTime(a) - lastTime(b)
      || byName(a, b)
  }
}

const SAFE_TEXT = /^[^\u0000-\u001f]{1,120}$/

export function readClientVisitsFilters(params: URLSearchParams): ClientVisitsFilters {
  const text = (name: string) => {
    const value = params.get(name)?.trim() ?? ""
    return value && SAFE_TEXT.test(value) ? value : null
  }
  const categories = (params.get("category") ?? "").split(",").map((value) => value.trim())
    .filter((value): value is string => (CLIENT_CATEGORIES as readonly string[]).includes(value))
  const sort = params.get("sort")
  return {
    categories: [...new Set(categories)],
    district: text("district"),
    specialty: text("specialty"),
    q: text("q"),
    withoutVisits: params.get("withoutVisits") === "1",
    sort: (CLIENT_VISITS_SORTS as readonly string[]).includes(sort ?? "") ? sort as ClientVisitsSort : "attention",
  }
}

/** A norm is monthly: only a period from the first of a month to its end, or to today within it. */
export function normMonthOf(range: { fromKey: string; toKey: string }, todayKey: string): string | null {
  if (!range.fromKey.endsWith("-01") || range.fromKey.slice(0, 7) !== range.toKey.slice(0, 7)) return null
  const [year, month] = range.fromKey.split("-").map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  return range.toKey === lastDay || range.toKey === todayKey ? range.fromKey.slice(0, 7) : null
}

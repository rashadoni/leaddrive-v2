/**
 * «Sorğular» (owner 2026-12-28): every request agents send, in one list. The
 * list is read from the six request tables the way their own queues read
 * them; here a fake client answers like Prisma and the list is checked for
 * what a manager sees, how the search narrows it and what the tiles count.
 */
import { describe, expect, it } from "vitest"
import { contactArea } from "@/lib/mtm/contact-breakdown"
import { findAzArea } from "@/lib/mtm/az-areas"
import { countWaitingAgentRequests, foldRequestText, loadAgentRequests, loadOwnAgentRequests, matchesRequestSearch, mayReviewAgentRequests } from "@/lib/mtm/agent-requests"
import type { MtmRouteActor } from "@/lib/mtm/route-permissions"

const agent = (id: string, name: string) => ({ id, name })
const ELNUR = agent("a-1", "Elnur Misalov")
const GULLU = agent("a-2", "Güllü Nümunəli")
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 9))

type Row = Record<string, unknown> & { status: string; requestedByAgent: { id: string; name: string } }
function fakeClient(tables: Record<string, Row[]>) {
  const asked: Array<{ table: string; where: Record<string, unknown> }> = []
  const matches = (row: Row, where: Record<string, unknown>) => {
    const status = (where.status as { in: string[] }).in
    if (!status.includes(row.status)) return false
    const byAgent = where.requestedByAgentId as { in: string[] } | undefined
    if (byAgent && !byAgent.in.includes(row.requestedByAgent.id)) return false
    return true
  }
  const table = (name: string) => ({
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      asked.push({ table: name, where })
      return (tables[name] ?? []).filter((row) => matches(row, where))
    },
    count: async ({ where }: { where: Record<string, unknown> }) => (tables[name] ?? []).filter((row) => matches(row, where)).length,
  })
  return {
    asked,
    client: {
      mtmContactCreateRequest: table("doctor"),
      mtmContactChangeRequest: table("change"),
      mtmCustomerCreateRequest: table("place"),
      mtmCustomerLocationRequest: table("pin"),
      mtmCustomerHoursRequest: table("hours"),
      mtmRouteChangeRequest: table("route"),
      mtmCustomer: { findMany: async () => [{ id: "c-new", name: "Yeni Klinika", address: null, latitude: null, longitude: null }] },
      mtmContactWorkplace: { findMany: async () => [{ id: "w-old", customer: { name: "Köhnə Klinika", address: null, latitude: null, longitude: null } }] },
      // The doctor «d-1» already wrote (2026-12-29), and the visits made to him.
      mtmContact: { findMany: async () => [{ id: "k-d1", pendingRequestId: "d-1" }] },
      mtmVisit: { findMany: async () => [
        { contactId: "k-d1", agentId: "a-1", checkInAt: at(22) },
        { contactId: "k-d1", agentId: "a-1", checkInAt: at(23) },
        { contactId: "k-d1", agentId: "a-2", checkInAt: at(23) },
        { contactId: "k-d1", agentId: "a-1", checkInAt: at(19) },
      ] },
    } as never,
  }
}

const base = (id: string, who = ELNUR, status = "SUBMITTED", day = 20) => ({
  id, status, requestedByAgent: who, submittedAt: at(day), reviewedAt: status === "SUBMITTED" ? null : at(day + 1), decisionComment: null,
})
const tables = (): Record<string, Row[]> => ({
  doctor: [{ ...base("d-1", ELNUR, "SUBMITTED", 21), displayName: "Aysel Nümunəli", specialtyName: "Oftalmoloq", clinicName: "Nümunə Klinikası", approvedContactId: null }],
  change: [
    { ...base("ch-1", GULLU, "SUBMITTED", 19), kind: "WORKPLACE_UPSERT", payload: { customerId: "c-new", endWorkplaceId: "w-old" }, reason: "Klinikanı dəyişib", contact: { id: "k-1", displayName: "Rəna Misalova", specialtyName: "Nevroloq" } },
    { ...base("ch-2", ELNUR, "APPROVED", 10), kind: "CONTACT_UPDATE", payload: { phone: "+994", expectedContactUpdatedAt: "x" }, reason: "", contact: { id: "k-2", displayName: "Kamal Misal", specialtyName: null } },
  ],
  place: [{ ...base("p-1", ELNUR, "IN_REVIEW", 22), submittedAt: null, updatedAt: at(22), name: "Nümunə Aptek", objectType: "PHARMACY", address: "Nizami küç. 1", city: "Bakı", reason: "", approvedCustomerId: null }],
  pin: [{ ...base("l-1", GULLU), comment: "Giriş arxadandır", customer: { id: "c-1", name: "Mərkəz Klinikası" } }],
  hours: [],
  route: [{ ...base("r-1", ELNUR, "NEEDS_INFO", 18), changeType: "ADD_STOP", reason: "", route: { id: "rt-1", name: "Cümə marşrutu", date: at(26) }, routePoint: { customer: { name: "Mərkəz Klinikası" } } }],
})
const admin: MtmRouteActor = { agentId: null, role: "ADMIN", scopedAgentIds: null }

describe("«Sorğular»: the agents' requests in one list", () => {
  it("shows every waiting kind, oldest first, each named in words the screen can speak", async () => {
    const { client } = fakeClient(tables())
    const page = await loadAgentRequests(client, "org", admin, { status: "open" })
    expect(page.rows.map((row) => [row.kind, row.id])).toEqual([
      ["route", "r-1"], ["workplace", "ch-1"], ["location", "l-1"], ["doctor", "d-1"], ["place", "p-1"],
    ])
    const move = page.rows.find((row) => row.id === "ch-1")!
    expect([move.from, move.to, move.subject, move.agent.name]).toEqual(["Köhnə Klinika", "Yeni Klinika", "Rəna Misalova", "Güllü Nümunəli"])
    expect(page.rows.find((row) => row.id === "p-1")!.submittedAt).toBe(at(22).toISOString())
    expect(page.counts).toMatchObject({ all: 5, doctor: 1, workplace: 1, data: 0, place: 1, location: 1, hours: 0, route: 1 })
    expect(page.agents.map((one) => one.name)).toEqual(["Elnur Misalov", "Güllü Nümunəli"])
  })

  it("names the doctor a waiting request already wrote, with the visits his agent made since it was sent", async () => {
    const { client } = fakeClient(tables())
    const page = await loadAgentRequests(client, "org", admin, { status: "open" })
    const doctor = page.rows.find((row) => row.id === "d-1")!
    // Only the requesting agent's visits, and only since the request: two of the four.
    expect(doctor.contactId).toBe("k-d1")
    expect(doctor.working).toEqual({ visits: 2, existing: false })
    // A waiting move to a clinic of the base: the visits there since it was sent (none here).
    expect(page.rows.find((row) => row.id === "ch-1")!.working).toEqual({ visits: 0, existing: false, newPlace: true })
  })

  it("narrows the list and the tiles by agent and by search; the kind narrows only the list", async () => {
    const { client } = fakeClient(tables())
    const byAgent = await loadAgentRequests(client, "org", admin, { status: "open", agentId: GULLU.id })
    expect(byAgent.rows.map((row) => row.id)).toEqual(["ch-1", "l-1"])
    expect(byAgent.counts.all).toBe(2)
    const searched = await loadAgentRequests(client, "org", admin, { status: "open", q: "rena misalova" })
    expect(searched.rows.map((row) => row.id)).toEqual(["ch-1"])
    const kind = await loadAgentRequests(client, "org", admin, { status: "open", kind: "doctor" })
    expect(kind.rows.map((row) => row.id)).toEqual(["d-1"])
    expect(kind.counts.all).toBe(5)
  })

  it("lists the decided ones, the latest decision first, with the fields a details request changes", async () => {
    const { client } = fakeClient(tables())
    const page = await loadAgentRequests(client, "org", admin, { status: "decided", days: 30 }, at(25))
    expect(page.rows.map((row) => [row.id, row.status])).toEqual([["ch-2", "APPROVED"]])
    expect(page.rows[0].fields).toEqual(["phone"])
    expect(page.counts.all).toBe(5)
  })

  it("a manager sees his own line only, and the menu counts the same", async () => {
    // A route change is his when the agent is his or the route is: the fake reads no OR, so the condition is checked as asked.
    const { client, asked } = fakeClient({ ...tables(), route: [] })
    const manager: MtmRouteActor = { agentId: "m-1", role: "MANAGER", scopedAgentIds: [GULLU.id] }
    const page = await loadAgentRequests(client, "org", manager, { status: "open" })
    expect(page.rows.map((row) => row.id)).toEqual(["ch-1", "l-1"])
    expect(asked.find((one) => one.table === "route")!.where).toMatchObject({ OR: [{ requestedByAgentId: { in: [GULLU.id] } }, { route: { agentId: { in: [GULLU.id] } } }] })
    expect(await countWaitingAgentRequests(client, "org", manager)).toBe(2)
  })

  it("gives an agent his own requests — waiting newest first, then decided — and a route change only when he sent it", async () => {
    const { client, asked } = fakeClient(tables())
    const own = await loadOwnAgentRequests(client, "org", ELNUR.id, 60, at(25))
    expect(own.waiting.map((row) => row.id)).toEqual(["p-1", "d-1", "r-1"])
    expect(own.decided.map((row) => row.id)).toEqual(["ch-2"])
    expect(asked.filter((one) => one.table === "route").every((one) => !("OR" in one.where) && JSON.stringify(one.where.requestedByAgentId) === JSON.stringify({ in: [ELNUR.id] }))).toBe(true)
  })

  it("is open to those who decide requests, not to an agent", () => {
    expect(mayReviewAgentRequests(admin)).toBe(true)
    expect(mayReviewAgentRequests({ agentId: "s", role: "SUPERVISOR", scopedAgentIds: [] })).toBe(true)
    expect(mayReviewAgentRequests({ agentId: "a", role: "AGENT", scopedAgentIds: ["a"] })).toBe(false)
    expect(mayReviewAgentRequests(null)).toBe(false)
  })

  it("searches without the Azerbaijani letters", () => {
    expect(foldRequestText("Güllü Şəkərli İlqar")).toBe("gullu sekerli ilqar")
    const row = { subject: "Şəfa Klinikası", agent: { id: "x", name: "Ilqar" } } as never
    expect(matchesRequestSearch(row, "sefa klin")).toBe(true)
    expect(matchesRequestSearch(row, "sefa aptek")).toBe(false)
  })
})

describe("«Müştərilər» by district", () => {
  it("counts a client under the most precise area its workplace names, else its own address", () => {
    expect(contactArea([{ city: "Bakı", district: "Yasamal r-nu" }], {})?.name).toBe("Yasamal")
    expect(contactArea([{ city: "Bakı", district: null }], {})?.name).toBe("Bakı")
    expect(contactArea([{ city: null, district: null }], { locality: "Qubadlı" })?.name).toBe("Qubadlı")
    expect(contactArea([], {})).toBeNull()
    // The line's value is what the area filter takes.
    expect(findAzArea(contactArea([{ city: "Sumqayıt" }], {})!.name)?.name).toBe("Sumqayıt")
  })
})

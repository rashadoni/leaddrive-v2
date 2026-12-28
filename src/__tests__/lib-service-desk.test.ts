import { describe, expect, it } from "vitest"
import { byUrgency, deskStep, deskTime, deskTurn, exampleClock, keptPromise, kindPicture, onShelf, stepHours, stretch, waitingForUs, type DeskItem } from "@/lib/ticketing/desk"
import { customerStep, readyAnswers, requestTitle } from "@/lib/ticketing/portal-answers"
import { whoTakes } from "@/lib/skill-routing/who-takes"
import type { RoutingAgent, RoutingQueue } from "@/lib/skill-routing/presentation"
import { existsSync } from "node:fs"

/** What the Service Desk's screens say (mock-up docs/mockups/service-desk, owner 2026-12-27). */
const NOW = Date.parse("2026-12-28T08:00:00Z")
const HOUR = 3_600_000
const item = (id: string, over: Partial<DeskItem> & { left?: number } = {}): DeskItem => {
  const { left, ...rest } = over
  return { id, status: "open", priority: "medium", createdAt: new Date(NOW - 4 * HOUR).toISOString(), slaDueAt: left === undefined ? null : new Date(NOW + left * HOUR).toISOString(), turn: "us", ...rest }
}

describe("whose turn it is and how much time is left", () => {
  it("the last word decides, and «waiting» is a person's own word", () => {
    expect(deskTurn("open", null)).toBe("us")
    expect(deskTurn("open", { author: "customer" })).toBe("us")
    expect(deskTurn("open", { author: "agent" })).toBe("them")
    expect(deskTurn("open", { author: "assistant" })).toBe("them")
    expect(deskTurn("waiting", { author: "customer" })).toBe("them")
  })

  it("the bar is the part of the promise that is left", () => {
    expect(deskTime(item("a", { left: 4 }), NOW)).toMatchObject({ tone: "good", percent: 50 })
    expect(deskTime(item("a", { left: 1 }), NOW)).toMatchObject({ tone: "warn", percent: 20 })
    expect(deskTime(item("a", { left: -3 }), NOW)).toMatchObject({ tone: "bad", percent: 100, leftMs: -3 * HOUR })
    expect(deskTime(item("a", { left: -3, status: "resolved" }), NOW)?.tone).toBe("done")
    expect(deskTime(item("a"), NOW)).toBeNull()
  })

  it("puts each request on its shelf, and the main one is the nearest to its deadline", () => {
    const rows = [item("calm", { left: 30 }), item("soon", { left: 3 }), item("late", { left: -1 }), item("theirs", { left: 1, turn: "them" }), item("solved", { status: "closed", left: 1 }), item("no-deadline"), item("critical", { priority: "critical", left: 40 })]
    const on = (shelf: Parameters<typeof onShelf>[1]) => rows.filter((row) => onShelf(row, shelf, NOW)).map((row) => row.id)
    expect(on("first")).toEqual(["soon", "late", "critical"])
    expect(on("us")).toEqual(["calm", "soon", "late", "no-deadline", "critical"])
    expect(on("them")).toEqual(["theirs"])
    expect(on("done")).toEqual(["solved"])
    expect(waitingForUs(rows, NOW).map((row) => row.id)).toEqual(["late", "soon", "calm", "critical", "no-deadline"])
    expect([...rows].sort(byUrgency)[0].id).toBe("late")
    expect(keptPromise(rows, NOW)).toEqual({ open: 6, kept: 5 })
  })

  it("an answer counts as answered even before anybody took the request", () => {
    expect(deskStep({ status: "new" }, false)).toBe(0)
    expect(deskStep({ status: "new", assignedTo: "u" }, false)).toBe(1)
    expect(deskStep({ status: "new" }, true)).toBe(2)
    expect(deskStep({ status: "resolved" }, false)).toBe(3)
    expect(stretch(26 * HOUR + 5 * 60_000)).toEqual({ days: 1, hours: 2, minutes: 0 })
    expect(stretch(-90 * 60_000)).toEqual({ days: 0, hours: 1, minutes: 30 })
  })
})

describe("the promised hours", () => {
  it("walk along the hours people promise, and a figure of one's own finds its neighbour", () => {
    expect([stepHours(4, 1), stepHours(4, -1), stepHours(1.5, 1), stepHours(1.5, -1)]).toEqual([8, 2, 2, 1])
    expect([stepHours(0.25, -1), stepHours(720, 1)]).toEqual([0.25, 720])
  })
  it("tell the example's clock and how many days later", () => {
    expect(exampleClock(0.5)).toEqual({ days: 0, clock: "10:30" })
    expect(exampleClock(24)).toEqual({ days: 1, clock: "10:00" })
    expect(exampleClock(15)).toEqual({ days: 1, clock: "01:00" })
  })
})

describe("pictures", () => {
  it("know a kind by its code or its name in three languages, and every picture exists", () => {
    expect(kindPicture("delivery")).toBe("support/delivery")
    expect(kindPicture("x-1", "Çatdırılma")).toBe("support/delivery")
    expect(kindPicture("x-2", "Оплата")).toBe("modules/finance")
    expect(kindPicture("something")).toBe("modules/omni")
    for (const name of ["delivery", "billing", "warranty", "technical", "feature_request", "complaint", "order", "?"]) expect(existsSync(`public/icons/${kindPicture(name)}.svg`), name).toBe(true)
  })
})

describe("whose a request becomes", () => {
  const agent = (id: string, skills: string[], over: Partial<RoutingAgent> = {}): RoutingAgent => ({ id, name: id, role: "support", skills, isAvailable: true, isActive: true, ...over })
  const queue = (id: string, skills: string[], over: Partial<RoutingQueue> = {}): RoutingQueue => ({ id, name: id, skills, priority: 1, autoAssign: true, assignMethod: "least_loaded", isActive: true, createdAt: "", ...over })
  const people = [agent("a", ["delivery"]), agent("b", ["billing"]), agent("away", ["delivery"], { isAvailable: false })]
  const ask = (kind: string, queues: RoutingQueue[], agents = people) => { const got = whoTakes(kind, queues, agents); return [got.outcome, ...got.people.map((person) => person.id)] }
  it("follows the order the server assigns by", () => {
    expect(ask("delivery", [queue("q", ["Delivery"])])).toEqual(["one_of", "a"])
    // The more important queue answers, and the queue for everything only when no queue names the kind.
    expect(ask("delivery", [queue("all", [], { priority: 9 }), queue("q", ["delivery"])])).toEqual(["one_of", "a"])
    expect(ask("refund", [queue("all", [])])).toEqual(["one_of", "a", "b"])
    // A mark without a queue is never read by the server, and the page says so.
    expect(ask("delivery", [queue("off", ["delivery"], { isActive: false })])).toEqual(["no_queue", "a", "b"])
    expect(ask("refund", [])).toEqual(["anybody", "a", "b"])
    expect(ask("warranty", [queue("q", ["warranty"])])).toEqual(["anybody", "a", "b"])
    expect(ask("delivery", [queue("q", ["delivery"], { autoAssign: false })])).toEqual(["by_hand"])
    expect(ask("delivery", [queue("q", ["delivery"])], [agent("a", ["delivery"], { isAvailable: false })])).toEqual(["nobody"])
  })
})

describe("the customer's side", () => {
  const article = (id: string, title: string, category: string | null, tags: string[] = []) => ({ id, title, content: "", tags, category: category ? { id: category, name: category } : null })
  const all = [article("1", "Qaytarma qaydası", "Ödəniş"), article("2", "Çatdırılma nə qədər çəkir?", "Çatdırılma"), article("3", "Kuryerin ünvanını dəyişmək", "Çatdırılma"), article("4", "Zəmanət", "Zəmanət")]
  it("shows the answers of the chosen kind, those about the typed words first", () => {
    expect(readyAnswers(all, { kind: "Çatdırılma" }).map((row) => row.id)).toEqual(["2", "3"])
    expect(readyAnswers(all, { kind: "Çatdırılma", text: "Unvani deyismek isteyirem" }).map((row) => row.id)).toEqual(["3", "2"])
    expect(readyAnswers(all, { kind: "Ümumi sual" })).toEqual([])
  })
  it("calls the request by its first sentence", () => {
    expect(requestTitle("Paltaryuyan gəlməyib. İkinci dəfə yazıram.")).toBe("Paltaryuyan gəlməyib")
    expect(requestTitle("Где мой заказ?\nНомер 14")).toBe("Где мой заказ?")
    expect(requestTitle("  ")).toBe("")
    const long = requestTitle("слово ".repeat(60))
    expect(long.length).toBeLessThanOrEqual(90)
    expect(long.endsWith("слово…")).toBe(true)
  })
  it("tells the way as of a parcel", () => {
    expect(customerStep({ status: "new" })).toBe(0)
    expect(customerStep({ status: "in_progress" })).toBe(1)
    expect(customerStep({ status: "new" }, true)).toBe(2)
    expect(customerStep({ status: "waiting" })).toBe(2)
    expect(customerStep({ status: "closed" })).toBe(3)
  })
})

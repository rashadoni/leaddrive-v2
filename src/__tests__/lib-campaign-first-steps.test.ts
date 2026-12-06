import { describe, expect, it } from "vitest"
import { firstStepsPlan, type FirstStepsData } from "@/lib/campaigns/first-steps"

/**
 * «Первые шаги» on «Рассылки» (owner 2026-12-05): which of the four steps is done, and which one the card points
 * at. The route that feeds it is proven on a real Postgres in campaign-send-safety-postgres.test.ts.
 */

const empty: FirstStepsData = {
  mail: { state: "none", domain: null, fromEmail: null },
  clients: { total: 0, withEmail: 0 },
  signature: { companyName: "Kofe Bağı", address: "" },
  sentAny: false,
  can: { mail: true, clients: true, signature: true },
}
const live = { state: "live" as const, domain: "kofebagi.az", fromEmail: "salam@kofebagi.az" }
const states = (data: FirstStepsData) => firstStepsPlan(data).steps.map((step) =>
  `${step.id}:${step.done ? "done" : step.waiting ? "waiting" : step.locked ? "locked" : "todo"}${step.next ? "*" : ""}`)

describe("the four steps", () => {
  it("a new company: the mail first, the campaign locked", () => {
    expect(states(empty)).toEqual(["mail:todo*", "clients:todo", "signature:todo", "first:locked"])
    expect(firstStepsPlan(empty)).toMatchObject({ done: 0, ready: false })
  })

  it("mail waiting for its records points at the next thing a person can do meanwhile", () => {
    const pending = { ...empty, mail: { state: "pending" as const, domain: "kofebagi.az", fromEmail: "salam@kofebagi.az" } }
    expect(states(pending)).toEqual(["mail:waiting", "clients:todo*", "signature:todo", "first:locked"])
    const failed = { ...pending, mail: { ...pending.mail, state: "failed" as const } }
    expect(states(failed)).toEqual(["mail:waiting", "clients:todo*", "signature:todo", "first:locked"])
  })

  it("clients count only with an e-mail address", () => {
    expect(states({ ...empty, mail: live, clients: { total: 12, withEmail: 0 } })).toEqual(["mail:done", "clients:todo*", "signature:todo", "first:locked"])
    expect(states({ ...empty, mail: live, clients: { total: 12, withEmail: 1 } })).toEqual(["mail:done", "clients:done", "signature:todo*", "first:locked"])
  })

  it("the signature needs a name and an address; spaces are not an address", () => {
    const base = { ...empty, mail: live, clients: { total: 3, withEmail: 3 } }
    expect(firstStepsPlan({ ...base, signature: { companyName: "Kofe Bağı", address: "   " } }).ready).toBe(false)
    expect(firstStepsPlan({ ...base, signature: { companyName: " ", address: "Bakı" } }).ready).toBe(false)
  })

  it("all three done: the first campaign is the step, and three of four are done", () => {
    const ready = { ...empty, mail: live, clients: { total: 3, withEmail: 3 }, signature: { companyName: "Kofe Bağı", address: "Bakı" } }
    expect(states(ready)).toEqual(["mail:done", "clients:done", "signature:done", "first:todo*"])
    expect(firstStepsPlan(ready)).toMatchObject({ done: 3, ready: true })
  })

  it("the campaign stays locked while the mail waits, even with everything else done", () => {
    const waiting = { ...empty, mail: { state: "pending" as const, domain: "kofebagi.az", fromEmail: "salam@kofebagi.az" }, clients: { total: 3, withEmail: 3 }, signature: { companyName: "K", address: "B" } }
    expect(states(waiting)).toEqual(["mail:waiting", "clients:done", "signature:done", "first:locked"])
  })
})

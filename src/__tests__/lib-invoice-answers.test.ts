/**
 * What a customer may say on the page of an invoice and what it means for the company (src/lib/invoices/answers.ts): the
 * days it takes, what waits for a person, when the reminders are held and which day the money is expected.
 */
import { describe, expect, it } from "vitest"
import { accountText, dayAfter, expectedDay, holdsReminders, payDetails, readAnswerInput, standing, type InvoiceAnswer } from "@/lib/invoices/answers"

const TODAY = "2026-12-28"
const said = (over: Partial<InvoiceAnswer>): InvoiceAnswer => ({ id: "a", kind: "paid", state: "open", day: TODAY, text: null, file: null, reply: null, repliedAt: null, at: "2026-12-28T10:00:00.000Z", ...over })

describe("what is taken from the page", () => {
  it.each([
    [{ kind: "paid", day: TODAY }, { kind: "paid", day: TODAY }],
    [{ kind: "paid", day: dayAfter(TODAY, -60) }, { kind: "paid", day: "2026-10-29" }],
    // Nobody has paid tomorrow, and a payment of last year is not found by its day.
    [{ kind: "paid", day: dayAfter(TODAY, 1) }, "DAY"], [{ kind: "paid", day: dayAfter(TODAY, -61) }, "DAY"],
    [{ kind: "later", day: TODAY }, { kind: "later", day: TODAY }], [{ kind: "later", day: dayAfter(TODAY, 90) }, { kind: "later", day: "2027-03-28" }],
    [{ kind: "later", day: dayAfter(TODAY, -1) }, "DAY"], [{ kind: "later", day: dayAfter(TODAY, 91) }, "DAY"],
    [{ kind: "later", day: "2027-02-30" }, "DAY"], [{ kind: "later", day: "tomorrow" }, "DAY"], [{ kind: "later" }, "DAY"],
    [{ kind: "question", text: "  Akt?\r\nBax  " }, { kind: "question", text: "Akt?\nBax" }], [{ kind: "question", text: "   " }, "TEXT"], [{ kind: "question", text: "x".repeat(1001) }, "TEXT"],
    [{ kind: "status", day: TODAY }, "KIND"], [{}, "KIND"],
  ])("%j → %j", (asked, read) => expect(readAnswerInput(asked, TODAY)).toEqual(read))
})

describe("how things stand", () => {
  const facts = { today: TODAY, paidAt: null }
  it("nothing was said, or it was taken back, answered or replaced — nothing waits", () => {
    expect(standing([], facts)).toBeNull()
    expect(standing(undefined, facts)).toBeNull()
    for (const state of ["withdrawn", "replaced", "answered"] as const) expect(standing([said({ state })], facts)).toBeNull()
  })

  it("«we have paid» holds the reminders and is expected today", () => {
    const now = standing([said({})], facts)
    expect(now).toMatchObject({ passed: false, answer: { kind: "paid" } })
    expect([holdsReminders(now), expectedDay(now, TODAY)]).toEqual([true, TODAY])
  })

  it("the promised day itself is still waited for; the next one is a broken promise", () => {
    const promise = said({ kind: "later", day: "2026-12-31" })
    const on = (today: string) => { const now = standing([promise], { today, paidAt: null }); return [now?.passed, holdsReminders(now), expectedDay(now, today)] }
    expect(on("2026-12-31")).toEqual([false, true, "2026-12-31"])
    expect(on("2027-01-01")).toEqual([true, false, null])
  })

  it("a payment recorded after the word is what it was about; an earlier one is not", () => {
    expect(standing([said({})], { today: TODAY, paidAt: "2026-12-28T12:00:00.000Z" })).toBeNull()
    expect(standing([said({})], { today: TODAY, paidAt: "2026-12-20T12:00:00.000Z" })).not.toBeNull()
  })

  it("a question nobody has answered comes before the word on the money — the oldest of them first", () => {
    const now = standing([said({ id: "money" }), said({ id: "q2", kind: "question", at: "2026-12-28T12:00:00.000Z" }), said({ id: "q1", kind: "question", at: "2026-12-28T11:00:00.000Z" })], { today: TODAY, paidAt: "2026-12-28T13:00:00.000Z" })
    expect(now?.answer.id).toBe("q1")
    expect([holdsReminders(now), expectedDay(now, TODAY)]).toEqual([true, null])
  })
})

it("the details of a transfer: an IBAN in fours, another account as written, none — nothing to copy", () => {
  const seller = { name: "Nümunə", voen: "1", account: "az00 nmbk 0000 0000 0019 4400 0123", bank: "B", bankCode: "505999", bankSwift: "" }
  expect(payDetails(seller)?.account).toBe("az00nmbk00000000001944000123")
  expect(accountText("az00nmbk00000000001944000123")).toBe("AZ00 NMBK 0000 0000 0019 4400 0123")
  expect(accountText("40702-810")).toBe("40702-810")
  expect(payDetails({ ...seller, account: "" })).toBeNull()
})

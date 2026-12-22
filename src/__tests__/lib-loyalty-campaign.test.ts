/**
 * Receipt campaigns — the pure rules: which printed line is a campaign product,
 * when a receipt is accepted, refused or left to a person, what makes two
 * photos one receipt, and that the box never gives more than there is.
 */
import { describe, expect, it } from "vitest"
import { fiscalKey, judgeReceipt, normaliseRead, sameReceipt, type ReceiptRead } from "@/lib/loyalty/campaign/check"
import { newPrizeCode, prizeOfRoll, readPrizeCode } from "@/lib/loyalty/campaign/draw"
import { chanceFromPercent, productOfLine, readCampaignRules, rulesChanges } from "@/lib/loyalty/campaign/rules"

const products = [
  { id: "t1", name: "Brend çay 100 q", printed: ["CAY BREND 100Q", "ÇAY BR. 100"] },
  { id: "t2", name: "Brend çay 250 q", printed: ["CAY BREND 250Q"] },
]
const rules = { startsOn: "2027-01-15", endsOn: "2027-02-28", minItems: 3, products }
const receipt = (over: Partial<ReceiptRead> = {}): ReceiptRead => ({
  readable: true, handwritten: false, store: "Nur market", day: "2027-01-20", time: "12:30", number: "114", fiscalId: "4xWnBxTrMQ8f", total: "12.40",
  items: [{ text: "CAY BREND 100Q", quantity: 3, guess: 1 }], ...over,
})
const judge = (read: ReceiptRead | null, over: Partial<Parameters<typeof judgeReceipt>[0]> = {}) => judgeReceipt({ read, rules, today: "2027-01-20", used: false, manyNumbers: false, ...over })

describe("which printed line is a campaign product", () => {
  it.each([
    ["CAY BREND 100Q", "t1"],
    ["Çay Brend 100 q.", "t1"],
    ["ÇAY BR.100 ƏDƏD", "t1"],
    ["CAY BREND 250Q", "t2"],
    ["Brend çay 100 q", "t1"],
    // Another size, another brand, a number glued to more digits: not ours.
    ["CAY BREND 1000Q", null],
    ["CAY AZERCAY 100Q", null],
    ["Ç", null],
  ])("%s → %s", (line, id) => expect(productOfLine(line, products)).toBe(id))
})

describe("accepted, refused, or left to a person", () => {
  it("accepts a readable receipt of the campaign's days with enough products", () => expect(judge(receipt())).toMatchObject({ status: "approved", checks: { found: 3 } }))
  it.each([
    ["too few products", receipt({ items: [{ text: "CAY BREND 100Q", quantity: 2, guess: 1 }] }), "too_few"],
    ["bought before the campaign", receipt({ day: "2027-01-14" }), "day_out"],
    ["bought «tomorrow»", receipt({ day: "2027-01-21" }), "day_out"],
  ])("refuses: %s", (_, read, reason) => expect(judge(read)).toMatchObject({ status: "rejected", reason }))
  it.each([
    ["the reader did not answer", null, "not_read"],
    ["blurred", receipt({ readable: false }), "unreadable"],
    ["written by hand", receipt({ handwritten: true }), "handwritten"],
    ["no date", receipt({ day: null }), "no_day"],
    ["nothing tells it from another receipt", receipt({ fiscalId: null, number: null }), "no_number"],
    // The reader's guess alone never accepts a receipt.
    ["only the reader thinks it is our product", receipt({ items: [{ text: "QARA CAY BRD", quantity: 3, guess: 1 }] }), "product_unsure"],
  ])("leaves to a person: %s", (_, read, reason) => expect(judge(read)).toMatchObject({ status: "review", reason }))
  it("leaves to a person the receipts of a phone with many numbers", () => expect(judge(receipt(), { manyNumbers: true })).toMatchObject({ status: "review", reason: "many_numbers" }))
  it("refuses a used receipt whatever else is wrong with it", () => expect(judge(null, { used: true })).toMatchObject({ status: "rejected", reason: "duplicate" }))
})

describe("two photos of one receipt", () => {
  it("one fiscal number, letters a camera confuses", () => {
    expect(fiscalKey("4xWnBxTrMQ8f")).toBe(fiscalKey("4XWN8XTRM08F"))
    expect(sameReceipt(receipt(), receipt({ fiscalId: "4XWN8XTRMO8f", time: null }))).toBe(true)
  })
  it("a fiscal number read with a mistake: same day, time and total", () => {
    expect(sameReceipt(receipt(), receipt({ fiscalId: "4xWnBxTrMQ9f" }))).toBe(true)
    expect(sameReceipt(receipt(), receipt({ fiscalId: "4xWnBxTrMQ9f", total: "12.50" }))).toBe(false)
  })
  it("near fiscal numbers with receipt numbers of their own are two receipts", () => {
    expect(sameReceipt(receipt({ fiscalId: "FiscalNr0001w" }), receipt({ fiscalId: "FiscalNr0002w", number: "115" }))).toBe(false)
  })
  it("two people who bought the same at one till are two receipts", () => {
    expect(sameReceipt(receipt(), receipt({ fiscalId: "7kPqLmNvYt2h", number: "115" }))).toBe(false)
    expect(sameReceipt(receipt({ fiscalId: null }), receipt({ fiscalId: null, number: "115" }))).toBe(false)
  })
})

it("the reader's answer of a wrong shape is «not on the receipt»", () => {
  expect(normaliseRead({ readable: true, handwritten: false, date: "20.01.2027", time: "9:05", total: "12,4", number: "", items: [{ text: "ÇAY", quantity: -4, product: "x" }, { quantity: 2 }] }))
    .toMatchObject({ readable: true, day: null, time: "09:05", total: "12.40", number: null, items: [{ text: "ÇAY", quantity: 1, guess: 0 }] })
  expect(normaliseRead({ readable: true, items: [] }).readable).toBe(false)
})

describe("the box", () => {
  const prizes = [
    { id: "p1", name: "Qulaqlıq", total: 2, chance: 1_000, daily: 1 },
    { id: "p2", name: "Çanta", total: 100, chance: 4_000, daily: 50 },
  ]
  const none = new Map<string, number>()
  it("gives each prize its own share of the rolls", () => {
    const seen = { p1: 0, p2: 0, none: 0 }
    for (let roll = 0; roll < 10_000; roll++) seen[(prizeOfRoll(prizes, { inAll: none, today: none }, roll)?.id ?? "none") as keyof typeof seen]++
    expect(seen).toEqual({ p1: 1_000, p2: 4_000, none: 5_000 })
  })
  it("a prize that ran out, or reached its day, is not drawn — and its share goes to nobody", () => {
    expect(prizeOfRoll(prizes, { inAll: new Map([["p1", 2]]), today: none }, 0)).toBeNull()
    expect(prizeOfRoll(prizes, { inAll: new Map([["p1", 1]]), today: new Map([["p1", 1]]) }, 999)).toBeNull()
    expect(prizeOfRoll(prizes, { inAll: new Map([["p1", 2]]), today: none }, 1_000)?.id).toBe("p2")
  })
  it("a code is read as it is typed", () => {
    const code = newPrizeCode()
    expect(readPrizeCode(` ${code.toLowerCase().replace("-", " ")}`)).toBe(code)
    expect(readPrizeCode("A7KX-93M")).toBeNull()
    expect(readPrizeCode("O0I1-LLLL")).toBeNull()
  })
})

describe("the rules", () => {
  const body = {
    startsOn: "2027-01-15", endsOn: "2027-02-28", collectUntil: "2027-03-31", minItems: 3, dailyReceipts: 3,
    products: [{ name: "Brend çay" }], prizes: [{ name: "Çanta", total: 10, chance: 250, daily: 2 }],
  }
  it("a percent is a whole number of hundredths", () => {
    expect(["2,5", "0.01", "100", "2,555", "101", "", "abc"].map(chanceFromPercent)).toEqual([250, 1, 10_000, null, null, null, null])
  })
  it.each([
    ["days", { endsOn: "2027-01-01" }],
    ["days", { startsOn: "2027-02-30" }],
    ["collect", { collectUntil: "2027-02-01" }],
    ["products", { products: [] }],
    ["prize_total", { prizes: [{ name: "Çanta", total: 0, chance: 250, daily: 2 }] }],
    ["chance_sum", { prizes: [{ name: "a", total: 1, chance: 6_000, daily: 1 }, { name: "b", total: 1, chance: 6_000, daily: 1 }] }],
  ])("%s", (problem, over) => expect(readCampaignRules({ ...body, ...over })).toMatchObject({ ok: false, problem }))
  it("a new prize never takes the id of a removed one", () => {
    const ids = Array.from({ length: 50 }, () => {
      const read = readCampaignRules(body)
      return read.ok ? read.rules.prizes[0].id : ""
    })
    expect(new Set(ids).size).toBe(50)
    expect(ids.every((id) => /^p[a-z0-9]{8}$/.test(id))).toBe(true)
  })
  it("a prize keeps its id through an edit, and the change says what changed", () => {
    const before = readCampaignRules(body)
    if (!before.ok) throw new Error(before.problem)
    const after = readCampaignRules({ ...body, products: before.rules.products, prizes: [{ name: "Termos", total: 5, chance: 100, daily: 1 }, { ...before.rules.prizes[0], total: 20 }] })
    if (!after.ok) throw new Error(after.problem)
    expect(after.rules.prizes[1].id).toBe(before.rules.prizes[0].id)
    expect(rulesChanges(before.rules, after.rules)).toEqual([
      { what: "prize_added", name: "Termos", to: 5 },
      { what: "prize_total", name: "Çanta", from: 10, to: 20 },
    ])
  })
})

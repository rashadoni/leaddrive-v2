/**
 * Receipt campaigns — the pure rules: which printed line is a campaign product,
 * when a receipt is accepted, refused or left to a person, what makes two
 * photos one receipt, and that the box never gives more than there is.
 */
import { describe, expect, it } from "vitest"
import { fiscalKey, judgeReceipt, normaliseRead, sameReceipt, type ReceiptRead } from "@/lib/loyalty/campaign/check"
import { newPrizeCode, prizeOfRoll, readPrizeCode } from "@/lib/loyalty/campaign/draw"
import { priceReport, withRival, type CampaignRival, type PriceLine } from "@/lib/loyalty/campaign/prices"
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

describe("figures that slipped to the neighbouring product", () => {
  // Haiku's own answers to one tilted receipt, 2026-12-24: tea 1 × 7.45, bread 2 × 0.70, eggs 1 × 2.95, cola 4 × 1.20 = 16.60.
  const row = (text: string, quantity: number, price: string, sum: string) => ({ text, quantity, price, sum, product: 0 })
  const slippedRows = [row("ÇAY BREND 100Q", 1, "7.45", "7.45"), row("ÇÖRƏK ZAVOD", 1, "7.45", "7.45"), row("YUMURTA 10-LU", 2, "0.70", "1.40"), row("KOLA 0.5L", 1, "2.95", "2.95")]
  const read = (items: unknown[], total = "16.60") => normaliseRead({ readable: true, handwritten: false, date: "2027-01-20", time: "10:00", fiscalId: "Hq7WnR3cYd0P", total, items })
  it.each([
    ["figures left with no name", [...slippedRows, row("", 4, "1.20", "4.80")]],
    ["figures given as a name", [...slippedRows, row("4.000 x 1.20", 4, "1.20", "4.80")]],
    ["the last name told twice", [...slippedRows, row("KOLA 0.5L", 4, "1.20", "4.80")]],
    ["a name left with no figures", [{ text: "ÇAY BREND 100Q", quantity: 1, price: "", sum: "", product: 1 }, row("ÇÖRƏK ZAVOD", 1, "7.45", "7.45"), row("YUMURTA 10-LU", 2, "0.70", "1.40"), row("KOLA 0.5L", 1, "2.95", "2.95"), row("KOLA 0.5L", 4, "1.20", "4.80")]],
    ["only the quantities moved", [row("ÇAY BREND 100Q", 1, "7.45", "7.45"), row("ÇÖRƏK ZAVOD", 1, "0.70", "1.40"), row("YUMURTA 10-LU", 2, "2.95", "2.95"), row("KOLA 0.5L", 1, "1.20", "4.80")]],
  ])("%s: a person counts, and no price is kept", (_, items) => {
    const result = read(items)
    expect(result.items.every((item) => item.price === null)).toBe(true)
    expect(judge(result)).toMatchObject({ status: "review", reason: "lines_slipped", checks: { items: "unsure" } })
  })
  it.each([
    ["two equal purchases in a row", [row("ÇAY", 1, "2.00", "2.00"), row("QƏND", 1, "2.00", "2.00")], "4.00"],
    ["a discount off the total", [row("ÇAY", 1, "4.90", "4.90"), row("SÜD", 3, "2.30", "6.90")], "10.62"],
    ["two kilos on the scales", [row("ÇAY", 1, "4.90", "4.90"), { ...row("KARTOF", 1, "1.80", "3.60"), weighed: true }], "8.50"],
    ["a gift printed at zero", [row("ÇAY", 2, "4.90", "9.80"), row("STƏKAN", 1, "0.00", "0.00")], "9.80"],
    ["only the sums printed", [{ text: "ÇAY", quantity: 3, sum: "14.70", product: 0 }], "14.70"],
    ["no total on the paper", [row("ÇAY", 1, "2.00", "2.00"), row("QƏND", 1, "2.00", "2.00")], ""],
  ])("an honest receipt stays one: %s", (_, items, total) => expect(read(items, total).slipped).toBeUndefined())
})

describe("the price of one piece", () => {
  const priceOf = (item: Record<string, unknown>) => normaliseRead({ readable: true, items: [{ text: "ÇAY", ...item }] }).items[0].price
  it.each([
    ["one piece", { quantity: 1, price: "4.90", sum: "4.90" }, "4.90"],
    ["three pieces, both figures printed", { quantity: 3, price: "4.90", sum: "14.70" }, "4.90"],
    ["three pieces, only the sum printed", { quantity: 3, sum: "14,70" }, "4.90"],
    ["the sum given as the price too", { quantity: 3, price: "14.70", sum: "14.70" }, "4.90"],
    ["a discount off the sum: the shelf still asks its price", { quantity: 1, price: "4.90", sum: "3.90" }, "4.90"],
    ["with the currency", { quantity: 1, price: "4.90 ₼" }, "4.90"],
    ["by weight there is no price of a piece", { quantity: 1, weighed: true, price: "12.00", sum: "4.10" }, null],
    ["nothing printed", { quantity: 1 }, null],
    ["a free line", { quantity: 1, price: "0.00", sum: "0.00" }, null],
    ["not a price", { quantity: 1, price: "4.9.0" }, null],
  ])("%s", (_, item, price) => expect(priceOf(item)).toBe(price))
  it("a price decides nothing about the receipt", () => {
    expect(judge(receipt({ items: [{ text: "CAY BREND 100Q", quantity: 3, guess: 1, price: null }] })).status).toBe("approved")
  })
})

describe("who sells at what price", () => {
  const rival: CampaignRival = { id: "r1", name: "ROYAL CAY 100Q", printed: ["ROYAL CAY 100Q"], against: "t1" }
  let entry = 0
  const bought = (store: string, items: Array<[string, string | null]>, over: Partial<PriceLine> = {}): PriceLine[] => {
    entry += 1
    return items.map(([text, price]) => ({ entry: `e${entry}`, store, address: null, day: "2027-01-20", text, quantity: 1, price, ...over }))
  }
  const report = (lines: PriceLine[], rivals = [rival]) => priceReport(lines, products, rivals, new Set(lines.map((line) => line.entry)).size)

  it("puts the store where the rival undercuts the most first, and says by how much", () => {
    const { products: [tea], receipts, priced } = report([
      ...bought("Araz", [["CAY BREND 100Q", "4.90"], ["ROYAL CAY 100Q", "4.70"]]),
      ...bought("Bravo", [["CAY BREND 100Q", "5.60"], ["ROYAL CAY 100Q", "4.40"]]),
      ...bought("Oba", [["CAY BREND 100Q", "4.50"], ["ROYAL CAY 100Q", "4.80"]]),
      ...bought("Bazarstore", [["CAY BREND 100Q", "5.00"]]),
      ...bought("Neptun", [["ROYAL CAY 100Q", "4.60"]]),
    ])
    expect(tea.stores.map((row) => [row.name, row.gap])).toEqual([["Bravo", 1.2], ["Araz", 0.2], ["Oba", -0.3], ["Bazarstore", null], ["Neptun", null]])
    expect(tea).toMatchObject({ low: 4.5, high: 5.6, compared: 3, cheaper: 2 })
    expect([receipts, priced]).toEqual([5, 5])
  })
  it("a store shows the price of its last day, and between what it has moved", () => {
    const { products: [tea] } = report([
      ...bought("Araz", [["CAY BREND 100Q", "4.50"]], { day: "2027-01-16" }),
      ...bought("Araz", [["CAY BREND 100Q", "4.90"]], { day: "2027-01-22" }),
      ...bought("Araz", [["CAY BREND 100Q", "3.90"]], { day: "2027-01-10" }),
    ])
    expect(tea.stores).toHaveLength(1)
    expect(tea.stores[0].own).toEqual({ price: 4.9, low: 3.9, high: 4.9, day: "2027-01-22", receipts: 3 })
  })
  it("one chain at two addresses is two stores; one address photographed twice is one", () => {
    const { products: [tea] } = report([
      ...bought("Zəfəran Aptek MMC", [["CAY BREND 100Q", "4.90"]], { address: "Bakı ş., Nizami küç. 12" }),
      ...bought("ZƏFƏRAN APTEK", [["CAY BREND 100Q", "4.90"]], { address: "BAKI Ş. NİZAMİ KÜÇ 12" }),
      ...bought("Zəfəran Aptek MMC", [["CAY BREND 100Q", "5.40"]], { address: "Bakı ş., Nizami küç. 48" }),
    ])
    expect(tea.stores.map((row) => row.own?.receipts).sort()).toEqual([1, 2])
  })
  it("a line without a price or without a store names no price, and is still counted in the basket", () => {
    const made = report([...bought("Araz", [["CAY BREND 100Q", null], ["CÖRƏK", null]]), ...bought("", [["CAY BREND 100Q", "4.90"], ["CÖRƏK", "0.70"]])])
    expect(made.products[0].stores).toEqual([])
    expect(made.others).toEqual([{ key: "corek", text: "CÖRƏK", receipts: 2, share: 100, low: 0.7, high: 0.7 }])
  })
  it("our product stays ours whatever a rival is called, and a rival is not in «what else was bought»", () => {
    const made = report([...bought("Araz", [["CAY BREND 100Q", "4.90"], ["ROYAL CAY 100Q", "4.70"], ["SÜD 1L", "2.10"]])], [rival, { id: "r2", name: "CAY BREND 100Q", printed: [], against: "t2" }])
    expect(made.products[0].stores[0].own?.price).toBe(4.9)
    expect(made.others.map((row) => row.text)).toEqual(["SÜD 1L"])
  })
  it("a rival is marked by a line of the list, gets a second spelling, and is never our own product", () => {
    const first = withRival([], products, { text: " ROYAL  CAY 100Q ", against: "t1", same: undefined, id: "r1" })
    expect(first).toMatchObject({ ok: true, rivals: [{ id: "r1", name: "ROYAL CAY 100Q", printed: ["ROYAL CAY 100Q"], against: "t1" }] })
    const rivals = first.ok ? first.rivals : []
    expect(withRival(rivals, products, { text: "ROYAL CAY 100Q", against: "t1", same: undefined, id: "r2" })).toMatchObject({ ok: true, rivals })
    expect(withRival(rivals, products, { text: "RYL TEA 100", against: undefined, same: "r1", id: "r3" })).toMatchObject({ ok: true, rivals: [{ id: "r1", printed: ["ROYAL CAY 100Q", "RYL TEA 100"] }] })
    expect(withRival(rivals, products, { text: "ÇAY BREND 250 q", against: "t1", same: undefined, id: "r4" })).toEqual({ ok: false, problem: "ours" })
    expect(withRival(rivals, products, { text: "SÜD", against: "t9", same: undefined, id: "r5" })).toEqual({ ok: false, problem: "against" })
    expect(withRival(rivals, products, { text: "SÜD", against: undefined, same: "r9", id: "r6" })).toEqual({ ok: false, problem: "same" })
    expect(withRival(rivals, products, { text: " . ", against: "t1", same: undefined, id: "r7" })).toEqual({ ok: false, problem: "text" })
  })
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

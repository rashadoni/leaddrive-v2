// «CRM запомнит ваш ответ» (owner 2026-12-27): the same movement of the bank is known again by who, by what and by the side —
// without the number and the month's name — and only when the last answers agree. It is an offer, never an answer.
import { describe, expect, it } from "vitest"
import { rememberedAnswer, type PastAnswer, type SaidLine } from "@/lib/finance/bank-statement/memory"

const line = (over: Partial<SaidLine> = {}): SaidLine => ({ direction: "out", counterpartyName: null, counterpartyTaxId: null, counterpartyAccount: null, purpose: null, ...over })
const said = (category: PastAnswer["category"], bookedAt: string, over: Partial<SaidLine> = {}): PastAnswer => ({ ...line(over), category, bookedAt })

describe("the bank's own fee", () => {
  const november = said("fee", "2026-11-28", { purpose: "Xidmət haqqı, noyabr 2026" })
  it("is known the next month: the name of the month and the numbers do not matter", () => {
    expect(rememberedAnswer(line({ purpose: "Xidmət haqqı, dekabr 2026" }), [november])).toEqual({ category: "fee", on: "2026-11-28" })
    expect(rememberedAnswer(line({ purpose: "Комиссия за декабрь" }), [said("fee", "2026-11-28", { purpose: "Комиссия за ноябрь" })])?.category).toBe("fee")
  })
  it("is not taken for money that came in, nor for other words", () => {
    expect(rememberedAnswer(line({ direction: "in", purpose: "Xidmət haqqı" }), [november])).toBeNull()
    expect(rememberedAnswer(line({ purpose: "Kart hesablarına köçürmə" }), [november])).toBeNull()
    expect(rememberedAnswer(line({ purpose: "Xidmət haqqı", counterpartyName: "Nümunə Servis MMC" }), [november])).toBeNull()
  })
  it("a line that says neither who nor what for is never guessed", () => {
    expect(rememberedAnswer(line(), [said("fee", "2026-11-28")])).toBeNull()
    expect(rememberedAnswer(line({ purpose: "№ 12 2026" }), [said("fee", "2026-11-28", { purpose: "№ 11 2026" })])).toBeNull()
  })
})

describe("who it was", () => {
  it("is the VÖEN first, then the account, then the name", () => {
    const past = [said("tax", "2026-11-20", { counterpartyTaxId: "1234567890", counterpartyName: "DVX", purpose: "ƏDV ödənişi" })]
    expect(rememberedAnswer(line({ counterpartyTaxId: "1234567890", counterpartyName: "Dövlət Vergi Xidməti", purpose: "ƏDV ödənişi" }), past)?.category).toBe("tax")
    expect(rememberedAnswer(line({ counterpartyTaxId: "9999999999", counterpartyName: "DVX", purpose: "ƏDV ödənişi" }), past)).toBeNull()
    const byAccount = [said("salary", "2026-11-05", { counterpartyAccount: "AZ21 NABZ 0000", purpose: "Əmək haqqı" })]
    expect(rememberedAnswer(line({ counterpartyAccount: "AZ21NABZ0000", purpose: "Əmək haqqı" }), byAccount)?.category).toBe("salary")
  })
})

describe("answers that disagree", () => {
  const as = (category: PastAnswer["category"], on: string) => said(category, on, { counterpartyName: "Əməkdaşlar", purpose: "Köçürmə" })
  it("offer nothing; three that agree again do", () => {
    const now = line({ counterpartyName: "Əməkdaşlar", purpose: "Köçürmə" })
    expect(rememberedAnswer(now, [as("salary", "2026-11-05"), as("expense", "2026-10-05")])).toBeNull()
    expect(rememberedAnswer(now, [as("salary", "2026-12-05"), as("salary", "2026-11-05"), as("salary", "2026-10-05"), as("expense", "2026-09-05")])).toEqual({ category: "salary", on: "2026-12-05" })
  })
})

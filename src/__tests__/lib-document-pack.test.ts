/**
 * «Создать документы» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): what the pack makes, what
 * stops it, which contracts get it, and when «Что сделать сейчас» offers it. Pure rules, the same ones the screen and
 * the route ask.
 */
import { describe, expect, it } from "vitest"
import {
  chosenDocuments,
  contractTookEffect,
  defaultActDate,
  documentSigningRefusal,
  netPriceForGross,
  packChoice,
  packDocumentLines,
  packProblem,
  packStatusRefusal,
  packValueLineName,
} from "@/lib/clm/document-pack"
import { nextStepOf } from "@/lib/clm/simple-card"

const LINES = [
  { name: "Внедрение CRM", quantity: 1, unitPrice: 2500 },
  { name: "Обучение сотрудников", quantity: 3, unitPrice: 400 },
]

describe("what the pack makes", () => {
  it("an act is made from the invoice: without the invoice there is no act", () => {
    expect(packChoice({ protocol: true, invoice: false, act: true })).toEqual({ protocol: true, invoice: false, act: false })
    expect(chosenDocuments(packChoice({ protocol: true, invoice: true, act: true }))).toEqual(["protocol", "invoice", "act"])
    expect(chosenDocuments(packChoice({}))).toEqual([])
  })

  it("names and money are written as the documents keep them", () => {
    expect(packDocumentLines([{ name: "  Перенос данных ", unit: " ", quantity: 1.23456, unitPrice: 600.005 }])).toEqual([
      { productId: null, name: "Перенос данных", unit: null, quantity: 1.235, unitPrice: 600.01 },
    ])
  })

  it("the line for the contract's value names the contract and its number, not the counterparty (prod walk 2026-12-04)", () => {
    // The wizard names a contract «<template> — <counterparty>»: that tail read in the invoice as the thing sold.
    expect(packValueLineName("Xidmət müqaviləsi — «Xəzər Logistika» MMC", "2026-001", ["«Xəzər Logistika» MMC", null])).toBe("Xidmət müqaviləsi № 2026-001")
    expect(packValueLineName("Аренда офиса — Ниджат Алиев", "2026-002", [null, "Ниджат Алиев"])).toBe("Аренда офиса № 2026-002")
    // a title the person wrote stays theirs; the number is not written twice
    expect(packValueLineName("Поддержка сайта", "2026-003", ["«Xəzər Logistika» MMC"])).toBe("Поддержка сайта № 2026-003")
    expect(packValueLineName("Договор № 2026-004 на поддержку", "2026-004", [])).toBe("Договор № 2026-004 на поддержку")
    // a contract named only by its counterparty keeps that name rather than becoming empty
    expect(packValueLineName("«Xəzər Logistika» MMC", "2026-005", ["«Xəzər Logistika» MMC"])).toBe("«Xəzər Logistika» MMC № 2026-005")
  })

  it("the contract's amount includes VAT: the line's price is the amount less its VAT, to the cent", () => {
    // Prod walk 2026-12-04: 1 000 went in as the price, the VAT on top, the invoice came to 1 180.
    expect(netPriceForGross(1000, 0.18)).toBe(847.46)
    // the total as the documents compute it: VAT on the rounded price (documentTotals)
    const totalOf = (price: number) => Math.round((price + Math.round(price * 0.18 * 100) / 100) * 100)
    // every amount up to 5 000,00 in steps of 0,37: exact, or a cent under — never over what was signed
    let exact = 0, under = 0
    for (let cents = 1; cents <= 500000; cents += 37) {
      const diff = totalOf(netPriceForGross(cents / 100, 0.18)) - cents
      expect([0, -1]).toContain(diff)
      if (diff === 0) exact++
      else under++
    }
    expect(exact).toBeGreaterThan(under * 5)
    // 2 000,00 has no exact price at 18 %: 1 694,91 → 1 999,99, the next cent → 2 000,01
    expect(netPriceForGross(2000, 0.18)).toBe(1694.91)
    expect(totalOf(1694.91)).toBe(199999)
    // without VAT the price is the amount; nothing to price is nothing
    expect(netPriceForGross(1000, 0)).toBe(1000)
    expect(netPriceForGross(0, 0.18)).toBe(0)
  })

  it("the act is dated the last day of the month the pack is made in", () => {
    expect(defaultActDate(new Date("2026-12-04T10:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-31")
    expect(defaultActDate(new Date("2027-02-10T23:00:00Z")).toISOString().slice(0, 10)).toBe("2027-02-28")
  })
})

describe("what stops the pack", () => {
  const all = packChoice({ protocol: true, invoice: true, act: true })

  it("nothing ticked, no lines, a line without a name, quantity or price — each with the line it is about", () => {
    expect(packProblem(LINES, packChoice({}))).toEqual({ code: "NO_DOCUMENTS" })
    expect(packProblem([], all)).toEqual({ code: "NO_LINES" })
    expect(packProblem([LINES[0], { name: " ", quantity: 1, unitPrice: 1 }], all)).toEqual({ code: "LINE_NAME", line: 1 })
    expect(packProblem([{ name: "X", quantity: 0, unitPrice: 1 }], all)).toEqual({ code: "LINE_QUANTITY", line: 0 })
    expect(packProblem([{ name: "X", quantity: 1, unitPrice: Number.NaN }], all)).toEqual({ code: "LINE_PRICE", line: 0 })
    expect(packProblem([{ name: "X", quantity: 1, unitPrice: -5 }], all)).toEqual({ code: "LINE_PRICE", line: 0 })
  })

  it("an invoice for nothing is not made, a protocol with a price still to agree is", () => {
    const free = [{ name: "X", quantity: 1, unitPrice: 0 }]
    expect(packProblem(free, all)).toEqual({ code: "NOTHING_TO_PAY" })
    expect(packProblem(free, packChoice({ protocol: true }))).toBeNull()
    expect(packProblem(LINES, all)).toBeNull()
  })
})

describe("which contracts get the pack, and what waits for the contract", () => {
  it("a contract being written, agreed or in force gets it; one that is over does not", () => {
    for (const status of ["draft", "pending_approval", "approved", "active", "renewing"]) expect(packStatusRefusal(status)).toBeNull()
    for (const status of ["rejected", "cancelled", "terminated", "expired", "renewed"]) expect(packStatusRefusal(status)).toBe("CONTRACT_CLOSED")
  })

  it("an invoice goes to the client and an act is signed only once the contract has taken effect — as «Выставить счёт»", () => {
    for (const status of ["draft", "pending_approval", "rejected", "cancelled"]) expect(contractTookEffect(status)).toBe(false)
    for (const status of ["approved", "active", "renewing", "expired", "terminated"]) expect(contractTookEffect(status)).toBe(true)
    expect(contractTookEffect(null)).toBe(true)
  })
})

describe("«Что сделать сейчас» offers the pack first", () => {
  const who = { isAdmin: true, canWrite: true, canInvoice: true }

  it("a fresh draft without documents: «Создать документы», then the step it had", () => {
    expect(nextStepOf({ stage: "draft", ...who, documents: "none" })).toEqual({ text: "nextMakeDocuments", why: "nextMakeDocumentsWhy", actions: ["make_documents", "send_for_signature", "paper"] })
    expect(nextStepOf({ stage: "draft", ...who, isAdmin: false, documents: "none" })?.actions).toEqual(["make_documents", "ask_approval"])
    expect(nextStepOf({ stage: "approved", ...who, isAdmin: false, documents: "none" })?.actions).toEqual(["make_documents", "send_for_signature", "paper"])
  })

  it("without «Finance» the sentence says the annex alone", () => {
    expect(nextStepOf({ stage: "draft", ...who, canInvoice: false, documents: "none" })?.why).toBe("nextMakeProtocolWhy")
  })

  it("documents there, not read yet, a reader, a contract out for signing — the step is as before", () => {
    expect(nextStepOf({ stage: "draft", ...who, documents: "some" })?.text).toBe("nextDraftDirector")
    expect(nextStepOf({ stage: "draft", ...who, documents: null })?.text).toBe("nextDraftDirector")
    expect(nextStepOf({ stage: "draft", isAdmin: false, canWrite: false, canInvoice: false, documents: "none" })?.text).toBe("nextDraftReader")
    expect(nextStepOf({ stage: "signing", ...who, documents: "none" })?.text).toBe("nextSigning")
  })
})

describe("when a document of the chain may be signed", () => {
  it("a price protocol: under an agreed contract or one in force — not a draft's, not a closed contract's", () => {
    for (const status of ["approved", "active", "renewing"]) expect(documentSigningRefusal("price_protocol", status)).toBeNull()
    for (const status of ["draft", "pending_approval"]) expect(documentSigningRefusal("price_protocol", status)).toBe("CONTRACT_NOT_SIGNED")
    for (const status of ["cancelled", "rejected", "terminated", "expired", "renewed"]) expect(documentSigningRefusal("price_protocol", status)).toBe("CONTRACT_CLOSED")
  })

  it("an act: once the contract has taken effect, and still after it ended — the work was done under it", () => {
    for (const status of ["approved", "active", "renewing", "terminated", "expired"]) expect(documentSigningRefusal("acceptance_act", status)).toBeNull()
    for (const status of ["draft", "pending_approval", "rejected", "cancelled"]) expect(documentSigningRefusal("acceptance_act", status)).toBe("CONTRACT_NOT_SIGNED")
  })

  it("an amendment is not this rule's: the routes ask for a contract in force", () => {
    expect(documentSigningRefusal("amendment", "draft")).toBeNull()
  })
})

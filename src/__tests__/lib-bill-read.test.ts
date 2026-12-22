/**
 * «Счёт поставщика из файла» (owner 2026-12-21): what the reader returned, as the bill's form can hold it. A value
 * that does not pass its check is dropped and named — it is never put into the form as a guess.
 */
import { describe, expect, it } from "vitest"
import { billReadGaps, normaliseBillRead, readCurrency, readDay, readSum } from "@/lib/finance/bill-read"

const TODAY = "2026-12-21"

describe("a day read from a bill", () => {
  it("is a calendar day as a date field holds it", () => {
    expect(readDay("2026-12-18")).toBe("2026-12-18")
    expect(readDay("18.12.2026")).toBe("2026-12-18")
    expect(readDay("8/1/2027")).toBe("2027-01-08")
  })
  it("is nothing when it is not a day of the calendar", () => {
    expect(readDay("31.02.2026")).toBeNull()
    expect(readDay("dekabr")).toBeNull()
    expect(readDay("18.12.26")).toBeNull()
    expect(readDay("1998-05-01")).toBeNull()
  })
})

describe("a sum read from a bill", () => {
  it("is read however the bill writes it", () => {
    expect(readSum("2360.00")).toBe("2360.00")
    expect(readSum("2 360,00 ₼")).toBe("2360.00")
    expect(readSum("2,360.50")).toBe("2360.50")
    expect(readSum("1.180,00 AZN")).toBe("1180.00")
  })
  it("is nothing when it is not a sum above zero", () => {
    expect(readSum("0")).toBeNull()
    expect(readSum("-15")).toBeNull()
    expect(readSum("min altı yüz")).toBeNull()
  })
})

describe("a currency read from a bill", () => {
  it("is one the form knows, by code, sign or word", () => {
    expect(readCurrency("AZN")).toBe("AZN")
    expect(readCurrency("₼")).toBe("AZN")
    expect(readCurrency("manat")).toBe("AZN")
    expect(readCurrency("usd")).toBe("USD")
    expect(readCurrency("€")).toBe("EUR")
  })
  it("is nothing otherwise", () => {
    expect(readCurrency("XAU")).toBeNull()
    expect(readCurrency("pul")).toBeNull()
  })
})

describe("what the reader returned", () => {
  const read = (raw: Record<string, unknown>) => normaliseBillRead(raw, TODAY)

  it("goes into the form as the form holds it", () => {
    const { values, unreadable } = read({
      vendorName: "  «Nümunə Təchizat»   MMC ", vendorVoen: "1234 567 890", billNumber: "NT-2026/118", issueDate: "18.12.2026",
      totalAmount: "2 360,00", vatAmount: "360.00", currency: "₼", title: "Ofis ləvazimatları",
    })
    expect(values).toEqual({
      vendorName: "«Nümunə Təchizat» MMC", vendorVoen: "1234567890", billNumber: "NT-2026/118", issueDate: "2026-12-18",
      totalAmount: "2360.00", vatAmount: "360.00", currency: "AZN", title: "Ofis ləvazimatları",
    })
    expect(unreadable).toEqual([])
    // the day to pay by is not in the file: the form says so and leaves the field empty
    expect(billReadGaps(values, unreadable)).toEqual({ dueDate: "absent" })
  })

  it("drops a value that does not pass its check, and names it", () => {
    const { values, unreadable } = read({ vendorName: "«Nümunə Kağız» MMC", vendorVoen: "12345", totalAmount: "çox", issueDate: "31.02.2026", currency: "XAU" })
    expect(values).toEqual({ vendorName: "«Nümunə Kağız» MMC" })
    expect(unreadable.sort()).toEqual(["currency", "issueDate", "totalAmount", "vendorVoen"])
    expect(billReadGaps(values, unreadable)).toEqual({
      billNumber: "absent", title: "absent", totalAmount: "unreadable", currency: "unreadable", issueDate: "unreadable", dueDate: "absent",
    })
  })

  it("does not keep a day to pay by that is earlier than the bill's own day", () => {
    const { values, unreadable } = read({ issueDate: "2026-12-18", dueDate: "2026-12-01", totalAmount: "100" })
    expect(values).toEqual({ issueDate: "2026-12-18", totalAmount: "100.00" })
    expect(unreadable).toEqual(["dueDate"])
  })

  it("does not keep a bill's day more than a year ahead", () => {
    expect(read({ issueDate: "2028-01-05" }).values).toEqual({})
    expect(read({ issueDate: "2027-12-21" }).values).toEqual({ issueDate: "2027-12-21" })
  })

  it("does not keep a tax that is not smaller than the sum it is inside", () => {
    const { values, unreadable } = read({ totalAmount: "360", vatAmount: "2360" })
    expect(values).toEqual({ totalAmount: "360.00" })
    expect(unreadable).toEqual(["vatAmount"])
  })

  it("takes only words: a number, a list or nothing is not a value", () => {
    expect(read({ vendorName: 15, billNumber: ["7"], title: null, totalAmount: "" })).toEqual({ values: {}, unreadable: [] })
  })
})

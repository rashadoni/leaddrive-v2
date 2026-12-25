import { describe, expect, it, vi } from "vitest"
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
import { demoLeadNotes } from "@/lib/demo-center/prospect-lead"
import { interestParts, joinRequestNotes, readRequestNotes } from "@/lib/leads/request-notes"

/** The sheet the site's form writes into a lead's notes is read apart from what people write under it. */
describe("the request in a lead's notes", () => {
  const sheet = demoLeadNotes({ source: "website-hero", jobTitle: "Sahibkar", phone: "12", requestedModules: ["CRM", "Zənglər"], message: "Sadə bir CRM lazımdır.\nQeyd: tez olsun", consentAt: new Date("2026-11-15T04:39:00Z") }, new Date("2026-11-15T04:40:00Z"))

  it("reads the very sheet the demo request writes", () => {
    expect(readRequestNotes(sheet)).toEqual({
      message: "Sadə bir CRM lazımdır.\nQeyd: tez olsun", note: "", sheet,
      rows: [{ key: "position", value: "Sahibkar" }, { key: "phone", value: "12" }, { key: "consent", value: "2026-11-15 04:39 UTC" }, { key: "emailVerified", value: "2026-11-15 04:40 UTC" }],
    })
  })

  it("keeps the sheet whole under a changed note, and a taken away note leaves the sheet alone", () => {
    const { sheet: kept, note } = readRequestNotes(`${sheet}\nZəng etdim`)
    expect([kept, note]).toEqual([sheet, "Zəng etdim"])
    expect(joinRequestNotes(kept, " Sabah danışırıq ")).toBe(`${sheet}\nSabah danışırıq`)
    expect(joinRequestNotes(kept, "")).toBe(sheet)
    expect(joinRequestNotes("", "  ")).toBeNull()
  })

  it("does not take a person's own list apart", () => {
    const own = "Qiymət: 500\nVəzifə: direktor\nMesaj: zəng et"
    expect(readRequestNotes(own)).toEqual({ message: null, rows: [], note: own, sheet: "" })
    expect(readRequestNotes(null).note).toBe("")
    // A sheet cut before its last line is shown as it is: half of it would be lost otherwise.
    expect(readRequestNotes(sheet.split("\n").slice(0, 3).join("\n")).sheet).toBe("")
  })

  it("a list of ticks is a list, a sentence stays a sentence", () => {
    expect(interestParts("Bütün kanallar, AI zənglər; CRM")).toEqual(["Bütün kanallar", "AI zənglər", "CRM"])
    expect(interestParts("12 nəfər üçün Excel kursu")).toEqual([])
    expect(interestParts("Üç filialımız var, hər birində on beşə yaxın işçi çalışır və onlayn yazılış lazımdır")).toEqual([])
    expect(interestParts(null)).toEqual([])
  })
})

import { describe, expect, it } from "vitest"
import {
  EMPTY_LEGAL_ENTITY, legalEntityCreateSchema, legalEntityFilter, legalEntityProblems, namesFromShort, signerOn, signersForPrint, tidyLegalEntity,
  type Signer, type SignerRole,
} from "@/lib/erp/legal-entity"
import { SETTINGS_GROUPS, SETUP_ORDER } from "@/lib/erp/settings-menu"

/** ERP card 008, the rules an organization's card and its signatures follow before any database. */
const card = (over: Partial<typeof EMPTY_LEGAL_ENTITY>) => ({ ...EMPTY_LEGAL_ENTITY, shortName: "Nümunə MMC", ...over })
const signer = (role: SignerRole, validFrom: string, fullName: string, position = "Direktor"): Signer => ({ id: `${role}-${validFrom}`, role, validFrom, fullName, position })

describe("the card of an organization", () => {
  it("u1-A-07: the short name fills in the other two, as the program offers them", () => {
    expect(namesFromShort("LD TEST2 MMC")).toEqual({ fullName: 'Məhdud məsuliyyətli cəmiyyət "LD TEST2"', name: "LD TEST2 MMC" })
    expect(namesFromShort("  «Nümunə»   ASC ")).toEqual({ fullName: 'Açıq səhmdar cəmiyyəti "Nümunə"', name: "«Nümunə» ASC" })
    // No legal form at the end: nothing is made up.
    expect(namesFromShort("Əliyev Rəşad")).toEqual({ fullName: "Əliyev Rəşad", name: "Əliyev Rəşad" })
    expect(tidyLegalEntity(card({ name: "Bizim firma" }))).toMatchObject({ name: "Bizim firma", fullName: 'Məhdud məsuliyyətli cəmiyyət "Nümunə"' })
  })

  it("u1-A-07: is written with an empty VÖEN; only the name is required", () => {
    expect(legalEntityProblems(card({}))).toEqual({})
    expect(legalEntityProblems(card({ shortName: "  " }))).toEqual({ shortName: "required" })
    expect(legalEntityProblems(card({ voen: "2109 876 543", prefix: "L2" }))).toEqual({})
    expect(legalEntityProblems(card({ voen: "21098765", prefix: "L-" }))).toEqual({ voen: "voen", prefix: "prefix" })
    expect(legalEntityProblems(card({ prefix: "LDT" }))).toEqual({ prefix: "prefix" })
  })

  it("u1-A-05: has no field for stock valuation or VAT, and refuses one that is sent", () => {
    expect(legalEntityCreateSchema.safeParse(card({})).success).toBe(true)
    for (const alien of [{ valuation: "fifo" }, { vat: 18 }, { vatExempt: true }]) {
      expect(legalEntityCreateSchema.safeParse({ ...card({}), ...alien }).success).toBe(false)
    }
  })
})

describe("who signs the printed forms", () => {
  const history = [
    signer("director", "2026-01-01", "Əliyev R."), signer("director", "2026-06-15", "Məmmədova L."),
    signer("chief_accountant", "2026-01-01", "Quliyeva S.", "Baş mühasib"), signer("cashier", "2026-01-01", "Həsənov T.", "Kassir"), signer("cashier", "2026-09-01", ""),
  ]

  it("u1-A-06: a form carries the director, the chief accountant and the cashier of its own date", () => {
    expect(signersForPrint(history, "2026-06-14")).toEqual({
      director: { fullName: "Əliyev R.", position: "Direktor" },
      chief_accountant: { fullName: "Quliyeva S.", position: "Baş mühasib" },
      cashier: { fullName: "Həsənov T.", position: "Kassir" },
    })
    expect(signersForPrint(history, "2026-06-15").director?.fullName).toBe("Məmmədova L.")
    expect(signersForPrint([...history].reverse(), "2026-12-31")).toMatchObject({ director: { fullName: "Məmmədova L." }, cashier: null })
    expect(signersForPrint(history, "2025-12-31")).toEqual({ director: null, chief_accountant: null, cashier: null })
    expect(signerOn([], "director", "2026-01-01")).toBeNull()
  })
})

describe("the order of the settings", () => {
  it("u1-A-02: opening balances come after everything else", () => {
    expect([...SETUP_ORDER]).toEqual(["functionality", "parameters", "policy", "taxes", "directories", "opening"])
    const menu = SETTINGS_GROUPS.flatMap((group) => group.items.map((item) => item.id))
    expect(menu.at(-1)).toBe("opening")
    expect(menu.indexOf("functionality")).toBeLessThan(menu.indexOf("policy"))
    expect(menu.indexOf("policy")).toBeLessThan(menu.indexOf("taxes"))
  })
})

describe("the «Organization» filter", () => {
  it("u1-A-04: narrows a list to the chosen organization and leaves it whole without one", () => {
    expect(legalEntityFilter(new URLSearchParams("organization=org-1&page=2"))).toEqual({ legalEntityId: "org-1" })
    expect(legalEntityFilter(new URLSearchParams("page=2"))).toEqual({})
    expect(legalEntityFilter(new URLSearchParams("organization="))).toEqual({})
  })
})

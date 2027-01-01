import { describe, expect, it } from "vitest"
import { companyCountry, COUNTRY_CODES, countryProfile, offeredVatRate, startingCurrencies, unsaidVatRate, zoneFor } from "@/lib/country/profile"
import { invoiceDefaults } from "@/lib/invoices/defaults"
import { invoiceSettingsOf } from "@/lib/clm/contract-documents-server"
import { PHONE_COUNTRIES } from "@/lib/phone-countries"
import { isValidTimezone } from "@/lib/timezone"

describe("the country a company works in", () => {
  it("unsaid is Azerbaijan, and nothing of a company there moves", () => {
    for (const settings of [null, undefined, {}, { country: "" }, { country: "Germany" }, { country: "AZ" }]) {
      expect(companyCountry(settings)).toBe("AZ")
      expect(unsaidVatRate(settings)).toBe(0.18)
      expect(invoiceDefaults(settings)).toMatchObject({ taxRate: 0.18, includeVat: false })
      expect(invoiceSettingsOf({ name: "Nümunə", settings }).defaultVatRate).toBe(0.18)
    }
  })

  it("abroad no tax is charged unasked; the country's own rate is only offered", () => {
    expect(unsaidVatRate({ country: "DE" })).toBe(0)
    expect(offeredVatRate({ country: "DE" })).toBe(0.19)
    expect(invoiceDefaults({ country: "DE" })).toMatchObject({ taxRate: 0.19, includeVat: false })
    expect(invoiceSettingsOf({ name: "Example", settings: { country: "DE" } }).defaultVatRate).toBe(0)
    // Sales tax of the United States depends on the state: no rate is made up.
    expect(invoiceDefaults({ country: "US" }).taxRate).toBe(0)
    // What the company wrote itself is stronger than its country.
    expect(invoiceDefaults({ country: "DE", invoice: { defaultTaxRate: 0.07, taxRegime: "vat" } })).toMatchObject({ taxRate: 0.07, includeVat: true })
  })

  it("every country a phone can be written for has its money and a clock that exists, except the ones nobody checked", () => {
    for (const code of COUNTRY_CODES) {
      const { currency, timezone, vat } = countryProfile(code)
      expect(isValidTimezone(timezone), code).toBe(true)
      expect(startingCurrencies(code), code).toEqual([{ code: currency, name: expect.not.stringMatching(/^[A-Z]{3}$/), symbol: expect.any(String), exchangeRate: 1, isBase: true }])
      if (vat !== null) expect(vat > 0 && vat < 30, code).toBe(true)
    }
    expect(PHONE_COUNTRIES.map((one) => one.iso).filter((iso) => !COUNTRY_CODES.includes(iso))).toEqual(["IR"])
    expect(countryProfile("IR")).toEqual({ currency: "USD", timezone: "UTC", vat: null })
  })

  it("the browser's clock is taken when it is a real one: Chicago is not New York", () => {
    expect(zoneFor("US", "America/Chicago")).toBe("America/Chicago")
    for (const wrong of [null, undefined, "", "UTC", "Nowhere/City", 5, "a/".repeat(60)]) expect(zoneFor("US", wrong)).toBe("America/New_York")
  })
})

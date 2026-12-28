/**
 * The pure rules behind «Maliyyə parametrləri» (docs/mockups/finance-settings): the letter of an invoice is one text with
 * four places, what a company wrote on the older page is read as that text, and what is changed on the sheet goes to the
 * server under the names the invoice has always been saved with.
 */
import { describe, expect, it } from "vitest"
import { bodyOf, factsOf, realChange, sellerOfFacts, vatOf, waits } from "@/components/finance/settings/model"
import { fillLetter, letterHtml, letterOf, letterSubject, letterValues, READY_LETTER, unknownPlaces } from "@/lib/invoices/letter"
import { organizationOfLogo, publicLogoPath } from "@/lib/invoices/logo-link"
import { SHEET_COLORS, sheetHex, sheetLetter } from "@/lib/invoices/look"
import { sampleInvoice } from "@/lib/invoices/sample"
import { rowChannels, readFinanceNotifSettings } from "@/lib/finance/notification-settings"
import { financeSettingsCompany } from "./fixtures/finance-settings-company"

const plain = (value: string) => value.replace(/\u00a0/g, " ")

describe("the letter", () => {
  const facts = { company: "«Nümunə Servis» MMC", number: "INV-2026-00141", amount: 2360, currency: "AZN", dueDate: "2027-01-12T00:00:00.000Z" }

  it("is filled in the language of the invoice", () => {
    expect(plain(fillLetter(READY_LETTER.az, letterValues("az", facts)))).toBe("Salam!\n\n«Nümunə Servis» MMC sizə INV-2026-00141 nömrəli hesabı göndərir. Məbləğ: 2 360,00 ₼, son ödəniş günü: 12 yanvar 2027.\n\nSualınız olsa, bu məktuba cavab yazın.")
    expect(plain(letterValues("en", facts).sum)).toBe("2,360.00 ₼")
    expect(letterValues("en", facts).due).toBe("12 January 2027")
    expect(letterValues("ru", { ...facts, dueDate: null }).due).toBe("—")
  })

  it("keeps what a company wrote in the four older fields, as one text, until it saves the new one", () => {
    const older = { emailTemplates: { az: { greeting: "Hörmətli müştəri,", body: "{orgName} sizə {invoiceNumber} göndərir: {total} {currency}, son gün {dueDate}.", closing: "Təşəkkürlər", note: "" } } }
    expect(letterOf(older, "az")).toEqual({ own: true, text: "Hörmətli müştəri,\n\n{{company}} sizə {{number}} göndərir: {{sum}}, son gün {{due}}.\n\nTəşəkkürlər" })
    // Nothing was written in Russian: the ready one.
    expect(letterOf(older, "ru")).toEqual({ own: false, text: READY_LETTER.ru })
    expect(letterOf({ ...older, letters: { az: "Yeni mətn" } }, "az")).toEqual({ own: true, text: "Yeni mətn" })
    // «Hazır mətni qaytar» is an empty text, and the older fields do not come back.
    expect(letterOf({ ...older, letters: { az: "" } }, "az")).toEqual({ own: false, text: READY_LETTER.az })
  })

  it("does not leave with a place nobody fills, and lets no markup of a person through", () => {
    expect(unknownPlaces("{{company}} {{ due }} {{sərt}} {{total}}")).toEqual(["sərt", "total"])
    const html = letterHtml({ language: "ru", company: "<b>Acme</b>", number: "INV-1", text: "Привет!\n\n<script>x</script>", message: "Ждём <i>вас</i>", color: "wine", link: { url: "https://x.example/a?b=1&c=2", pays: false } })
    expect(html).not.toMatch(/<script>|<b>Acme|<i>вас/)
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;")
    expect(html).toContain("Ждём &lt;i&gt;вас&lt;/i&gt;")
    expect(html).toContain('href="https://x.example/a?b=1&amp;c=2"')
    expect(html).toContain("#8a2036")
    expect(letterSubject("az", "INV-1", "Acme")).toBe("INV-1 — Acme hesab-fakturası")
  })
})

describe("the look", () => {
  it("has one colour everywhere; an unknown one is the first", () => {
    expect(sheetHex("green")).toBe("#0e6a40")
    expect([sheetHex(undefined), sheetHex("#123456")]).toEqual([SHEET_COLORS[0].hex, SHEET_COLORS[0].hex])
    expect([sheetLetter("«ilk addım» MMC"), sheetLetter("  "), sheetLetter("\"Beta\"")]).toEqual(["İ", "·", "B"])
  })

  it("the address of a logo opens this company's logo alone", () => {
    process.env.NEXTAUTH_SECRET ??= "test-secret-of-at-least-32-characters"
    const path = publicLogoPath("org-1", { companyLogoFile: `org-1/logo-${"a".repeat(16)}.png` })!
    const token = decodeURIComponent(path.split("?")[0].split("/").pop()!)
    expect(organizationOfLogo(token)).toBe("org-1")
    expect(organizationOfLogo(token.replace("org-1", "org-2"))).toBeNull()
    expect(organizationOfLogo("")).toBeNull()
    expect(publicLogoPath("org-1", {})).toBe("")
  })

  it("the invented invoice adds up, with VAT and without", () => {
    const base = { number: "INV-1", terms: "net15", currency: "AZN", today: "2026-12-28" }
    expect(sampleInvoice("az", { ...base, vat: 18 })).toMatchObject({ subtotal: 2000, tax: 360, total: 2360, dueDate: "2027-01-12" })
    expect(sampleInvoice("en", { ...base, vat: null })).toMatchObject({ tax: 0, total: 2000 })
  })
})

describe("what is changed on the sheet", () => {
  const { data } = financeSettingsCompany()

  it("is only what differs, under the names the invoice is saved with", () => {
    const facts = factsOf(data)
    const change = realChange(facts, { companyName: `${facts.companyName} `, bankAccount: "AZ02 NMBK 0000 0000 0019 4400 0124", payer: true, footerNote: "" })
    expect(change).toEqual({ bankAccount: "AZ02 NMBK 0000 0000 0019 4400 0124", footerNote: "" })
    expect(bodyOf(change, data.invoice.vat)).toEqual({ bankAccount: "AZ02NMBK00000000001944000124", footerNote: "" })
    expect(sellerOfFacts({ ...facts, accentColor: "sea" }).color).toBe("#0b6f6a")
  })

  it("answers about VAT with the regime and the rate; a company on the simplified tax stays on it", () => {
    expect(bodyOf({ payer: true }, { payer: false, rate: 18, regime: null })).toEqual({ taxRegime: "vat", defaultTaxRate: 0.18 })
    expect(bodyOf({ payer: false }, { payer: true, rate: 18, regime: "vat" })).toEqual({ taxRegime: "no_vat", defaultTaxRate: 0 })
    expect(bodyOf({ payer: false }, { payer: null, rate: 18, regime: "simplified" })).toEqual({ taxRegime: "simplified", defaultTaxRate: 0 })
    expect(vatOf({ ...factsOf(data), payer: null }, data.invoice.vat)).toBeNull()
  })

  it("says what the invoice waits for", () => {
    expect(waits(factsOf(data), false)).toEqual({ company: false, bank: false, vat: false, sign: true })
    expect(waits(factsOf(financeSettingsCompany("new").data), false)).toEqual({ company: true, bank: true, vat: true, sign: true })
  })
})

describe("where a notice goes", () => {
  it("a row switched off goes nowhere, whatever its channels say", () => {
    const saved = readFinanceNotifSettings({ financeNotifications: { overdue: { enabled: false, channels: ["inApp", "telegram"] }, billPayments: { enabled: true, channels: ["email"] } } })
    expect(rowChannels(saved.overdue)).toEqual([])
    expect(rowChannels(saved.billPayments)).toEqual(["email"])
    // Nobody opened the settings: in the program and in Telegram.
    expect(rowChannels(readFinanceNotifSettings({}).advance)).toEqual(["inApp", "telegram"])
  })
})

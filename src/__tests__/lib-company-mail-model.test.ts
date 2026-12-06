import { describe, expect, it } from "vitest"
import {
  addressProblem, cleanFromName, companyMailView, normalizeAddress, readRecords, recordHost, recordShortHost, recordsAsText,
  type StoredRecord,
} from "@/lib/company-mail/model"
import { companyMailNotificationText } from "@/lib/company-mail/notification"

/**
 * «Почта компании» (owner 2026-12-05): which address may become the company's sending address, and how the
 * three DNS records are written for the person who keeps the domain. The rest — the routes, the provider,
 * the schedule — is proven on a real Postgres in campaign-send-safety-postgres.test.ts.
 */

const RESERVED = ["leaddrivecrm.org", "mail.leaddrivecrm.org", "app.leaddrivecrm.org"]

describe("the address a company may send from", () => {
  it("keeps what was typed before «@», writes the domain small and drops the spaces", () => {
    expect(normalizeAddress("  Salam@Kofe-Bagi.AZ ")).toEqual({ address: "Salam@kofe-bagi.az", local: "Salam", domain: "kofe-bagi.az" })
    expect(normalizeAddress("info@shop.com.az.")).toMatchObject({ domain: "shop.com.az" })
  })

  it("refuses what is not an address", () => {
    for (const raw of ["", "salam", "@kofe.az", "salam@", "salam@kofe", "a@b@kofe.az", "sa lam@kofe.az", ".salam@kofe.az", "sa..lam@kofe.az", "salam@-kofe.az", "salam@kofe.1"]) {
      expect(addressProblem(raw, RESERVED), raw).toEqual({ code: "ADDRESS_INVALID" })
    }
  })

  it("refuses a public mail service: its domain is never the company's to prove", () => {
    expect(addressProblem("kofebagi@gmail.com", RESERVED)).toEqual({ code: "FREE_MAIL_DOMAIN", domain: "gmail.com" })
    expect(addressProblem("kofe@Mail.Ru", RESERVED)).toEqual({ code: "FREE_MAIL_DOMAIN", domain: "mail.ru" })
    expect(addressProblem("kofe@box.az", RESERVED)).toEqual({ code: "FREE_MAIL_DOMAIN", domain: "box.az" })
  })

  it("refuses the platform's own domains and anything under or above them", () => {
    expect(addressProblem("x@leaddrivecrm.org", RESERVED)).toEqual({ code: "RESERVED_DOMAIN", domain: "leaddrivecrm.org" })
    expect(addressProblem("x@news.mail.leaddrivecrm.org", RESERVED)).toMatchObject({ code: "RESERVED_DOMAIN" })
    expect(addressProblem("x@LeadDriveCRM.org", RESERVED)).toMatchObject({ code: "RESERVED_DOMAIN" })
  })

  it("takes a company domain, including one whose name merely contains the platform's", () => {
    expect(addressProblem("salam@kofebagi.az", RESERVED)).toBeNull()
    expect(addressProblem("salam@notleaddrivecrm.org", RESERVED)).toBeNull()
    expect(addressProblem("info@shop.com.az", RESERVED)).toBeNull()
  })

  it("writes the sender's name so it cannot break the From header", () => {
    expect(cleanFromName(' Kofe "Bağı"\r\nBcc: x@y.z <a> ', "Org")).toBe("Kofe Bağı Bcc: x@y.z a")
    expect(cleanFromName("   ", "Kofe Bağı")).toBe("Kofe Bağı")
    expect(cleanFromName(null, "")).toBe("LeadDrive")
    expect(cleanFromName("x".repeat(150), "Org")).toHaveLength(100)
  })
})

describe("the records, as the registrar's form wants them", () => {
  const records: StoredRecord[] = [
    { type: "TXT", name: "resend._domainkey", value: "p=MIGf", seen: "found" },
    { type: "MX", name: "send", value: "feedback-smtp.eu-west-1.amazonses.com", priority: 10, seen: "missing" },
    { type: "TXT", name: "send.kofe.az", value: "v=spf1 include:amazonses.com ~all", seen: "unchecked" },
  ]

  it("names each record by its full host and by the short one a «Host» field takes", () => {
    expect(records.map((r) => recordHost(r, "kofe.az"))).toEqual(["resend._domainkey.kofe.az", "send.kofe.az", "send.kofe.az"])
    expect(records.map((r) => recordShortHost(r, "kofe.az"))).toEqual(["resend._domainkey", "send", "send"])
    expect(recordShortHost({ name: "@" }, "kofe.az")).toBe("@")
    expect(recordShortHost({ name: "kofe.az." }, "kofe.az")).toBe("@")
  })

  it("«Скопировать все три» gives one line per record, the MX with its priority", () => {
    expect(recordsAsText(records, "kofe.az")).toBe([
      "TXT\tresend._domainkey\tp=MIGf",
      "MX\tsend\t10 feedback-smtp.eu-west-1.amazonses.com",
      "TXT\tsend\tv=spf1 include:amazonses.com ~all",
    ].join("\n"))
  })

  it("reads stored records field by field and drops what is not a record", () => {
    expect(readRecords([
      { type: "txt", name: "send", value: "v=spf1", seen: "found" },
      { type: "A", name: "www", value: "1.2.3.4" },
      { type: "MX", name: 5, value: "x" },
      null,
      { type: "MX", name: "send", value: "mx.example", priority: 10, seen: "whatever" },
    ])).toEqual([
      { type: "TXT", name: "send", value: "v=spf1", seen: "found" },
      { type: "MX", name: "send", value: "mx.example", priority: 10, seen: "unchecked" },
    ])
    expect(readRecords("nope")).toEqual([])
  })
})

describe("what the page is told", () => {
  const row = {
    status: "pending", domain: "kofe.az", fromEmail: "salam@kofe.az", fromName: "Kofe", replyTo: "salam@kofe.az",
    records: [], checkedAt: null, verifiedAt: null,
  }

  it("no row — nothing connected; pending or failed — the records step; verified — connected", () => {
    expect(companyMailView(null)).toEqual({ state: "none" })
    expect(companyMailView(row)).toMatchObject({ state: "records", status: "pending" })
    expect(companyMailView({ ...row, status: "failed" })).toMatchObject({ state: "records", status: "failed" })
    expect(companyMailView({ ...row, status: "verified", verifiedAt: new Date("2026-12-05T10:00:00Z") }))
      .toMatchObject({ state: "live", status: "verified", verifiedAt: "2026-12-05T10:00:00.000Z" })
    expect(companyMailView({ ...row, status: "odd" })).toMatchObject({ state: "records", status: "pending" })
  })

  it("the administrators' notice speaks the language they chose, Russian by default", () => {
    expect(companyMailNotificationText("az", "verified", { address: "salam@kofe.az", domain: "kofe.az" }).title).toBe("Şirkət poçtu qoşuldu")
    expect(companyMailNotificationText("en", "failed", { address: "salam@kofe.az", domain: "kofe.az" }).message).toContain("kofe.az")
    expect(companyMailNotificationText(null, "released", { address: "salam@kofe.az", domain: "kofe.az" }).title).toBe("Подключение почты отменено")
  })
})

import { describe, expect, it } from "vitest"
import {
  autoRenewView,
  nextEndDate,
  noticeDeadline,
  recentlyAutoRenewed,
  termMonths,
  termsOfAmount,
  validAutoRenewMonths,
  validAutoRenewNoticeDays,
} from "@/lib/clm/contract-auto-renewal"
import { nextStepOf } from "@/lib/clm/simple-card"
import { contractListStats, contractRenewalMark, isContractExpiringSoon } from "@/lib/contract-lifecycle/list-stats"
import { scheduleRenewalAlerts } from "@/lib/contract-lifecycle/renewal-alert-scheduler"
import { STARTER_TEMPLATES, hasAutoRenewClause, starterAsWizardTemplate, starterByKey, starterCard } from "@/lib/clm/starter-templates"
import { wizardText } from "@/lib/clm/contract-wizard"
import { autoRenewAlertText, renewalAlertEmail } from "@/lib/contract-lifecycle/notification-text"

/**
 * Auto-renewal of a contract (owner 2026-12-01, mock «Автопродление», «Давай») —
 * the rules as functions: the dates, what the card and the list say, the clause
 * the ready-made templates write, and the reminder's words. The job that moves
 * the term and the routes are proven on a real Postgres in
 * contract-auto-renewal-postgres.test.ts.
 */

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const iso = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

describe("the dates of a renewal", () => {
  it("the next term starts the day after the last day and lasts whole months", () => {
    expect(iso(nextEndDate(d("2026-12-31"), 12))).toBe("2027-12-31")
    expect(iso(nextEndDate(d("2026-06-30"), 6))).toBe("2026-12-31")
    expect(iso(nextEndDate(d("2026-03-14"), 1))).toBe("2026-04-14")
    // 01.03 – end of February, across a leap year and back
    expect(iso(nextEndDate(d("2027-02-28"), 12))).toBe("2028-02-29")
    expect(iso(nextEndDate(d("2028-02-29"), 12))).toBe("2029-02-28")
    // a term that starts on the 30th: February has no 30th, so its last day is
    // the day before the 28th — the same arithmetic as the manual «Продлить»
    expect(iso(nextEndDate(d("2026-11-29"), 3))).toBe("2027-02-27")
  })

  it("the last day to object is the notice counted back from the end", () => {
    expect(iso(noticeDeadline(d("2026-12-31"), 30))).toBe("2026-12-01")
    expect(iso(noticeDeadline("2026-12-31T00:00:00.000Z", 0))).toBe("2026-12-31")
    expect(noticeDeadline(null, 30)).toBeNull()
  })

  it("«for the same term» is the contract's own length when that is whole months", () => {
    expect(termMonths("2026-01-01", "2026-12-31")).toBe(12)
    expect(termMonths("2026-01-15", "2026-07-14")).toBe(6)
    expect(termMonths("2026-01-01", "2026-07-15")).toBeNull() // not whole months
    expect(termMonths("2026-01-01", null)).toBeNull()
    expect(termMonths("2026-12-31", "2026-01-01")).toBeNull()
  })

  it("accepts 1–120 months and 0–365 days of notice, and nothing else", () => {
    expect([1, 12, 120].every(validAutoRenewMonths)).toBe(true)
    expect([0, 12.5, 121, "12", null].some(validAutoRenewMonths)).toBe(false)
    expect([0, 30, 365].every(validAutoRenewNoticeDays)).toBe(true)
    expect([-1, 366, 7.5, undefined].some(validAutoRenewNoticeDays)).toBe(false)
  })
})

describe("how the card reads a contract", () => {
  const base = { status: "active", endDate: "2026-12-31T00:00:00.000Z", autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 }

  it("far from the end: it will renew, and there is nothing to decide yet", () => {
    const view = autoRenewView(base, d("2026-06-01"))
    expect(view).toMatchObject({ state: "on", months: 12, noticeDays: 30, decide: false, late: false })
    if (view.state !== "on") throw new Error("expected on")
    expect([iso(view.deadline), iso(view.renewsOn), iso(view.nextEnd)]).toEqual(["2026-12-01", "2027-01-01", "2027-12-31"])
  })

  it("within thirty days of the last day to object the card asks to decide — until somebody says «пусть продлевается»", () => {
    expect(autoRenewView(base, d("2026-10-31"))).toMatchObject({ state: "on", decide: false, daysToDeadline: 31 })
    expect(autoRenewView(base, d("2026-11-01"))).toMatchObject({ state: "on", decide: true, daysToDeadline: 30 })
    expect(autoRenewView(base, d("2026-12-01"))).toMatchObject({ state: "on", decide: true, daysToDeadline: 0, late: false })
    // decided for this term…
    expect(autoRenewView({ ...base, autoRenewKeptFor: "2026-12-31T00:00:00.000Z" }, d("2026-11-17"))).toMatchObject({ decide: false })
    // …and asked again a year later, about the next one
    expect(autoRenewView({ ...base, endDate: "2027-12-31T00:00:00.000Z", autoRenewKeptFor: "2026-12-31T00:00:00.000Z" }, d("2027-11-17"))).toMatchObject({ decide: true })
  })

  it("after the last day to object it says so and no longer asks", () => {
    expect(autoRenewView(base, d("2026-12-02"))).toMatchObject({ state: "on", late: true, decide: false, daysToDeadline: -1 })
  })

  it("a draft that renews by itself shows the setting and asks nothing", () => {
    expect(autoRenewView({ ...base, status: "draft" }, d("2026-11-17"))).toMatchObject({ state: "on", decide: false })
  })

  it("«не продлевать» is remembered; a contract that never had it, has no end, or is closed says nothing", () => {
    expect(autoRenewView({ ...base, autoRenew: false, autoRenewStoppedAt: "2026-11-17T09:00:00.000Z" }, d("2026-11-20"))).toMatchObject({ state: "stopped" })
    expect(autoRenewView({ ...base, autoRenew: false }, d("2026-11-20"))).toEqual({ state: "off" })
    expect(autoRenewView({ ...base, endDate: null }, d("2026-11-20"))).toEqual({ state: "off" })
    for (const status of ["expired", "terminated", "cancelled", "renewed"]) expect(autoRenewView({ ...base, status }, d("2026-11-20"))).toEqual({ state: "off" })
  })

  it("«продлён автоматически» is said for a month, and the amount is explained only when it is whole terms", () => {
    expect(recentlyAutoRenewed({ autoRenewedAt: "2027-01-01T00:05:00.000Z", autoRenewCount: 1 }, d("2027-01-20"))).toBe(true)
    expect(recentlyAutoRenewed({ autoRenewedAt: "2027-01-01T00:05:00.000Z", autoRenewCount: 1 }, d("2027-02-15"))).toBe(false)
    expect(recentlyAutoRenewed({ autoRenewedAt: null, autoRenewCount: 0 }, d("2027-01-20"))).toBe(false)
    expect(termsOfAmount(24000, 12000, 1)).toEqual({ terms: 2, termAmount: 12000 })
    expect(termsOfAmount(36000, 12000, 2)).toEqual({ terms: 3, termAmount: 12000 })
    expect(termsOfAmount(30000, 12000, 1)).toBeNull() // somebody changed the total by hand
    expect(termsOfAmount(12000, null, 0)).toBeNull()
  })

  it("«what to do now» puts the decision before invoices — for those who may change contracts", () => {
    const who = { stage: "active" as const, isAdmin: false, canWrite: true, canInvoice: true }
    expect(nextStepOf({ ...who, autoRenewDecide: true })).toEqual({ text: "nextAutoRenew", why: "nextAutoRenewWhy", actions: ["keep_auto_renewal", "stop_auto_renewal", "letter_non_renewal"] })
    expect(nextStepOf({ ...who, autoRenewDecide: false })?.actions).toEqual(["create_invoice", "show_documents"])
    // a reader is not offered buttons that would be refused
    expect(nextStepOf({ ...who, canWrite: false, autoRenewDecide: true })?.actions).toEqual(["create_invoice", "show_documents"])
    // only a contract in force is decided about
    expect(nextStepOf({ ...who, stage: "draft", autoRenewDecide: true })?.actions).toEqual(["ask_approval"])
  })
})

describe("the list", () => {
  const now = d("2026-12-19").getTime()
  const rows = [
    { status: "active", endDate: "2026-12-31T00:00:00.000Z", autoRenew: true, valueAmount: 12000, currency: "AZN" },
    { status: "active", endDate: "2026-12-31T00:00:00.000Z", autoRenew: false, valueAmount: 5000, currency: "AZN" },
    { status: "active", endDate: "2026-12-31T00:00:00.000Z", autoRenew: false, autoRenewStoppedAt: "2026-11-17T09:00:00.000Z", valueAmount: 7000, currency: "AZN" },
    { status: "expired", endDate: "2026-11-30T00:00:00.000Z", autoRenew: false, autoRenewStoppedAt: "2026-11-01T09:00:00.000Z" },
  ]

  it("a contract that renews by itself is not «expiring»; one told not to renew is", () => {
    expect(rows.map((row) => isContractExpiringSoon(row, now))).toEqual([false, true, true, false])
    expect(contractListStats(rows, now).expiringSoon).toBe(2)
  })

  it("marks the end date: renews by itself, told not to, or nothing", () => {
    expect(rows.map(contractRenewalMark)).toEqual(["auto", null, "stopped", null])
  })
})

describe("the reminders", () => {
  it("count from the last day to object: 30, 14 and 7 days before it", () => {
    const plan = scheduleRenewalAlerts({ contractId: "c", endDate: noticeDeadline(d("2026-12-31"), 30), asOf: d("2026-06-01"), windows: [30, 14, 7] })
    expect(plan.alerts.map((alert) => [alert.daysBeforeExpiry, iso(alert.dueAt)])).toEqual([[30, "2026-11-01"], [14, "2026-11-17"], [7, "2026-11-24"]])
  })

  it("say when it renews, for how long and until when one may object — in the reader's language", () => {
    const input = { contractNumber: "2026-015", title: "Xidmət müqaviləsi", company: "Xəzər Ticarət MMC", renewsOn: d("2027-01-01"), months: 12, deadline: d("2026-12-01"), days: 14 }
    expect(autoRenewAlertText("ru", input)).toEqual({
      title: "Договор продлится сам: 2026-015",
      message: "Xidmət müqaviləsi (Xəzər Ticarət MMC) — 01.01.2027 продлится на 12 мес. Отказаться можно до 01.12.2026 — осталось 14 дн.",
    })
    expect(autoRenewAlertText("az", input).message).toContain("İmtina üçün son gün — 01.12.2026, 14 gün qalıb.")
    expect(autoRenewAlertText("en", input).title).toBe("Contract will renew by itself: 2026-015")
    // the e-mail opens the contract as it is, not the «renew» window
    expect(renewalAlertEmail("ru", autoRenewAlertText("ru", input), "https://app.example/contracts/c1", true).html).toContain(">Открыть договор</a>")
    expect(renewalAlertEmail("ru", autoRenewAlertText("ru", input), "https://app.example/contracts/c1?renew=1").html).toContain(">Продлить</a>")
  })
})

describe("the clause in the ready-made templates", () => {
  const party = (name: string) => ({ name, voen: "1234567890", address: "Bakı", director: "Direktor", bank: { bankName: null, bankCode: null, bankSwift: null, bankAccount: null, bankVoen: null, bankCorrAccount: null } })
  const text = (key: string, autoRenew: { months: number; noticeDays: number } | null) => {
    const starter = starterByKey(key)!
    const built = wizardText({
      template: starterAsWizardTemplate(starter, "ru"),
      our: party("Bakı Servis MMC"),
      counterparty: party("Xəzər Ticarət MMC"),
      date: d("2026-01-01"),
      endDate: d("2026-12-31"),
      number: "2026-015",
      amount: 12000,
      currency: "AZN",
      autoRenew,
      typed: {},
      lang: "az",
      preview: true,
    })
    if ("error" in built) throw new Error(`substitution failed: ${JSON.stringify(built.details)}`)
    return built.renderedBody
  }

  it("contracts that run term after term have it: services, supply, lease — and no others", () => {
    expect(STARTER_TEMPLATES.filter((starter) => hasAutoRenewClause(starter.variables)).map((starter) => starter.key)).toEqual(["service", "supply", "lease"])
    expect(starterCard(starterByKey("service")!, "ru").autoRenewClause).toBe(true)
    expect(starterCard(starterByKey("sale")!, "ru").autoRenewClause).toBe(false)
  })

  it.each(["service", "supply", "lease"])("%s: ticked — the term clause gains the renewal as its next numbered line, with the months and the notice", (key) => {
    const withIt = text(key, { months: 6, noticeDays: 14 })
    expect(withIt).toContain("təqvim günü əvvəl Tərəflərdən heç biri müqaviləni uzatmaq istəmədiyini digər Tərəfə yazılı bildirməzsə")
    expect(withIt).toMatch(/bitməzdən azı 14 təqvim günü əvvəl/)
    expect(withIt).toMatch(/növbəti 6 ay müddətinə uzadılmış sayılır/)
    // numbered after the two lines the term clause already has: «N.3.»
    expect(withIt).toMatch(/\n\d+\.3\. Müqavilənin müddəti bitməzdən/)
    // the term clause is there once, not once per answer
    expect(withIt.match(/Müqavilənin müddəti və xitamı/g)).toHaveLength(1)
    expect(withIt).not.toContain("contract_auto_renew")
  })

  it.each(["service", "supply", "lease"])("%s: not ticked — the text is the one it always was, with its term clause and no renewal", (key) => {
    const without = text(key, null)
    expect(without).not.toContain("uzadılmış sayılır")
    expect(without.match(/Müqavilənin müddəti və xitamı/g)).toHaveLength(1)
    expect(without).toContain("31.12.2026 tarixinədək qüvvədədir")
  })

  it("a one-off contract has no such clause whatever the tick says", () => {
    for (const key of ["sale", "works", "loan", "nda"]) expect(text(key, { months: 12, noticeDays: 30 })).not.toContain("uzadılmış sayılır")
  })

  it("a card counts the term clause once", () => {
    const service = starterByKey("service")!
    expect(starterCard(service, "ru").clauseCount).toBe(service.clauses.length - 2) // an opening and a term clause per answer
  })
})

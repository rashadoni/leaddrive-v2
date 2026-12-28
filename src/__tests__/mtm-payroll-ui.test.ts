// @vitest-environment jsdom
/**
 * Personnel → «Əmək haqqı» (owner 2026-12-25, step 3 of docs/module-plans/hr-pay-and-orders.md, the mock
 * docs/mockups/personnel-payroll — «Давай, делай по макету») — the real page in jsdom, in Azerbaijani. The server behind
 * `fetch` counts and refuses by the same rules (payroll.ts); what it writes is mtm-payroll-postgres.test.ts's. People and
 * sums are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const { MtmAttendancePayrollPage } = await import("@/components/mtm/attendance-payroll-page")
const { PaySection } = await import("@/components/kabinet/kabinet-pay")
import { calculatePayroll, commonAnswer, DEFAULT_PAYROLL_RULES, ownRates, payrollTotals, questionsOf, readPayrollAnswer, readPayrollRules, type PayrollAnswers, type PayrollFacts, type PayrollRules } from "@/lib/mtm/payroll"
import type { PayrollStanding } from "@/lib/mtm/payroll-facts"
import type { PayrollPage, PayrollPersonView } from "@/lib/mtm/payroll-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const t = createTranslator({ locale: "az", messages: az, namespace: "personnelPayroll" })
const API = "/api/v1/mtm/attendance/payroll"
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
type Person = { id: string; name: string; position: string; facts: PayrollFacts; answers: PayrollAnswers; standing: PayrollStanding; own?: boolean }
let root: Root, container: HTMLDivElement, calls: Array<{ method: string; url: string; body: any }>, people: Person[], rules: PayrollRules, over: Partial<PayrollPage & { finance: boolean }>, frozen: PayrollPersonView[] | null

const standing: PayrollStanding = { mainJob: true, relief: { status: null, dependents: false, until: null }, account: null, bank: null, held: [] }
const facts = (more: Partial<PayrollFacts> = {}): PayrollFacts => ({ month: "2026-12", mainJob: true, relief: { status: null, dependents: false }, salary: 100_000, salaryChanged: false, addition: 0, monthDays: 22, workedDays: 22, ahead: 0, norm: 10_560, ownNorm: 10_560, workedMinutes: 10_560, absent: [], noMarks: false, unpaidDays: 0,
  leave: null, sick: null, other: null, trip: null, overtime: { minutes: 0, agreed: 0 }, offday: { minutes: 0, dates: [] }, night: { minutes: 0 }, bonuses: [], held: [], advance: null, ...more })
const person = (id: string, name: string, more: Partial<PayrollFacts> = {}, rest: Partial<Person> = {}): Person => ({ id, name, position: "Mühasib", facts: facts(more), answers: {}, standing, ...rest })
const view = (one: Person): PayrollPersonView => { const rates = ownRates(rules, "AZN", "2026-12"); return { id: one.id, name: one.name, position: one.position, unit: null, currency: "AZN", own: one.own === true, facts: one.facts, answers: one.answers, standing: one.standing, questions: questionsOf(one.facts, one.answers, rates !== null), result: calculatePayroll(one.facts, one.answers, rates) } }
function page(): PayrollPage & { finance: boolean } {
  const views = frozen ?? people.map(view)
  return { month: "2026-12", today: "2027-01-03", currency: "AZN", state: frozen ? "approved" : "open", paidOn: "2027-01-05", rules, approved: frozen ? { on: "2027-01-03T08:00:00.000Z", by: "Aytən Quliyeva" } : null, reopenReason: null, timesheet: { finished: true, closed: 0, people: views.length }, people: views, leaving: [],
    totals: [{ currency: "AZN", ...payrollTotals(views.map((one) => one.result)) }], seal: "seal-of-what-was-shown", advance: { state: "none", on: null, rows: [] }, changed: [], payChangesIn: null, isAdmin: false, paymentOrders: 0, finance: true, ...over }
}
function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (method === "GET" && url.split("?")[0] === API) return answer(page())
  if (url === `${API}/month`) { rules = readPayrollRules(body.rules, rules); return answer({ ok: true }) }
  if (url === `${API}/answers`) {
    for (const id of body.ids) {
      const one = people.find((row) => row.id === id)!, question = { kind: body.kind, heldId: body.heldId }
      if (body.clear) { const { [body.kind as "sick"]: _gone, ...left } = one.answers; one.answers = left; continue }
      const read = body.common ? { ok: true as const, value: commonAnswer(body.kind, one.facts)! } : body.kind === "salary" ? { ok: true as const, value: {} } : readPayrollAnswer(question, body.answer, one.facts)
      if (!read.ok) return answer(null, 400, { code: "MTM_ATTENDANCE_PAYROLL_INVALID", problem: read.problem })
      if (body.kind === "salary") one.facts = { ...one.facts, salary: Number(body.answer.pay) * 100 }
      one.answers = { ...one.answers, ...read.value }
    }
    return answer({ answered: body.ids.length })
  }
  if (url.startsWith(`${API}/people/`)) return answer(null, 400, { code: "MTM_ATTENDANCE_PAYROLL_INVALID", problem: "account:number" })
  if (url === `${API}/approve`) { frozen = people.map(view); return answer({ people: frozen.length }) }
  if (url === `${API}/finance`) { over = { ...over, paymentOrders: 6 }; return answer({ orders: 6 }) }
  if (url === "/api/v1/public/kabinet/pay") return answer({ slips: [{ month: "2026-12", paidOn: "2027-01-05", currency: "AZN", result: view(people[0]).result }] })
  return answer(null, 404)
}
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function render(element = createElement(MtmAttendancePayrollPage)) { await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: element }))); await settle() }
const byTest = <E extends HTMLElement = HTMLElement>(id: string) => container.querySelector<E>(`[data-testid="${id}"]`)
const click = async (element: Element | null | undefined) => { expect(element, "the element to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const type = async (selector: string, value: string) => {
  const input = container.querySelector<HTMLInputElement>(selector)!
  expect(input, selector).toBeTruthy()
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }); await settle()
}
const sent = (path: string) => calls.filter((call) => call.method !== "GET" && call.url === `${API}/${path}`).map((call) => call.body)
const asked = () => byTest("payroll-question")?.textContent ?? ""
const noRawWords = () => expect(container.textContent).not.toMatch(/personnelPayroll\.|payslip\.|\{[a-z]+\}|NaN|undefined/i)

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []; over = {}; frozen = null; rules = { ...DEFAULT_PAYROLL_RULES, sector: "private" }
  people = [person("elcin", "Elçin Babayev")]
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("«Əmək haqqı»: a month of pay", () => {
  it("leaves the address alone while a month is read: a section opened from the menu meanwhile is not called back", async () => {
    window.history.replaceState(null, "", "/mtm/attendance/payroll")
    const written = vi.spyOn(window.history, "replaceState")
    await render()
    expect(written, "reading a month is not a navigation").not.toHaveBeenCalled()
    await click([...container.querySelectorAll("button")].find((one) => one.getAttribute("aria-label") === t("monthBefore")))
    expect(written).toHaveBeenCalledTimes(1); expect(window.location.search, "the press itself names the month").toBe("?month=2026-11")
    expect(calls.at(-1)!.url).toBe(`${API}?month=2026-11`)
    written.mockRestore(); window.history.replaceState(null, "", "/")
  })

  it("asks about the company once, before anybody's figures are called ready", async () => {
    rules = { ...DEFAULT_PAYROLL_RULES }
    await render()
    expect(byTest("payroll-sector")!.textContent).toContain(t("sector.title")); expect(byTest("payroll-approve")).toBeNull()
    expect(byTest("payroll-left")!.textContent, "nobody's taxes are counted before it is known who counts them").toBe(t("question.left", { count: 1 }))
    await click(byTest("payroll-sector-private"))
    expect(sent("month")).toEqual([{ month: "2026-12", rules: { sector: "private" } }])
    expect(byTest("payroll-sector")).toBeNull(); expect(byTest("payroll-approve")).toBeTruthy(); noRawWords()
  })

  it("shows one question at a time with its sum, and the receipt changes with the answer", async () => {
    people = [person("vusal", "Vüsal Kərimov", { salary: 176_000, overtime: { minutes: 180, agreed: 0 } }), person("nigar", "Nigar Əliyeva", { salary: null })]
    await render()
    expect(container.querySelectorAll('[data-testid="payroll-question"]')).toHaveLength(1)
    // The salary comes first: without it nothing else can be counted.
    expect(asked()).toContain("Nigar Əliyeva"); expect(byTest("payroll-left")!.textContent).toBe(t("question.left", { count: 2 }))
    await type('[data-testid="payroll-field-pay"]', "700"); await click(byTest("payroll-answer-salary"))
    expect(sent("answers")[0]).toEqual({ month: "2026-12", kind: "salary", ids: ["nigar"], answer: { pay: "700" } })
    expect(asked()).toContain("Vüsal Kərimov"); expect(byTest("payroll-answer-yes")!.textContent).toContain("60,00")
    await click(byTest("payroll-answer-yes"))
    expect(sent("answers")[1]).toMatchObject({ kind: "overtime", ids: ["vusal"], answer: { of: 180, by: "rule" } })
    expect(byTest("payroll-question")).toBeNull(); expect(byTest("payroll-approve")).toBeTruthy()
    await click(container.querySelector('[data-person="vusal"] button'))
    expect(byTest("payroll-line-overtime")!.textContent).toContain("60,00"); expect(byTest("payroll-line-overtime")!.textContent).toContain("3 saat")
    // Somebody changes their mind: the question stands again.
    await click(byTest("payroll-answered-overtime")!.querySelector("button"))
    expect(sent("answers")[2]).toEqual({ month: "2026-12", kind: "overtime", ids: ["vusal"], clear: true }); expect(asked()).toContain("Vüsal Kərimov"); noRawWords()
  })

  it("asks for what the pay for illness is counted from, and shows the sum before it is written", async () => {
    const sick = { spans: [{ from: "2026-12-14", to: "2026-12-20" }], start: "2026-12-14", days: 7, companyDays: 7, earned: null, quarterDays: 365, quarters: { from: "2025-10-01", to: "2026-09-30" }, excluded: 0, record: true }
    people = [person("gunel", "Günel Həsənova", { salary: 90_000, workedDays: 17, sick })]
    await render()
    expect(asked()).toContain("14–20 dekabr"); await click(byTest("payroll-answer-yes"))
    expect(sent("answers"), "nothing is written before the earnings are known").toHaveLength(0)
    await click(byTest("payroll-answer-sick")); expect(byTest("field-problem")).toBeTruthy()
    await type('[data-testid="payroll-field-earned"]', "10 800"); expect(byTest("payroll-counted")!.textContent).toContain("207,12")
    await click(byTest("payroll-answer-sick"))
    expect(sent("answers").at(-1)).toMatchObject({ kind: "sick", answer: { of: 7, by: "rule", earned: "10 800", excluded: 0 } })
    await click(container.querySelector('[data-person="gunel"] button')); expect(byTest("payroll-line-sick")!.textContent).toContain("207,12"); noRawWords()
  })

  it("says both sums of a leave and pays the larger, and lets the accountant put the contract's pay right", async () => {
    const leave = { spans: [{ from: "2026-12-01", to: "2026-12-21" }], days: 21, whole: 21, monthly: 100_000, parts: [{ from: "2026-12-01", days: 21, workDays: 15, last: 100_000 }] }
    people = [person("gunel", "Günel Həsənova", { monthDays: 20, workedDays: 5, leave })]
    await render()
    const says = () => asked().replace(/\s/g, " ")
    expect(says()).toContain("21 gün, 750,00 ₼"); expect(byTest("payroll-leave-compared")!.textContent!.replace(/\s/g, " ")).toBe("Orta maaşla 690,79 ₼, müqavilədəki maaşla 750,00 ₼ çıxır: böyük olan ödənilir.")
    expect(byTest("payroll-field-last")).toBeNull()
    await click([...byTest("payroll-question")!.querySelectorAll("button")].find((one) => one.textContent === t("question.leave.change")))
    await type('[data-testid="payroll-field-last"]', "1 100"); expect(says()).toContain("825,00 ₼")
    await click(byTest("payroll-answer-no"))
    expect(sent("answers")).toEqual([{ month: "2026-12", kind: "leave", ids: ["gunel"], answer: { of: 21, monthly: "1000", last: "1 100", given: null } }])
    await click(container.querySelector('[data-person="gunel"] button'))
    expect(byTest("payroll-line-leave")!.textContent!.replace(/\s/g, " ")).toContain("21 gün. Orta aylıq 1 000,00 ₼ : 30,4 × 21 = 690,79 ₼ Maaşla: 1 100,00 ₼ : 20 iş günü × 15 = 825,00 ₼ Məzuniyyət pulu maaşdan az olmur, fərq 134,21 ₼"); noRawWords()
  })

  it("asks for the leave as a sum where the month has no working day to compare by", async () => {
    people = [person("gunel", "Günel Həsənova", { monthDays: 0, workedDays: 0, norm: 0, leave: { spans: [{ from: "2026-12-01", to: "2026-12-21" }], days: 21, whole: 21, monthly: 100_000, parts: [{ from: "2026-12-01", days: 21, workDays: 0, last: 100_000 }] } })]
    await render()
    expect(asked()).toContain(t("question.leave.noNorm")); expect(byTest("payroll-field-monthly")).toBeNull()
    await click(byTest("payroll-answer-no")); expect(byTest("field-problem"), "nothing is taken for the sum").toBeTruthy(); expect(byTest("payroll-approve")).toBeNull()
    await type('[data-testid="payroll-field-cents"]', "750"); await click(byTest("payroll-answer-no"))
    expect(sent("answers").at(-1)).toMatchObject({ kind: "leave", answer: { of: 21, cents: "750", given: null } }); expect(byTest("payroll-approve")).toBeTruthy(); noRawWords()
  })

  it("answers the same for everybody at once, and puts a question off without losing it", async () => {
    people = ["Aynur Məmmədova", "Kamran Hüseynov", "Lalə Rzayeva"].map((name, index) => person(`p${index}`, name, { absent: ["2026-12-03", "2026-12-04"], workedDays: 20 }))
    await render()
    expect(asked()).toContain("Aynur"); expect(asked()).toContain("3–4 dekabr")
    await click(byTest("payroll-later")); expect(asked()).toContain("Kamran"); expect(byTest("payroll-left")!.textContent).toBe(t("question.left", { count: 3 }))
    await click(byTest("payroll-common"))
    expect(sent("answers")[0]).toMatchObject({ kind: "absent", common: true }); expect([...sent("answers")[0].ids].sort()).toEqual(["p0", "p1", "p2"])
    expect(byTest("payroll-tell")!.textContent).toBe(t("question.commonSaid", { count: 3 })); expect(byTest("payroll-approve")).toBeTruthy()
  })

  it("does not let HR answer about themselves or approve over it", async () => {
    people = [person("hr", "Aytən Quliyeva", { overtime: { minutes: 120, agreed: 0 } }, { own: true })]
    await render()
    expect(byTest("payroll-question")).toBeNull(); expect(byTest("payroll-approve")!.textContent).toContain(t("approve.ownTitle")); expect(byTest<HTMLButtonElement>("payroll-approve-act")!.disabled).toBe(true)
    await click(container.querySelector('[data-person="hr"] button')); expect(byTest("payroll-own")).toBeTruthy(); expect(byTest("payroll-open-lines")).toBeNull(); expect(byTest("payroll-open-standing")).toBeNull()
  })

  it("approves exactly what was shown, and then offers the money and the papers", async () => {
    people = [person("elcin", "Elçin Babayev", { held: [{ id: "held-1", kind: "alimony", name: "Aliment", cents: null, percent: 25 }] }, { standing: { ...standing, account: "AZ21NABZ00000000137010001944" } }), person("sevda", "Sevda Cəfərova")]
    await render()
    expect(byTest("payroll-total-pay")!.textContent).toContain("1 486,00")
    await click(byTest("payroll-approve-act"))
    expect(sent("approve")).toEqual([{ month: "2026-12", seal: "seal-of-what-was-shown" }])
    expect(byTest("payroll-page")!.dataset.state).toBe("approved"); expect(byTest("payroll-tell")!.textContent).toBe(t("approve.done", { month: "dekabr" }))
    expect(byTest("payroll-bank")!.getAttribute("href")).toBe(`${API}/file?month=2026-12&what=bank`); expect(byTest("payroll-bank")!.textContent).toContain(t("payout.bankFor", { count: 1 })); expect(byTest("payroll-sheet")!.textContent).toContain(t("payout.sheetFor", { count: 1 }))
    // Only an administrator opens the month again.
    expect(byTest("payroll-reopen")).toBeNull(); expect(byTest("payroll-settings")).toBeNull()
    await click(byTest("payroll-finance")); expect(byTest("payroll-finance-done")!.getAttribute("href")).toBe("/finance/pay")
    await click(container.querySelector('[data-person="elcin"] button')); expect(byTest("payroll-slip-pay")!.textContent).toContain("621,00"); expect(byTest("payroll-slip-pdf")).toBeTruthy(); expect(byTest("payroll-open-lines")).toBeNull(); noRawWords()
  })

  it("says a refusal at its field", async () => {
    await render(); await click(container.querySelector('[data-person="elcin"] button')); await click(byTest("payroll-open-standing"))
    await type("#payroll-account", "AZ00"); await click(byTest("payroll-standing-save"))
    expect(byTest("field-problem")!.textContent).toBe(t("problems.account.number")); noRawWords()
  })

  it("shows the difference of an approved month that has changed, and what cannot be held back by itself", async () => {
    frozen = [view(people[0])]
    const difference = { month: "2026-12", gross: 10_000, incomeTax: 300, social: 1000, unemployment: 50, medical: 200, net: 8450, employer: { social: 1500, unemployment: 50, medical: 200 } }
    over = { changed: [{ id: "elcin", name: "Elçin Babayev", currency: "AZN", difference }, { id: "x", name: "Sevda Cəfərova", currency: "AZN", difference: { ...difference, gross: -5000, net: -4200 } }], payChangesIn: "2027-01", isAdmin: true }
    await render()
    expect(byTest("payroll-changed")!.textContent).toContain("84,50"); expect(byTest("payroll-changed")!.textContent).toContain(t("changed.over"))
    await click(byTest("payroll-pay-differences")); expect(sent("differences")).toEqual([{ month: "2026-12", ids: ["elcin"] }])
    await click(byTest("payroll-reopen")); expect(byTest("payroll-reason-form")).toBeTruthy(); noRawWords()
  })

  it("takes the doctor's paper that came after the approval, without touching the slip", async () => {
    const sick = { spans: [{ from: "2026-12-14", to: "2026-12-20" }], start: "2026-12-14", days: 7, companyDays: 7, earned: 1_080_000, quarterDays: 365, quarters: { from: "2025-10-01", to: "2026-09-30" }, excluded: 0, record: true }
    const gunel = person("gunel", "Günel Həsənova", { salary: 90_000, workedDays: 17, sick }, { answers: { sick: { of: 7, by: "none" } } }), slip = view(gunel)
    people = [gunel]; frozen = [{ ...slip, now: { facts: gunel.facts, answers: gunel.answers, questions: [] } }]; over = { payChangesIn: "2027-01" }
    await render(); await click(container.querySelector('[data-person="gunel"] button'))
    expect(byTest("payroll-question")).toBeNull(); expect(byTest("payroll-answered-sick")!.textContent).toContain(t("slip.said.none"))
    await click(byTest("payroll-answered-sick")!.querySelector("button"))
    expect(sent("answers"), "nothing is taken back in an approved month").toHaveLength(0)
    expect(byTest("payroll-left")!.textContent).toBe(t("late.label", { month: "dekabr" })); expect(byTest("payroll-answer-yes")!.textContent).toContain("207,12")
    await click(byTest("payroll-answer-yes"))
    expect(sent("answers")).toEqual([{ month: "2026-12", kind: "sick", ids: ["gunel"], answer: { of: 7, by: "rule", earned: "10800", excluded: 0 } }])
    expect(byTest("payroll-question")).toBeNull(); expect(byTest("payroll-tell")!.textContent).toBe(t("late.saved")); noRawWords()
  })

  it("gives the employee the same lines in «Maaşım»", async () => {
    await render(createElement(PaySection))
    expect(byTest("kabinet-pay-sum")!.textContent).toContain("865,00"); expect(container.querySelectorAll('[data-testid="kabinet-pay-line"]')).toHaveLength(5)
    expect(byTest("kabinet-pay-file")!.getAttribute("href")).toBe("/api/v1/public/kabinet/pay/file?month=2026-12"); expect(container.textContent).not.toMatch(/kabinet\.|payslip\.|\{[a-z]+\}/)
  })
})

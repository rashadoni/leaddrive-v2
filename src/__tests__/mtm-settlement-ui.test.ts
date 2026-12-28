// @vitest-environment jsdom
/**
 * The card → «İşdən çıxma» → «Son haqq-hesab» (owner 2026-12-25) — the real section in jsdom, in Azerbaijani: what the CRM
 * took in sentences, the receipt beside it, a question where nobody but a person knows. The server behind `fetch` refuses
 * and counts by the functions the real one has; what it writes is mtm-exits-postgres.test.ts's. People and sums are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const { EmployeeSettlement } = await import("@/components/mtm/attendance-employee-settlement")
import { calculateSettlement, readSettlementInput, settlementDraft, type SettlementCase, type SettlementDraft, type SettlementKnown } from "@/lib/mtm/final-settlement"
import type { SettlementPage } from "@/lib/mtm/final-settlement-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const words = Object.fromEntries((["az", "ru", "en"] as const).map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]))
const x = createTranslator({ locale: "az", messages: words.az, namespace: "personnelSettlement" })
const URL_ = "/settlement", weekday = (day: string) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())
const own: SettlementCase = { reason: "own", hiredOn: "2026-03-01", lastDay: "2026-07-31", noticeOn: "2026-06-30" }
let root: Root, container: HTMLDivElement, calls: Array<{ method: string; body: any }>, page: SettlementPage, saved: number, refuse: { status: number; code: string } | null

const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
function opened(over: Partial<SettlementKnown> = {}, about: Partial<SettlementPage> = {}): SettlementPage {
  const exit = over.exit ?? own
  const known: SettlementKnown = { exit, currency: "AZN", salaries: [{ from: "2020-01-01", pay: { cents: 100_000, currency: "AZN" } }], additions: [], bonuses: [], works: weekday, last: { monthDays: 23, workedDays: 23 }, leave: { years: [{ from: "2026-03-01", to: "2027-02-28", left: 8.75 }], overdrawn: 0 }, ...over }
  const draft = settlementDraft(known, { addition: "Əvəzetmə əlavəsi", bonus: (number) => `Mükafat, əmr № ${number}` })
  return { exit, currency: "AZN", draft, saved: null, version: null, months: draft.months.map((one) => ({ month: one.month, sick: 0, unpaid: 0, bonuses: [] })), last: { month: exit.lastDay.slice(0, 7), away: { leave: 0, sick: 0, absent: 0 }, ahead: 0, taken: null }, leave: { known: known.leave !== null, years: [{ from: "2026-03-01", to: "2027-02-28", months: 5, spare: 0, earned: 8.75 }] }, ...about }
}
function server(_input: RequestInfo | URL, init?: RequestInit): Response {
  const method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, body })
  if (method === "GET") return answer(page)
  if (refuse) return answer(null, refuse.status, { code: refuse.code })
  if (body.clear) { page = { ...page, saved: null, version: null }; return answer({ version: null, net: null }) }
  const { input, problems } = readSettlementInput(body.draft, page.exit, page.currency)
  if (problems.length) return answer(null, 400, { code: "MTM_ATTENDANCE_SETTLEMENT_INVALID" })
  page = { ...page, version: "v1", saved: { draft: body.draft as SettlementDraft, result: calculateSettlement(input, page.exit), on: "2026-07-31T10:00:00.000Z", by: "Aytən Quliyeva", stale: false } }
  return answer({ version: "v1", net: page.saved!.result.net })
}
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function render(locale: "az" | "ru" | "en" = "az") {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale, timeZone: "Asia/Baku", messages: words[locale], children: createElement(EmployeeSettlement, { url: URL_, printUrl: "/file", onSaved: () => { saved += 1 } }) }))); await settle()
}
const byTest = <E extends HTMLElement = HTMLElement>(id: string) => container.querySelector<E>(`[data-testid="${id}"]`)
const click = async (element: Element | null | undefined) => { expect(element, "the element to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const type = async (id: string, value: string) => {
  const input = document.getElementById(id) as HTMLInputElement
  expect(input, id).toBeTruthy()
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }); await settle()
}
const net = () => byTest("settlement-net")!.textContent!.replace(/\s/g, " "), says = (part: string) => byTest(part)!.textContent!.replace(/\s/g, " ")
const focused = async (id: string) => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)) }); expect(document.activeElement?.id).toBe(id) }
const noRawWords = () => expect(container.textContent).not.toMatch(/personnelSettlement\.|\{[a-z]+[,}]/i)

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []; saved = 0; refuse = null; page = opened()
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("«Son haqq-hesab» on the card", () => {
  it("opens counted: sentences on the left, the receipt on the right, nothing to fill in", async () => {
    await render()
    expect(container.querySelectorAll("input"), "no field before «Dəyiş»").toHaveLength(0)
    expect(says("settlement-month")).toContain("23 iş günündən 23 gün işləyib, aylıq maaşı 1 000,00 ₼"); expect(says("settlement-leave")).toContain("8,75 gün qalıb")
    expect(says("settlement-average")).toContain("Son 4 tam ay: ayda 1 000,00 ₼, gündə 32,89 ₼"); expect(says("settlement-tax")).toContain("Dərəcələr 2026 il üzrədir: özəl qeyri-neft-qaz sektoru, əsas iş yeri")
    expect(byTest("settlement-cut")).toBeNull(); expect(net()).toBe("1 128,22 ₼"); expect(says("settlement-line-leave")).toContain("8,75 gün × 1 000,00 ₼ ÷ 30,4287,83 ₼"); noRawWords()
  })

  it("counts while something is changed, and saves what is on the screen", async () => {
    await render(); await click(byTest("settlement-month-change")); await type("settle-workedDays", "13")
    expect(says("settlement-line-salary")).toContain("565,22"); expect(net()).not.toBe("1 128,22 ₼")
    await click(byTest("settlement-other-change")); await click(byTest("settlement-add-advance")); await type("settle-held-0-cents", "100,50")
    expect(byTest("settlement-line-held")!.textContent).toContain("Avans")
    await click(byTest("settlement-save"))
    const { body } = calls.find((call) => call.method === "POST")!
    expect(body).toMatchObject({ version: null, draft: { workedDays: "13", held: [{ name: "Avans", cents: "100,50" }] } }); expect(saved).toBe(1)
    expect(byTest("settlement-tell")!.textContent).toBe(x("saved")); expect(byTest("settlement-kept")!.textContent).toContain("Aytən Quliyeva")
    expect(byTest<HTMLAnchorElement>("settlement-print")!.getAttribute("href")).toBe("/file"); expect(byTest("settlement-save"), "nothing left to save").toBeNull()
  })

  it("asks what only a person knows, and brings them to it instead of saving", async () => {
    page = opened({ exit: { reason: "cut", hiredOn: "2020-07-01", lastDay: "2026-07-31", noticeOn: "2026-07-10" } })
    await render()
    expect(says("settlement-cut")).toContain("6 tam il işləyib: müavinət 1,7 orta aylıq maaşdır (1 000,00 ₼)"); expect(says("settlement-cut")).toContain("Xəbərdarlıq 42 gün olmalıdır, 21 gün verilib")
    await click(byTest("settlement-save"))
    expect(calls.some((call) => call.method === "POST")).toBe(false); await focused("settle-noticePaid"); expect(byTest("settlement-left")!.textContent).toContain("1 yer qalıb")
    await click(byTest("settle-noticePaid-yes"))
    expect(says("settlement-line-notice")).toContain("700,00 ₼"); expect(says("settlement-line-severance")).toContain("1 700,00 ₼"); expect(byTest("settlement-note-severanceAverage")).not.toBeNull()
    await click(byTest("settlement-save")); expect(calls.at(-2)!.body.draft.noticePaid).toBe(true)
  })

  it("offers the leave taken in the last month and adds it once, when it was not paid before", async () => {
    page = opened({ last: { monthDays: 20, workedDays: 5 } }, { last: { month: "2026-07", away: { leave: 15, sick: 0, absent: 0 }, ahead: 0, taken: { days: 21, cents: 75_000, name: "Məzuniyyət haqqı, 01.07.2026–21.07.2026" } } })
    await render(); expect(says("settlement-taken")).toContain("21 gün məzuniyyətdə olub: 750,00 ₼")
    // 250,00 and 287,83 less 43,36: tax 1,50 + 2,63, insurance 11,00 + 14,78, 2,69 and 10,76.
    expect(net()).toBe("494,47 ₼")
    await click(byTest("settlement-taken-add")); expect(byTest("settlement-taken")).toBeNull()
    // 250 and 750 are one month's income under one 200 AZN; the unused days stay by the average, 287,83.
    expect(net()).toBe("1 128,22 ₼"); expect(says("settlement-line-leave")).toContain("287,83 ₼"); noRawWords()
  })

  it("names the months nobody wrote a salary for, fills them with one press or leaves them out", async () => {
    page = opened({ salaries: [{ from: "2026-05-01", pay: { cents: 100_000, currency: "AZN" } }] }); await render()
    expect(says("settlement-average")).toContain("2 ayın maaşı yazılmayıb"); expect(net()).toBe("—")
    await click(byTest("settlement-save")); await focused("settle-months-2026-03"); expect(container.textContent).toContain(x("problems.months.required"))
    await click([...byTest("settlement-average")!.querySelectorAll("li button")][0]); expect(says("settlement-average")).toContain(x("average.skipped"))
    await click(byTest("settlement-fill")); expect((document.getElementById("settle-months-2026-04") as HTMLInputElement).value).toBe("1000"); expect(net()).toBe("1 128,22 ₼")
  })

  it("lets the accountant write a sum by hand, says so, and gives it back to the CRM", async () => {
    await render(); await click(byTest("settlement-write-medical")); await type("settle-hand-medical", "20")
    expect(says("settlement-line-medical")).toContain(x("byHand")); expect(byTest("settlement-withheld")!.textContent!.replace(/\s/g, " ")).toBe("153,85 ₼")
    await type("settle-hand-medical", "abc"); expect(says("settlement-line-medical")).toContain(x("problems.any.number"))
    await click(byTest("settlement-line-medical")!.querySelector("button")); expect(byTest("settlement-withheld")!.textContent).toContain("159,61")
    // Another sector: the four lines are the accountant's, and nothing is guessed.
    await click(byTest("settlement-tax-change")); await click(byTest("settlement-taxes-hand"))
    expect(byTest("settlement-receipt")!.querySelectorAll("input")).toHaveLength(4); expect(net()).toBe("—"); expect(says("settlement-tax")).toContain(x("tax.byHand"))
  })

  it("keeps an old calculation as it was, says what changed, and takes the new figures only when asked", async () => {
    const old = opened({ salaries: [{ from: "2020-01-01", pay: { cents: 90_000, currency: "AZN" } }] }).draft, { input } = readSettlementInput({ ...old, held: [{ name: "Avans", cents: "50" }] }, own, "AZN")
    page = opened({}, { version: "v0", saved: { draft: { ...old, held: [{ name: "Avans", cents: "50" }] }, result: calculateSettlement(input, own), on: "2026-07-20T10:00:00.000Z", by: "Aytən Quliyeva", stale: true } })
    await render(); expect(says("settlement-month")).toContain("900,00"); expect(byTest("settlement-stale")!.textContent).toContain(x("stale"))
    await click(byTest("settlement-refresh")); expect(says("settlement-month")).toContain("1 000,00"); expect(net()).toBe("1 078,22 ₼")
    // Somebody else saved meanwhile: nothing is lost on this screen.
    refuse = { status: 409, code: "MTM_ATTENDANCE_SETTLEMENT_STALE" }; await click(byTest("settlement-save"))
    expect(calls.at(-1)!.body.version).toBe("v0"); expect(byTest("settlement-tell")!.textContent).toBe(x("errors.MTM_ATTENDANCE_SETTLEMENT_STALE")); expect(net()).toBe("1 078,22 ₼")
  })

  it("asks for the leave left by the work year when nobody wrote what was used before", async () => {
    page = opened({ exit: { ...own, hiredOn: "2024-03-01" }, leave: null }, { leave: { known: false, years: [] } })
    await render(); expect(says("settlement-leave")).toContain(x("leave.unknown")); expect(net()).toBe("—"); expect(byTest("settlement-left")!.textContent).toContain("2 yer qalıb")
    await click(byTest("settlement-leave-change")); await type("settle-leave-0", "4"); await type("settle-leave-1", "0"); expect(says("settlement-line-leave")).toContain("131,58")
    await click(byTest("settlement-leave-earlier")); expect(byTest("settlement-leave-earlier"), "the first work year is the last to add").toBeNull()
    await type("settle-leave-0", "2"); expect(container.querySelectorAll('[data-testid="settlement-line-leave"]')).toHaveLength(2); expect(says("settlement-line-leave")).toContain("1 mart 2024 – 28 fevral 2025")
    await click(byTest("settlement-average-change")); await type("settle-months-2025-07", ""); expect(says("settlement-line-leave"), "and before the average is known").toBe("Məzuniyyət · 1 mart 2024 – 28 fevral 2025—")
  })

  it("asks about leave taken ahead, and speaks every language", async () => {
    page = opened({ leave: { years: [], overdrawn: 7.5 } }, { last: { month: "2026-07", away: { leave: 1, sick: 2, absent: 3 }, ahead: 5, taken: null } })
    await render(); expect(says("settlement-leave")).toContain("7,5 gün qabaqcadan istifadə edib. Pulu tutulsun?"); await click(byTest("settle-overusedHeld-yes"))
    expect(says("settlement-line-overused")).toContain("246,71"); expect(byTest("settlement-note-overLimit")).not.toBeNull(); expect(says("settlement-month")).toContain("məzuniyyət 1, xəstəlik 2, işə çıxmayıb 3"); noRawWords()
    for (const locale of ["ru", "en"] as const) { await act(async () => root.unmount()); root = createRoot(container); await render(locale); for (const part of ["month", "leave", "average", "other", "tax"]) await click(byTest(`settlement-${part}-change`)); noRawWords() }
    expect(says("settlement-leave")).toContain("Taken ahead: 7.5 days")
  })
})

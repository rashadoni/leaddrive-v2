// @vitest-environment jsdom
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { leaveOverlaps } from "@/components/mtm/leave/leave-calendar"
import { LeaveEmployeeSection } from "@/components/mtm/leave/leave-employee"
import { leaveRange } from "@/components/mtm/leave/leave-format"
import { LeaveSection, leavePeriod, type LeaveTab } from "@/components/mtm/leave/leave-section"
import type { LeaveEmployee, LeaveOrders, LeaveOverview, LeavePerson, LeaveQueueItem, LeaveSpan } from "@/lib/mtm/leave-contract"
import { leaveBalance, leaveChargedDates, type LeaveFacts } from "@/lib/mtm/leave-year"

const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/mtm/attendance/leave" }))
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const messages = Object.fromEntries(["az", "ru", "en"].map(locale => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))])) as Record<string, Record<string, Record<string, string>>>
const az = messages.az.personnelLeave

const TODAY = "2026-12-13", HOLIDAYS = ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-20"]
const names = { leave: { az: "İllik məzuniyyət", ru: "Ежегодный отпуск", en: "Annual leave" }, sick: { az: "Xəstəlik", ru: "Больничный", en: "Sick leave" }, trip: { az: "Ezamiyyət", ru: "Командировка", en: "Business trip" }, other: { az: "Ödənişsiz məzuniyyət", ru: "Без сохранения", en: "Unpaid leave" } }
const person = (id: string, name: string, department: string | null, hireDate: string | null, over: Partial<LeaveFacts> = {}, extra: Partial<LeavePerson> = {}): LeavePerson => ({ id, name, position: "Mütəxəssis", departmentId: department, departmentName: department,
  entitlementVersion: 0, ownBaseDays: null, ownExtraDays: over.entitlements?.at(-1)?.extraDays ?? 0, editable: true, balance: leaveBalance({ hireDate, cardSince: "2026-10-14", entitlements: [], opening: null, norms: [{ since: null, days: 21 }], taken: new Map(), ...over }, TODAY), ...extra })
const opening = (workYearStart: string, usedDays: number, carryDays = 0) => ({ workYearStart, usedDays, carryDays })
const span = (id: string, agentId: string, tone: LeaveSpan["tone"], from: string, to: string, status: LeaveSpan["status"] = "APPROVED"): LeaveSpan => ({ id, agentId, annual: tone === "leave", tone, names: names[tone], from, to, status, days: leaveChargedDates(from, to, new Set(HOLIDAYS)).length })
const spans = [span("s1", "aygun", "leave", "2027-01-18", "2027-01-31", "PENDING"), span("s2", "rauf", "leave", "2027-01-25", "2027-02-03"), span("s3", "leyla", "trip", "2026-12-14", "2026-12-18"), span("s4", "nigar", "sick", "2026-12-10", "2026-12-15"), span("s5", "orxan", "leave", "2026-12-28", "2027-01-10"), span("s6", "tural", "other", "2027-02-08", "2027-02-10", "PENDING")]
const details = (key: string) => ({ version: 1, kind: "ANNUAL_LEAVE", unit: "DAYS", startTime: null, endTime: null, timezone: "Asia/Baku", attachmentIds: [], dayKind: { key, names: names.leave } })
const queue = [
  { id: "s1", agentId: "aygun", employeeName: "Aygün Nəbiyeva", startDate: "2027-01-18", endDate: "2027-01-31", version: "v1", reason: "Ailə səfəri", canDecide: true, approval: { passesToHr: false, manager: null }, details: details("ANNUAL_LEAVE"),
    position: "Satış meneceri", departmentName: "Satış", departmentSize: 3, annual: true, tone: "leave", days: 13, balance: { before: 18, after: 5 }, balanceState: "READY", tooEarlyUntil: null, absent: [{ name: "Rauf Əliyev", from: "2027-01-25", to: "2027-02-03", pending: false }], holidays: ["2027-01-20"] },
  { id: "s6", agentId: "tural", employeeName: "Tural Quliyev", startDate: "2027-02-08", endDate: "2027-02-17", version: "v2", reason: "", canDecide: true, approval: { passesToHr: false, manager: null }, details: details("ANNUAL_LEAVE"),
    position: "Anbardar", departmentName: "Anbar", departmentSize: 2, annual: true, tone: "leave", days: 10, balance: { before: 7, after: -3 }, balanceState: "READY", tooEarlyUntil: "2027-03-01", absent: [], holidays: [] },
] as unknown as LeaveQueueItem[]
const overview = (over: Partial<LeaveOverview> = {}): LeaveOverview => ({ today: TODAY, from: "2026-12-01", to: "2027-02-28", canManage: true, canDecide: true, norm: { days: 21, version: null }, people: [
  person("aygun", "Aygün Nəbiyeva", "Satış", "2023-04-10", { opening: opening("2026-04-10", 8, 3), entitlements: [{ since: "2026-11-01", baseDays: null, extraDays: 2 }] }), person("rauf", "Rauf Əliyev", "Satış", "2024-02-01", { opening: opening("2026-02-01", 14), taken: new Map(leaveChargedDates("2027-01-25", "2027-02-03", new Set()).map(date => [date, 1])) }),
  person("leyla", "Leyla Məmmədova", "Satış", "2026-08-03"), person("nigar", "Nigar Hüseynova", "Mühasibatlıq", "2021-09-15", { opening: opening("2026-09-15", 0, 6) }), person("orxan", "Orxan Vəliyev", "Mühasibatlıq", "2022-01-17", { opening: opening("2026-01-17", 20), taken: new Map(leaveChargedDates("2026-12-28", "2027-01-10", new Set(HOLIDAYS)).map(date => [date, 1])) }),
  person("tural", "Tural Quliyev", "Anbar", null), person("samir", "Samir Abbasov", "Anbar", "2020-03-02", { entitlements: [{ since: "2026-11-01", baseDays: null, extraDays: 2 }] })], spans, queue, queueHasMore: false, holidays: HOLIDAYS, weekendDays: [0, 6], yearsWithoutHolidays: [], ...over })
const facts = { company: "Nümunə MMC", employee: "Orxan Vəliyev", position: "Mühasib", department: "Mühasibatlıq", director: "Vüqar Cəfərov", directorTitle: "Direktor" }
const order = { leaveRequestId: "s5", agentId: "orxan", from: "2026-12-28", to: "2027-01-10", days: 11, returnDate: "2027-01-11", workYear: { from: "2026-01-17", to: "2027-01-16" }, facts }
const orders = (over: Partial<LeaveOrders> = {}): LeaveOrders => ({ today: TODAY, nextNumber: "47-M", waiting: [{ ...order, noticeDays: 15 }], orders: [{ ...order, id: "o1", leaveRequestId: "old", number: "46-M", year: 2026, issuedOn: "2026-11-20", voidedAt: null, voidReason: null, leaveCancelled: false, facts: { ...facts, employee: "Rauf Əliyev" } }], ...over })

let container: HTMLDivElement, root: Root, calls: Array<{ path: string; method: string; body: any }>, answer: (path: string, method: string, body: any) => { status?: number; code?: string; data?: unknown }
beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []; push.mockClear()
  answer = path => { const query = new URL(path, "http://localhost").searchParams, from = query.get("from")!, to = query.get("to")!
    return { data: path.includes("/orders") ? orders() : overview({ from, to, spans: spans.filter(item => item.from <= to && item.to >= from) }) } }
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input), method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, method, body })
    const { status = 200, code, data } = answer(path, method, body)
    return new Response(JSON.stringify(status < 400 ? { success: true, data } : { error: "refused", code }), { status })
  }))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
async function draw(element: ReturnType<typeof createElement>, locale = "az") {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale, timeZone: "Asia/Baku", messages: messages[locale], children: element }))); await settle()
}
const open = (tab: LeaveTab = "calendar", locale = "az", canManage = true, focus: string | null = null) => draw(createElement(LeaveSection, { tab, today: TODAY, canManage, focus }), locale)
const q = <T extends HTMLElement = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const button = (text: string, within: ParentNode = container) => [...within.querySelectorAll("button")].find(item => item.textContent === text)!
const click = async (element: Element) => { await act(async () => element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle() }
async function type(input: HTMLInputElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
const submit = async (form: HTMLElement) => { await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); await settle() }
function keep(name: string) {
  const dir = process.env.LEAVE_HTML_DIR; if (!dir) return
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${name}.html`), container.innerHTML)
}

describe("Personnel → Leave, the screens", () => {
  it("asks for three months from today's, and one month at a time on a phone", async () => {
    expect(leavePeriod("2026-12-13", 0, 3)).toEqual({ from: "2026-12-01", to: "2027-02-28" })
    expect(leavePeriod("2026-12-13", -11, 1)).toEqual({ from: "2026-01-01", to: "2026-01-31" })
    await open()
    expect(calls.map(call => call.path)).toEqual(["/api/v1/mtm/attendance/leave?from=2026-12-01&to=2027-02-28"])
    await click(button(az.oneMonth)); await click(container.querySelector(`[aria-label="${az.nextMonth}"]`)!)
    expect(calls.at(-1)!.path).toContain("from=2027-01-01&to=2027-01-31")
  })
  it("puts on every request what deciding it takes, and decides with one press", async () => {
    await open(); keep("calendar")
    const card = q("leave-request-s1")!, short = q("leave-request-s6")!
    expect(q("leave-request-balance")!.textContent).toBe("Qalıq18→ təsdiqdən sonra5gün")
    expect(card.textContent).toContain("18–31 yanvar"); expect(card.textContent).toContain("Rauf Əliyev, 25 yanvar – 3 fevral"); expect(card.textContent).toContain("Bayram günləri sayılmır: 20 yanvar")
    expect(short.textContent).toContain("3 gün çatmır"); expect(short.textContent).toContain("1 mart 2027")
    await click(button(az.approve, card))
    expect(calls.find(call => call.method === "POST")).toMatchObject({ path: "/api/v1/mtm/attendance/requests/s1/decision", body: { decision: "APPROVED", version: "v1", note: null } })
    expect(container.querySelector('[role="status"]')!.textContent).toBe("Aygün Nəbiyeva: müraciət təsdiqləndi")
    // The balance of everyone may have moved: the screen reads itself again.
    expect(calls.filter(call => call.method === "GET")).toHaveLength(2)
  })
  it("refuses without a reason, sends it with one, and says the server's refusal in words", async () => {
    await open()
    const card = () => q("leave-request-s1")!
    await click(button(az.reject, card())); await click(button(az.reject, card()))
    expect(calls.some(call => call.method === "POST")).toBe(false)
    expect(card().querySelector('[role="alert"]')!.textContent).toBe(az.problemReason)
    await type(card().querySelector("input")!, "Yanvarda hesabat var")
    answer = (path, method) => method === "POST" ? { status: 409, code: "MTM_ATTENDANCE_REQUEST_CHANGED" } : { data: overview() }
    await click(button(az.reject, card()))
    expect(calls.at(-1)!.body).toMatchObject({ decision: "REJECTED", note: "Yanvarda hesabat var" })
    expect(card().querySelector('[role="alert"]')!.textContent).toBe(az.problemRequestChanged)
  })
  it("draws the calendar by departments, with overlaps, and opens a request from its bar", async () => {
    await open()
    const groups = [...q("leave-calendar")!.querySelectorAll('[role="group"][aria-label]')].map(item => item.getAttribute("aria-label")).filter(label => label !== az.period)
    expect(groups).toEqual(["Anbar", "Mühasibatlıq", "Satış"])
    expect(leaveOverlaps(spans.filter(item => ["aygun", "rauf", "leyla"].includes(item.agentId)), "2026-12-01", "2027-02-28")).toEqual([{ from: "2027-01-25", to: "2027-01-31", people: 2 }])
    expect(q("leave-calendar")!.textContent).toContain("2 nəfər")
    expect(q("leave-person-tural")!.textContent).toContain("?")
    await click(q("leave-span-s2")!)
    expect(push).toHaveBeenCalledWith("/mtm/attendance/requests?requestId=s2")
    expect(leaveRange("2026-12-28", "2027-01-10", "ru")).toBe("28 декабря – 10 января")
  })
  it("on a phone shows one month, only those who are away in it", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }))
    await open(); keep("calendar-phone")
    expect(calls[0].path).toContain("from=2026-12-01&to=2026-12-31")
    expect(button(az.threeMonths)).toBeUndefined()
    expect(q("leave-person-samir")).toBeNull(); expect(q("leave-person-nigar")).not.toBeNull()
  })
  it("opens a large company on those who are away, the rest one press further", async () => {
    const crowd = Array.from({ length: 70 }, (_, index) => person(`p${index}`, `Əməkdaş ${index}`, "Satış", "2026-08-01"))
    answer = () => ({ data: overview({ people: [...overview().people, ...crowd] }) })
    await open()
    expect(q("leave-person-p5")).toBeNull(); expect(q("leave-person-aygun")).not.toBeNull()
    await click(button(az.showEveryone))
    expect(q("leave-person-p5")).not.toBeNull()
  })
  it("asks for the missing fact in the row itself and saves it once", async () => {
    await open("balances"); keep("balances")
    const rows = [...q("leave-balances")!.querySelectorAll("tbody tr")].map(row => row.getAttribute("data-testid"))
    expect(rows.slice(0, 2)).toEqual(["leave-row-tural", "leave-row-samir"])
    expect(q("leave-row-aygun")!.textContent).toContain("26 = 21 + 2 əlavə + 3 keçən il")
    const form = q("leave-opening-tural")!, [hire, used] = [...form.querySelectorAll("input")]
    await submit(form)
    expect(form.querySelector('[role="alert"]')!.textContent).toBe(az.problemHireRequired)
    await type(hire, "2024-05-06")
    await submit(form)
    const bodies = () => calls.filter(call => call.method === "POST").map(call => call.body)
    expect(bodies()[0]).toMatchObject({ agentId: "tural", hireDate: "2024-05-06", expectedVersion: 0 }); expect(bodies()[0]).not.toHaveProperty("opening")
    // The additional days HR gave before are sent back as they are, not as the unknown balance shows them.
    await type([...q("leave-opening-samir")!.querySelectorAll("input")][0], "7.5")
    await submit(q("leave-opening-samir")!)
    expect(bodies()[1]).toMatchObject({ agentId: "samir", extraDays: 2, opening: { usedDays: 7.5, carryDays: 0 } }); expect(bodies()[1]).not.toHaveProperty("hireDate")
    expect(used).toBeTruthy()
  })
  it("gives a manager the same screens without what only HR may do", async () => {
    answer = () => ({ data: overview({ canManage: false, canDecide: false, queue: [], people: overview().people.map(item => ({ ...item, editable: false })) }) })
    await open("balances", "ru", false)
    expect(container.textContent).not.toContain(messages.ru.personnelLeave.recordFor)
    expect(container.querySelector("form")).toBeNull()
    expect([...container.querySelectorAll('[data-testid="attendance-tabs"] a')].map(link => link.textContent)).toEqual(["Календарь", "Остатки"])
  })
  it("issues the order that is open, shows it on paper first and voids one only with a reason", async () => {
    await open("orders"); keep("orders")
    expect(q("leave-order-paper")!.textContent).toContain("ƏMR № 47-M"); expect(q("leave-order-paper")!.textContent).toContain("layihə"); expect(q("leave-order-paper")!.textContent).toContain("Orxan Vəliyev")
    const input = q("leave-order-form")!.querySelector("input")!
    await type(input, "12")
    expect(q("leave-order-paper")!.textContent).toContain("ƏMR № 12")
    answer = (path, method) => method === "POST" ? { data: { order: { ...orders().orders[0], id: "o2", number: "12" } } } : { data: path.includes("/orders") ? orders({ waiting: [], orders: [{ ...orders().orders[0], id: "o2", number: "12" }] }) : overview() }
    await submit(q("leave-order-form")!)
    expect(calls.find(call => call.method === "POST")!.body).toEqual({ leaveRequestId: "s5", number: "12", issuedOn: TODAY })
    expect(container.querySelector<HTMLAnchorElement>('a[href$="/orders/o2/pdf"]')!.textContent).toBe(az.downloadPdf)
    expect(q("leave-order-paper")!.textContent).not.toContain("layihə")
    await click(button(az.voidOrder)); await click(button(az.voidOrder))
    expect(calls.filter(call => call.method === "POST")).toHaveLength(1)
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(az.problemReason)
  })
  it("shows an employee's balance, what it is made of and every leave with its order", async () => {
    const card: LeaveEmployee = { today: TODAY, norm: 21, person: overview().people[0], history: [{ ...spans[0], closed: null, orderId: null, orderNumber: null }, { ...span("h1", "aygun", "leave", "2026-08-03", "2026-08-10"), closed: null, orderId: "o1", orderNumber: "31-M" }, { ...span("h2", "aygun", "sick", "2026-06-01", "2026-06-03"), closed: null, orderId: null, orderNumber: null }] }
    answer = () => ({ data: card })
    await draw(createElement(LeaveEmployeeSection, { agentId: "aygun" })); keep("employee")
    expect(q("leave-employee-left")!.textContent).toBe("18")
    expect(container.textContent).toContain("Baxılan müraciət təsdiqlənsə, 5 gün qalacaq")
    expect([...container.querySelectorAll("a")].find(link => link.textContent === "Əmr № 31-M")!.getAttribute("href")).toBe("/mtm/attendance/leave?tab=orders&focus=o1")
    await click(button(az.change))
    const form = q("leave-entitlement-form")!, [base, extra, reason] = [...form.querySelectorAll("input")]
    expect([base.value, extra.value]).toEqual(["21", "2"])
    await type(extra, "4"); await type(reason, "14 yaşadək iki uşaq"); await submit(form)
    // The company's norm is not fixed on the person just because the field showed it.
    expect(calls.find(call => call.method === "POST")!.body).toMatchObject({ agentId: "aygun", baseDays: null, extraDays: 4, reason: "14 yaşadək iki uşaq" })
  })
  it("speaks three languages without a missing word", async () => {
    const errors: unknown[] = [], spy = vi.spyOn(console, "error").mockImplementation((...args) => { errors.push(args[0]) })
    for (const locale of ["az", "ru", "en"]) for (const tab of ["calendar", "balances", "orders"] as const) { await open(tab, locale); expect(container.textContent).not.toMatch(/personnelLeave|\{\w+\}/) }
    spy.mockRestore()
    expect(errors.filter(error => /MISSING|FORMATTING|IntlError/.test(String(error)))).toEqual([])
  })
})

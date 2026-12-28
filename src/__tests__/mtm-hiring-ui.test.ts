// @vitest-environment jsdom
/**
 * Personnel → «Vakansiyalar» on the screen (docs/mockups/personnel-hiring, owner 2026-12-28): the real page in jsdom, in
 * Azerbaijani, the server behind `fetch`. Five questions make a vacancy and what a question lacks is said in it; a card is
 * carried from column to column; the program asks what to do next; somebody who may not take on is not offered it; and the
 * candidate's own page asks for the consent before it sends anything. People are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement, useMemo, useSyncExternalStore, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createTranslator, NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The address bar as Next follows it: pushState reaches useSearchParams without a new page.
const nav = vi.hoisted(() => ({ listeners: new Set<() => void>() }))
vi.mock("next/navigation", () => ({
  usePathname: () => "/mtm/attendance/hiring",
  useSearchParams: () => {
    const search = useSyncExternalStore((changed) => { nav.listeners.add(changed); return () => { nav.listeners.delete(changed) } }, () => window.location.search)
    return useMemo(() => new URLSearchParams(search), [search])
  },
}))
vi.mock("@/lib/demo-center/form-challenge-client", () => ({ prepareDemoFormSolution: vi.fn(async () => ({ salt: "solved" })) }))
import { MtmAttendanceHiringPage } from "@/components/mtm/attendance-hiring-page"
import { VacancyPageView } from "@/components/mtm/vacancy-page"
import type { CandidateCard, CandidateRow, HiringPage, VacancyBoard, VacancyRow } from "@/lib/mtm/hiring-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const messages = Object.fromEntries(["az", "ru", "en"].map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]))
const t = createTranslator({ locale: "az", messages: messages.az, namespace: "personnelHiring" }), v = createTranslator({ locale: "az", messages: messages.az, namespace: "vacancyPage" })
const API = "/api/v1/mtm/attendance/hiring", TODAY = "2026-12-28", TZ = "Asia/Baku"
type Call = { method: string; url: string; body: any }
let root: Root, container: HTMLDivElement, calls: Call[], page: HiringPage, board: VacancyBoard, card: CandidateCard, refusal: { status: number; code: string; problem?: string; detail?: unknown } | null

const vacancy = (over: Partial<VacancyRow> = {}): VacancyRow => ({ id: "v1", title: "Satış meneceri", headcount: 2, left: 2, pay: { fromCents: 100_000, toCents: 130_000, currency: "AZN" }, wants: ["ready:russian"], about: null, place: "Bakı", positionId: "p1", lead: { id: "zaur", name: "Zaur Demo" }, openedAt: "2026-12-16T08:00:00Z", closedAt: null, updatedAt: "2026-12-16T08:00:00Z", stages: { new: 1, call: 0, meet: 1, offer: 0, hired: 0 }, rejected: 1, total: 3, erased: false, days: 12, ...over })
const row = (over: Partial<CandidateRow> = {}): CandidateRow => ({ id: "c1", vacancyId: "v1", name: "Rəna Demo", stage: "new", todo: "call", source: "insta", stars: null, meetAt: null, nextAt: null, rejectReason: null, ...over })
const candidate = (over: Partial<CandidateCard> = {}): CandidateCard => ({ ...row(), vacancy: { id: "v1", title: "Satış meneceri", place: "Bakı", pay: vacancy().pay, closed: false, left: 2 }, company: "Nümunə MMC", companySlug: "numune", phone: "+994500000101", email: null, note: "", referredBy: null, appliedAt: "2026-12-26T08:00:00Z", own: false, file: null, agreed: false, hiredAgentId: null, history: [{ kind: "added", about: null, at: "2026-12-26T08:00:00Z", by: "Zaur Demo" }], manages: true, today: TODAY, timezone: TZ, ...over })
const said = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status < 400, data }), { status })

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET", form = init?.body instanceof FormData ? init.body : null
  calls.push({ method, url, body: form ? { ...JSON.parse(String(form.get("input") ?? "{}")), file: (form.get("file") as File | null)?.name ?? null } : typeof init?.body === "string" ? JSON.parse(init.body) : null })
  const body = calls.at(-1)!.body
  if (method !== "GET" && refusal) { const { status, ...rest } = refusal; return new Response(JSON.stringify({ error: rest.code, ...rest }), { status }) }
  if (url === API) return said(method === "GET" ? page : { id: "v1" })
  if (url === `${API}/choices`) return said({ positions: [{ id: "p1", name: "Satış meneceri", unit: "Satış", vacant: 2, payCents: 115_000 }, { id: "p2", name: "Kassir", unit: "Mağaza", vacant: 0, payCents: null }], leads: [{ id: "zaur", name: "Zaur Demo" }, { id: "gunel", name: "Günel Nümunə" }], currency: "AZN", company: "Nümunə MMC", me: "gunel" })
  if (url === `${API}/vacancies/v1`) return said(method === "GET" ? board : { id: "v1", closed: body.action === "close" })
  if (url === `${API}/vacancies/v1/candidates`) return said({ id: "c9" })
  if (url === `${API}/candidates/c1/hire`) { if (method === "GET") return said({ name: "Rəna Demo", phone: "+994500000101", position: "Satış meneceri", departmentId: "sales", teamId: null, hireDate: "2026-12-29", departments: [{ id: "sales", name: "Satış" }], teams: [] }); card = { ...card, stage: "hired", todo: "hired", hiredAgentId: "agent-9", vacancy: { ...card.vacancy, left: 0 } }; return said({ agentId: "agent-9", name: "Rəna Demo", left: 0, vacancyId: "v1" }) }
  if (url.startsWith(`${API}/candidates/`)) {
    if (method === "PATCH") card = { ...card, ...body }
    if (method === "POST") card = { ...card, ...(body.action === "missed" ? { stage: "call", todo: "later", nextAt: "2026-12-29T06:00:00Z" } : body.action === "meet" ? { stage: "meet", todo: "meeting", meetAt: "2026-12-29T07:00:00Z" } : body.action === "offer" ? { stage: "offer", todo: "answer" } : body.action === "reject" ? { todo: "rejected", rejectReason: body.reason } : {}) }
    return said(card)
  }
  if (url.startsWith("/api/v1/public/vacancy/")) return said(null)
  return said(null, 404)
}
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const render = async (element: ReactElement, locale = "az") => { await act(async () => root.render(createElement(NextIntlClientProvider, { locale, timeZone: TZ, messages: messages[locale], children: element }))); await settle() }
const open = async (query = "") => { window.history.replaceState(null, "", `/mtm/attendance/hiring${query}`); await render(createElement(MtmAttendanceHiringPage)) }
const all = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)], one = (id: string) => all(id)[0] ?? null
const press = async (element: Element | null | undefined) => { expect(element, "the element to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const type = async (id: string, value: string) => { const input = one(id) as HTMLInputElement; expect(input, id).toBeTruthy(); await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) }); await settle() }
const sent = (method = "POST") => calls.filter((call) => call.method === method)
const drag = async (from: Element, to: Element) => {
  const event = (name: string) => { const made = new Event(name, { bubbles: true, cancelable: true }); Object.defineProperty(made, "dataTransfer", { value: { setData: () => undefined, effectAllowed: "" } }); return made }
  await act(async () => { from.dispatchEvent(event("dragstart")); to.dispatchEvent(event("dragover")); to.dispatchEvent(event("drop")) }); await settle()
}
/** No key of the messages and no unfilled place stands on the screen. */
const plain = () => expect(container.textContent).not.toMatch(/personnelHiring\.|vacancyPage\.|attendanceFirst\.|\{[a-zA-Z]+\}|undefined|NaN/)

beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); calls = []; refusal = null
  page = { today: TODAY, timezone: TZ, manages: true, vacancies: [vacancy()], closed: [vacancy({ id: "v0", title: "Qrafik dizayner", closedAt: "2026-12-01T08:00:00Z", days: 14, total: 11 })],
    waiting: [{ kind: "meeting", count: 1, first: { ...row({ id: "c2", name: "Kamil Demo", stage: "meet", todo: "meeting", meetAt: "2026-12-28T11:00:00Z" }), vacancy: "Satış meneceri" } }, { kind: "call", count: 2, first: { ...row(), vacancy: "Satış meneceri" } }] }
  board = { vacancy: vacancy(), today: TODAY, timezone: TZ, manages: true, people: [{ id: "orxan", name: "Orxan Nümunə" }], candidates: [row(), row({ id: "c2", name: "Kamil Demo", stage: "meet", todo: "met", meetAt: "2026-12-27T11:00:00Z", stars: 4 }), row({ id: "c3", name: "Elvin Demo", todo: "rejected", rejectReason: "pay" })], sources: [{ source: "insta", count: 2 }, { source: "team", count: 1 }], links: null, eraseOn: null }
  card = candidate()
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
  const push = window.history.pushState.bind(window.history)
  vi.spyOn(window.history, "pushState").mockImplementation((...args) => { push(...args); nav.listeners.forEach((changed) => changed()) })
  window.scrollTo = vi.fn() as never
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("the page of vacancies", () => {
  it("says who waits today, by the company's clock, and opens them", async () => {
    await open()
    expect(one("hiring-waiting-meeting")!.textContent).toContain(t("waiting.meetingAt", { when: "bu gün, 15:00" }))
    expect(one("hiring-waiting-call")!.textContent).toContain("2 nəfərə zəng edin")
    expect(one("hiring-vacancy")!.textContent).toContain("2 nəfər axtarırıq, 12 gündür")
    expect(one("hiring-vacancy-meet")!.textContent).toContain("1"); expect(one("hiring-vacancy-offer")).toBeNull()
    plain()
    await press(one("hiring-waiting-call"))
    expect(window.location.search).toBe("?candidate=c1"); expect(one("hiring-question")!.textContent).toBe(t("ask.call", { name: "Rəna" }))
  })
  it("explains itself to a company without vacancies, and to a manager who leads none", async () => {
    page = { ...page, vacancies: [], closed: [], waiting: [] }
    await open(); expect(one("hiring-empty")!.textContent).toContain(t("emptyHow")); expect(all("hiring-new")).toHaveLength(1)
    page = { ...page, manages: false }; await act(async () => root.unmount()); root = createRoot(container)
    await open(); expect(one("hiring-empty")!.textContent).toContain(t("emptyLeadHow")); expect(one("hiring-new")).toBeNull()
  })
})

describe("a vacancy in five questions", () => {
  it("asks one thing at a time, shows the advertisement as it grows, and sends what was answered", async () => {
    await open("?new=1")
    expect(one("vacancy-advert-pay")).toBeNull()
    await press(one("hiring-form-next")); expect(one("field-problem")!.textContent).toBe(t("problems.title.choose"))
    await press(all("hiring-position")[0]); expect(one("vacancy-advert-title")!.textContent).toBe("Satış meneceri")
    await press(one("hiring-form-next")); expect(one("hiring-form-step")!.textContent).toBe(t("form.step", { step: 2, of: 5 }))
    // As many as there are empty places, unless said otherwise.
    expect(one("hiring-count-2")!.getAttribute("aria-pressed")).toBe("true")
    await press(one("hiring-form-next")); await press(one("hiring-form-next")); expect(one("field-problem")!.textContent).toBe(t("problems.pay.choose"))
    await press(one("hiring-pay-show")); expect((one("hiring-pay-from") as HTMLInputElement).value).toBe("1150")
    await type("hiring-pay-from", "1400"); await type("hiring-pay-to", "1300"); await press(one("hiring-form-next")); expect(one("field-problem")!.textContent).toBe(t("problems.pay.order"))
    await type("hiring-pay-from", "1000"); expect(one("vacancy-advert-pay")!.textContent).toMatch(/^1 000–1 300 /)
    await press(one("hiring-form-next")); await press(one("hiring-want-russian")); await type("hiring-want", "Şənbə iş günüdür"); await press(one("hiring-want")!.closest("form")!.querySelector("button[type=submit]")); await type("hiring-place", "Bakı")
    expect(one("vacancy-advert")!.textContent).toContain("Rus dili bilsin"); expect(one("vacancy-advert")!.textContent).toContain("Şənbə iş günüdür")
    await press(one("hiring-form-next"))
    // The one who opens it leads it, until somebody else is chosen.
    expect(all("hiring-lead").map((lead) => [lead.textContent, lead.getAttribute("aria-pressed")])).toEqual([[t("form.lead.me", { name: "Günel Nümunə" }), "true"], ["Zaur Demo", "false"]])
    await press(all("hiring-lead")[1]); plain(); await press(one("hiring-form-next"))
    expect(sent()).toEqual([{ method: "POST", url: API, body: { title: "Satış meneceri", positionId: "p1", headcount: 2, pay: { from: "1000", to: "1300" }, wants: ["ready:russian", "Şənbə iş günüdür"], about: "", place: "Bakı", leadUserId: "zaur" } }])
    expect(window.location.search).toBe("?vacancy=v1"); expect(one("hiring-board-title")!.textContent).toBe("Satış meneceri")
  })
  it("comes back to the question the server refused, and changes a kept vacancy without asking everything again", async () => {
    await open("?edit=v1")
    expect(one("vacancy-advert-pay")!.textContent).toMatch(/^1 000–1 300 /)
    refusal = { status: 400, code: "MTM_ATTENDANCE_VACANCY_INVALID", problem: "lead:unknown" }
    await press(one("hiring-form-save"))
    expect(one("hiring-form-step")!.textContent).toBe(t("form.step", { step: 5, of: 5 })); expect(one("field-problem")!.textContent).toBe(t("problems.lead.unknown"))
    refusal = null; await press(one("hiring-lead-nobody")); await press(one("hiring-form-next"))
    expect(sent("PUT").at(-1)).toMatchObject({ url: `${API}/vacancies/v1`, body: { title: "Satış meneceri", positionId: "p1", headcount: 2, pay: { from: "1000", to: "1300" }, leadUserId: null } })
  })
})

describe("the board", () => {
  it("keeps everybody in their column and those who did not fit below", async () => {
    await open("?vacancy=v1")
    expect(["new", "call", "meet", "offer", "hired"].map((stage) => one(`hiring-column-${stage}`)!.dataset.count)).toEqual(["1", "0", "1", "0", "0"])
    expect(all("hiring-card").map((item) => item.textContent)).toEqual([expect.stringContaining(t("todo.call")), expect.stringContaining(t("todo.met"))])
    expect(one("hiring-gone-card")!.textContent).toBe("Elvin Demo"); expect(one("hiring-links")).toBeNull(); plain()
  })
  it("moves a card that is dropped, asks when before a meeting and opens the employee's card before «taken on»", async () => {
    await open("?vacancy=v1"); const [rena] = all("hiring-card")
    await drag(rena, one("hiring-column-offer")!); expect(sent()).toEqual([{ method: "POST", url: `${API}/candidates/c1`, body: { action: "move", stage: "offer", seen: "new" } }])
    await drag(all("hiring-card")[0], one("hiring-column-meet")!); expect(window.location.search).toBe("?candidate=c1&ask=time"); expect(one("hiring-question")!.textContent).toBe(t("ask.when"))
    expect(sent()).toHaveLength(1)
    await act(async () => root.unmount()); root = createRoot(container); await open("?vacancy=v1")
    await drag(all("hiring-card")[0], one("hiring-column-hired")!); expect(window.location.search).toBe("?candidate=c1&ask=hire"); expect(one("hiring-hire")).toBeTruthy(); expect(sent()).toHaveLength(1)
  })
  it("leaves taking on to HR when a manager drops a card there, and offers them neither closing nor changing", async () => {
    board = { ...board, manages: false }; await open("?vacancy=v1")
    expect(one("hiring-close")).toBeNull(); expect(one("hiring-edit")).toBeNull(); expect(one("hiring-add")).toBeTruthy()
    await drag(all("hiring-card")[0], one("hiring-column-hired")!)
    expect(one("hiring-board-said")!.textContent).toBe(t("hrTakesOn")); expect(sent()).toEqual([])
  })
  it("writes a candidate in with the resume, says what is wrong at its field and opens the one who has this number", async () => {
    await open("?vacancy=v1&add=1")
    refusal = { status: 400, code: "MTM_ATTENDANCE_CANDIDATE_INVALID", problem: "source:required" }
    await type("candidate-name", "Nigar Demo"); await type("candidate-phone", "500000105"); await press(one("candidate-save")); expect(one("field-problem")!.textContent).toBe(t("problems.source.required"))
    await press(one("candidate-source-team")); await act(async () => { const select = one("candidate-referred") as HTMLSelectElement; select.value = "orxan"; select.dispatchEvent(new Event("change", { bubbles: true })) })
    refusal = { status: 409, code: "MTM_ATTENDANCE_CANDIDATE_INVALID", problem: "phone:taken", detail: { candidateId: "c1" } }
    await press(one("candidate-save")); expect(one("field-problem")!.textContent).toBe(t("problems.phone.taken"))
    expect(sent().at(-1)!.body).toEqual({ name: "Nigar Demo", phone: "+994500000105", source: "team", referredBy: "orxan", note: "", file: null })
    await press(one("candidate-open-same")); expect(window.location.search).toBe("?candidate=c1")
  })
  it("asks before closing and says what closing means", async () => {
    await open("?vacancy=v1"); await press(one("hiring-close")); expect(one("hiring-close-ask")!.textContent).toContain(t("closeMeans")); expect(sent()).toEqual([])
    await press(one("hiring-close-yes")); expect(sent()).toEqual([{ method: "POST", url: `${API}/vacancies/v1`, body: { action: "close" } }])
  })
})

describe("one candidate", () => {
  it("goes from a call to an offer by what the program asks", async () => {
    await open("?candidate=c1")
    expect((one("candidate-call") as HTMLAnchorElement).href).toBe("tel:+994500000101"); expect((one("candidate-whatsapp") as HTMLAnchorElement).href).toBe("https://wa.me/994500000101")
    await press(one("hiring-missed")); expect(sent()[0].body).toEqual({ action: "missed", seen: "new" }); expect(one("hiring-candidate-said")!.textContent).toBe(t("missedSaid")); expect(one("hiring-question")!.textContent).toBe(t("ask.later", { name: "Rəna", when: "sabah" }))
    await press(one("hiring-invite")); expect(all("hiring-slot").map((slot) => slot.textContent)).toEqual(["sabah, 11:00", "sabah, 16:00", "30 dekabr, 15:00", "4 yanvar, 10:00"])
    await press(all("hiring-slot")[0]); expect(sent()[1].body).toEqual({ action: "meet", at: "2026-12-29T11:00", seen: "call" })
    // The invitation names the day itself: it may be read tomorrow.
    expect(one("hiring-invitation-text")!.textContent).toBe("Salam, Rəna. Sizi Satış meneceri vəzifəsi üzrə müsahibəyə gözləyirik: 29 dekabr, 11:00. Ünvan: Bakı.\nGələ biləcəyinizi yazın. Nümunə MMC")
    expect(decodeURIComponent((one("hiring-invitation") as HTMLAnchorElement).href)).toContain("https://wa.me/994500000101?text=Salam, Rəna.")
    await press(one("hiring-star-4")); expect(sent("PATCH")[0].body).toEqual({ stars: 4 })
    await type("hiring-note", "Yaxşı danışır"); await act(async () => { one("hiring-note")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) }); await settle()
    expect(sent("PATCH")[1].body).toEqual({ note: "Yaxşı danışır" }); expect(one("hiring-note-state")!.textContent).toBe(t("saved"))
    await press(one("hiring-offer")); expect(one("hiring-question")!.textContent).toBe(t("ask.answer", { name: "Rəna" })); plain()
  })
  it("asks why somebody does not fit and has a polite answer ready", async () => {
    await open("?candidate=c1"); await press(one("hiring-no")); expect(sent()).toEqual([])
    await press(one("hiring-why-experience")); expect(sent()[0].body).toEqual({ action: "reject", reason: "experience", seen: "new" })
    // What is sent to them names no reason.
    expect(one("hiring-refusal-text")!.textContent).toContain("Bu dəfə başqa namizədi seçdik"); expect(one("hiring-refusal-text")!.textContent).not.toContain(t("reasons.experience")); expect(one("hiring-restore")).toBeTruthy()
  })
  it("shows what stands now when somebody else has moved the card", async () => {
    await open("?candidate=c1"); card = { ...card, stage: "offer", todo: "answer" }
    refusal = { status: 409, code: "MTM_ATTENDANCE_CANDIDATE_MOVED" }; await press(one("hiring-missed"))
    expect(one("hiring-candidate-said")!.textContent).toBe(t("errors.MTM_ATTENDANCE_CANDIDATE_MOVED")); expect(one("hiring-question")!.textContent).toBe(t("ask.answer", { name: "Rəna" }))
  })
  it("takes them on from a card that is already filled in, and says what comes next", async () => {
    card = candidate({ stage: "offer", todo: "agreed", agreed: true }); await open("?candidate=c1"); await press(one("hiring-take-on"))
    expect(all("hire-fact").map((fact) => fact.textContent)).toEqual(["Rəna Demo", "+994 50 000 01 01", "Satış meneceri", "Satış", "29 dekabr 2026"])
    await press(one("hire-yes"))
    expect(sent()).toEqual([{ method: "POST", url: `${API}/candidates/c1/hire`, body: { name: "Rəna Demo", phone: "+994500000101", position: "Satış meneceri", hireDate: "2026-12-29", departmentId: "sales", teamId: null } }])
    expect((one("hired-contract") as HTMLAnchorElement).getAttribute("href")).toBe("/mtm/attendance/documents?template=contract&person=agent-9"); expect((one("hired-card") as HTMLAnchorElement).getAttribute("href")).toBe("/mtm/attendance/people/agent-9")
    expect(decodeURIComponent((one("hired-time") as HTMLAnchorElement).href)).toMatch(/^https:\/\/wa\.me\/994500000101\?text=[\s\S]*numune/)
    // Everybody has been found: the vacancy may be closed here.
    await press(one("hired-close-yes")); expect(sent()[1]).toEqual({ method: "POST", url: `${API}/vacancies/v1`, body: { action: "close" } }); plain()
  })
  it("offers to tie the candidate to the employee who has this number", async () => {
    card = candidate({ stage: "offer", todo: "answer" }); await open("?candidate=c1&ask=hire")
    refusal = { status: 409, code: "MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN" }; await press(one("hire-yes")); expect(one("hire-problem")!.textContent).toBe(t("errors.MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN"))
    refusal = null; await press(one("hire-link")); expect(sent().at(-1)!.body).toEqual({ link: true, phone: "+994500000101" })
  })
  it("lets the manager say «agreed» and leaves the rest to HR", async () => {
    card = candidate({ stage: "offer", todo: "answer", manages: false }); await open("?candidate=c1&ask=hire")
    expect(one("hiring-hire")).toBeNull(); expect(one("hiring-take-on")).toBeNull(); expect(one("candidate-erase")).toBeNull()
    await press(one("hiring-agreed")); expect(sent()[0].body).toEqual({ action: "agreed", seen: "offer" }); expect(one("hiring-candidate-said")!.textContent).toBe(t("agreedSaid"))
  })
  it("asks before erasing for good", async () => {
    await open("?candidate=c1"); await press(one("candidate-erase")); expect(one("candidate-erase-ask")!.textContent).toContain(t("eraseAsk")); expect(sent("DELETE")).toEqual([])
    await press(one("candidate-erase-yes")); expect(sent("DELETE")).toHaveLength(1); expect(window.location.search).toBe("?vacancy=v1")
  })
})

describe("the candidate's own page", () => {
  const advert = { company: "Nümunə MMC", title: "Kassir", pay: null, wants: ["ready:teach", "Şənbə iş günüdür"], about: null, place: "Bakı" }
  it("asks for the consent and sends nothing without it", async () => {
    await render(createElement(VacancyPageView, { token: "o.v.m", advert, source: "qr" }))
    expect(one("vacancy-advert")!.textContent).toContain(v("payByAgreement"))
    const field = (name: string) => container.querySelector<HTMLInputElement>(`#apply-${name}`)!, write = async (name: string, value: string) => { field(name).dataset.testid = `apply-${name}`; await type(`apply-${name}`, value) }
    await press(one("apply-send")); expect(one("field-problem")!.textContent).toBe(v("problems.name"))
    await write("name", "Aysel Demo"); await press(one("apply-send")); expect(one("field-problem")!.textContent).toBe(v("problems.phone"))
    await write("phone", "500000109"); await press(one("apply-send")); expect(one("field-problem")!.textContent).toBe(v("problems.consent")); expect(sent()).toEqual([])
    await press(one("apply-consent")); await press(one("apply-send"))
    expect(sent()).toEqual([{ method: "POST", url: "/api/v1/public/vacancy/o.v.m", body: { name: "Aysel Demo", phone: "+994500000109", website: "", consent: true, source: "qr", challenge: { salt: "solved" }, file: null } }])
    expect(one("vacancy-sent")!.textContent).toContain(v("received", { company: "Nümunə MMC" })); plain()
  })
  it("says one thing of a closed vacancy, a made-up link and a page that is not open", async () => {
    await render(createElement(VacancyPageView, { token: "x", advert: null, source: "site" })); expect(one("vacancy-gone")!.textContent).toContain(v("gone")); expect(one("vacancy-form")).toBeNull(); expect(calls).toEqual([])
  })
  it("speaks the reader's language, the company's own words as they are", async () => {
    await render(createElement(VacancyPageView, { token: "o.v.m", advert, source: "site" }), "ru"); expect(one("vacancy-advert")!.textContent).toContain("Без опыта научим"); expect(one("vacancy-advert")!.textContent).toContain("Şənbə iş günüdür"); plain()
  })
})

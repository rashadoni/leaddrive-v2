// @vitest-environment jsdom
/**
 * «Kabinetim» on the screen (owner 2026-12-20, step 3 of the mock «Панель, карточка сотрудника, SİMA»): the real
 * page in jsdom, in Azerbaijani, the kabinet's server behind `fetch`.
 *
 *  - Signed out, it asks for the number and the password of Time, names the company of the link, and says a refusal in
 *    words — never a code.
 *  - Signed in, it is the wall «Bütün modullar»: «Bu gün» with the day, what waits and the leave left; two blocks of
 *    tiles with live figures; a tile opens its section under the pair of blocks; the search finds a section with or
 *    without Azerbaijani letters.
 *  - «İmzala» opens the signing page in the window the press opened.
 *  - A request is sent as Time's own store reads it.
 *  - Step 3b: «Tabelim» is the month as a calendar with a day's detail; «Əməkdaşlar» finds a colleague typed without
 *    Azerbaijani letters and calls the work phone; «Komandanın təqvimi» sits under «Məzuniyyət»; «Rəhbərlər üçün» is
 *    drawn only for a manager, a refusal asks why and a decision sends the request as it was read.
 *
 * People and numbers are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { KabinetApp } from "@/components/kabinet/kabinet-app"
import { AttendanceRequestInputSchema } from "@/lib/mtm/attendance-request-contract"
import type { KabinetPanel } from "@/lib/mtm/kabinet/panel"
import type { KabinetDocument } from "@/lib/mtm/kabinet/documents"
import type { KabinetColleague, KabinetMonth, KabinetMonthDay, KabinetTeamLeave } from "@/lib/mtm/kabinet/team"
import type { KabinetApproval, KabinetTeamToday } from "@/lib/mtm/kabinet/lead"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const API = "/api/v1/public/kabinet"
let certificates: Array<Record<string, unknown>> = []
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })

const panel: KabinetPanel = {
  person: { name: "Aynur Məmmədova", position: "Marketinq mütəxəssisi", department: "Marketinq", team: null, phone: "+994501234567", language: "az", role: "EMPLOYEE" },
  company: { name: "Nümunə MMC", slug: "numune" },
  timezone: "Asia/Baku",
  today: { date: "2026-12-22", status: "STARTED", startedAt: "2026-12-22T05:02:00.000Z", completedAt: null, workedSeconds: 9000 },
  leave: { state: "READY", hireDate: "2025-03-03", workYear: { from: "2026-03-03", to: "2027-03-02" }, baseDays: 21, extraDays: 0, carryDays: 0, entitledDays: 21, usedDays: 7, plannedDays: 0, remainingDays: 14, eligibleFrom: null },
  documents: { turn: 1, signed: 4, first: { id: "doc-order", title: "Məzuniyyət əmri № 47-M" } },
  requests: { pending: 1 },
  file: { percent: 80, missing: 2 },
  month: { workedDays: 15, lateCount: 1 },
  colleagues: 34,
  lead: null,
  news: null,
  certificates: { waiting: 0, ready: 1 },
  requestKinds: [
    { key: "ANNUAL_LEAVE", unit: "DAYS", names: { az: "İllik məzuniyyət", ru: "Ежегодный отпуск", en: "Annual leave" } },
    { key: "SICK_LEAVE", unit: "DAYS", names: { az: "Xəstəlik", ru: "Больничный", en: "Sick leave" } },
    { key: "HOURLY_ABSENCE", unit: "HOURS", names: { az: "Saatlıq icazə", ru: "Отпросился на часы", en: "Time off by hours" } },
    { key: "TIME_CORRECTION", unit: "HOURS", names: null },
  ],
}
const toSign: KabinetDocument[] = [
  { id: "doc-order", title: "Məzuniyyət əmri № 47-M", source: "leave_order", templateKey: null, orderNumber: null, leaveOrderNumber: "47-M", sentAt: "2026-12-20T09:00:00Z", status: "waiting", state: "turn", signedAt: null, expiresAt: "2026-12-27T09:00:00Z" },
  { id: "doc-contract", title: "Əmək müqaviləsinə əlavə", source: "file", templateKey: null, orderNumber: null, leaveOrderNumber: null, sentAt: "2026-12-21T09:00:00Z", status: "waiting", state: "after_company", signedAt: null, expiresAt: null },
]

// December 2026, as the timesheet counts it: weekends, working days up to today, one late, one day of leave, today going on.
const WORKED = { key: "WORKED", code: "İ", color: "#12A594", group: "WORK", names: { az: "İş günü", ru: "Рабочий день", en: "Working day" } }
const days: KabinetMonthDay[] = Array.from({ length: 31 }, (_, index) => {
  const date = `2026-12-${String(index + 1).padStart(2, "0")}`, weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  const base = { date, calendarName: null, isWorkingDay: weekday !== 0 && weekday !== 6, startedAt: null, completedAt: null, workedSeconds: null, expectedSeconds: 28_800, lateSeconds: 0, earlyLeaveSeconds: 0, corrected: false }
  if (!base.isWorkingDay) return { ...base, kind: "WEEKEND" as const, dayKind: { key: "WEEKEND", code: "İG", color: "#94A3B8", group: "CALENDAR", names: { az: "İstirahət günü", ru: "Выходной", en: "Day off" } }, expectedSeconds: 0 }
  if (date === "2026-12-10") return { ...base, kind: "APPROVED_REQUEST" as const, dayKind: { key: "ANNUAL_LEAVE", code: "M", color: "#F26B1D", group: "PAID_LEAVE", names: { az: "Əmək məzuniyyəti", ru: "Ежегодный отпуск", en: "Annual leave" } } }
  if (date > "2026-12-22") return { ...base, kind: "UPCOMING" as const, dayKind: null }
  const late = date === "2026-12-15" ? 720 : 0
  if (date === "2026-12-22") return { ...base, kind: "OPEN" as const, dayKind: WORKED, startedAt: "2026-12-22T05:02:00.000Z", workedSeconds: 9000 }
  return { ...base, kind: "WORKED" as const, dayKind: WORKED, startedAt: `${date}T05:0${late ? 9 : 0}:00.000Z`, completedAt: `${date}T14:05:00.000Z`, workedSeconds: 29_100, lateSeconds: late }
})
const month: KabinetMonth = { month: "2026-12", months: ["2026-12", "2026-11", "2026-10"], today: "2026-12-22", timezone: "Asia/Baku", closed: false, days,
  totals: { workedDays: 15, workedSeconds: 15 * 29_100, lateCount: 1, lateSeconds: 720, earlyLeaveCount: 0, absentCount: 0, leaveDays: 1, sickDays: 0, isComplete: true } }
const colleagues: KabinetColleague[] = [
  { id: "c-aynur", name: "Aynur Məmmədova", position: "Marketinq mütəxəssisi", department: "Marketinq", team: null, workPhone: null, onLeaveUntil: null, me: true },
  { id: "c-kamran", name: "Kamran Hüseynov", position: "Marketinq rəhbəri", department: "Marketinq", team: null, workPhone: "+994 12 555 10 10, daxili 105", onLeaveUntil: "2026-12-26", me: false },
  { id: "c-gunel", name: "Günel Rzayeva", position: "Mühasib", department: "Maliyyə", team: null, workPhone: "+994 12 555 20 20", onLeaveUntil: null, me: false },
]
const teamLeave: KabinetTeamLeave = { today: "2026-12-22", to: "2027-03-24", unit: { kind: "department", name: "Marketinq" },
  spans: [{ id: "leave-1", agentId: "c-kamran", name: "Kamran Hüseynov", position: "Marketinq rəhbəri", from: "2026-12-22", to: "2026-12-26", days: 5, me: false }] }
const approvalsList: KabinetApproval[] = [
  { id: "11111111-1111-4111-8111-111111111111", version: "2026-12-21T10:00:00.000Z", employeeName: "Rauf Əliyev", teamName: null, kind: "SICK_LEAVE", unit: "DAYS",
    names: { az: "Xəstəlik", ru: "Больничный", en: "Sick leave" }, startDate: "2026-12-23", endDate: "2026-12-24", startTime: null, endTime: null, reason: "Həkim tövsiyəsi",
    submittedAt: "2026-12-21T10:00:00.000Z", passesToHr: false, attachments: 1 },
]
const teamToday: KabinetTeamToday = { today: "2026-12-22", timezone: "Asia/Baku", expected: 2, arrived: 1, late: 1, absent: 0, away: 1, notYet: 1, people: [
  { id: "t-rauf", name: "Rauf Əliyev", position: "Satış meneceri", department: "Marketinq", team: null, status: "working", since: "2026-12-22T05:14:00.000Z", late: true, lateSeconds: 840, away: null },
  { id: "t-leyla", name: "Leyla Həsənova", position: null, department: "Marketinq", team: null, status: "notYet", since: null, late: false, lateSeconds: 0, away: null },
  { id: "t-orxan", name: "Orxan Qasımov", position: null, department: "Marketinq", team: null, status: "away", since: null, late: false, lateSeconds: 0, away: { az: "Ezamiyyət", ru: "Командировка", en: "Business trip" } },
] }

// «Elanlar və ad günləri» (step 6): one pinned announcement for the company, one for the department; two birthdays.
const holiday = { id: "ann-1", title: "Yeni il tətili: 31 dekabr – 4 yanvar", body: "Ofis bağlıdır.\nNövbətçi: 1-ci mərtəbə.", pinned: true, department: null, showUntil: null,
  publishedAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z", author: "Elçin Quliyev", notified: true }
const plan = { id: "ann-2", title: "Marketinq planı", body: "", pinned: false, department: { id: "dep-mkt", name: "Marketinq" }, showUntil: "2027-01-10",
  publishedAt: "2026-12-21T09:00:00.000Z", updatedAt: "2026-12-21T09:00:00.000Z", author: "Elçin Quliyev", notified: false }
const birthdays = [
  { agentId: "c-kamran", name: "Kamran Hüseynov", position: "Marketinq rəhbəri", department: "Marketinq", date: "2026-12-22", inDays: 0, me: false },
  { agentId: "c-gunel", name: "Günel Rzayeva", position: "Mühasib", department: "Maliyyə", date: "2026-12-29", inDays: 7, me: false },
]
let newsAll = { today: "2026-12-22", announcements: [holiday, plan], total: 2, birthdaysShown: true, birthdays, myBirthday: { known: true, hidden: false } }

let root: Root, container: HTMLDivElement
let calls: Array<{ method: string; url: string; body: unknown }>
let signedIn: boolean, wrongPassword: boolean
let opened: { location: { href: string }; opener: unknown; close: () => void } | null

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET"
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (url.startsWith("/api/v1/public/tenant-branding")) return new Response(JSON.stringify({ data: { name: "Nümunə MMC", slug: "numune", suspended: false } }))
  if (url === `${API}/session` && method === "GET") return signedIn ? answer(null) : answer(null, 401, { code: "KABINET_SIGNED_OUT" })
  if (url === `${API}/session` && method === "POST") {
    if (wrongPassword) return answer(null, 401, { code: "KABINET_WRONG_PASSWORD" })
    signedIn = true
    return new Response(JSON.stringify({ success: true }), { status: 200 })
  }
  if (url === `${API}/session` && method === "DELETE") { signedIn = false; return answer(null) }
  if (!signedIn) return answer(null, 401, { code: "KABINET_SIGNED_OUT" })
  if (url === `${API}/panel`) return answer(panel)
  if (url === `${API}/documents`) return answer({ toSign, documents: [] })
  if (url === `${API}/documents/doc-order/sign` && method === "POST") return answer({ url: "https://app.example.test/sign/fresh-token" })
  if (url === `${API}/requests` && method === "GET") return answer({ items: [], nextCursor: null, quota: null })
  if (url === `${API}/requests` && method === "POST") {
    return AttendanceRequestInputSchema.safeParse(body).success ? answer({ request: { id: "req-1", status: "PENDING" }, idempotent: false }, 201) : answer(null, 400, { code: "MTM_ATTENDANCE_REQUEST_INVALID" })
  }
  if (url.startsWith(`${API}/leave`)) return answer({ today: "2026-12-22", balance: panel.leave, preview: { days: 5, holidays: [], before: 14, after: 9 } })
  if (url.startsWith(`${API}/month`)) return answer({ ...month, month: new URL(url, "http://x").searchParams.get("month") ?? month.month })
  if (url === `${API}/colleagues`) return answer({ today: "2026-12-22", people: colleagues, capped: false })
  if (url === `${API}/team-leave`) return answer(teamLeave)
  if (url === `${API}/team/today`) return answer(teamToday)
  if (url === `${API}/team/approvals`) return answer({ items: approvalsList, more: false })
  if (url.startsWith(`${API}/team/approvals/`) && method === "POST") {
    if (body?.decision === "REJECTED" && !(typeof body.note === "string" && body.note.length >= 3)) return answer(null, 400, { code: "MTM_ATTENDANCE_DECISION_INVALID" })
    return answer({ status: body?.decision, passedToHr: false })
  }
  if (url === `${API}/announcements`) return answer(newsAll)
  if (url === `${API}/certificates` && method === "GET") return answer({ certificates })
  if (url === `${API}/certificates` && method === "POST") { certificates = [{ id: "c-new", state: "asked", number: null, issuedOn: null, delivery: null, declineReason: null, askedAt: "2026-12-22T08:00:00Z", ...body }, ...certificates]; return answer(certificates[0], 201) }
  if (url === `${API}/certificates/c-new` && method === "DELETE") { certificates = certificates.map((one) => (one.id === "c-new" ? { ...one, state: "withdrawn" } : one)); return answer({ id: "c-new" }) }
  if (url === `${API}/birthday` && method === "POST") {
    newsAll = { ...newsAll, myBirthday: { known: true, hidden: Boolean(body?.hidden) } }
    return answer({ hidden: Boolean(body?.hidden) })
  }
  throw new Error(`unexpected ${method} ${url}`)
}

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
async function render(company: string | null) {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: createElement(KabinetApp, { company }) })))
  await settle()
}
const byTest = <E extends HTMLElement = HTMLElement>(id: string) => container.querySelector<E>(`[data-testid="${id}"]`)
async function click(element: HTMLElement | null) { expect(element).toBeTruthy(); await act(async () => { element!.click() }); await settle() }
async function type(input: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
  expect(input).toBeTruthy()
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")!.set!
  await act(async () => { setter.call(input!, value); input!.dispatchEvent(new Event("input", { bubbles: true })) }); await settle()
}
async function submit(form: HTMLFormElement | null) { expect(form).toBeTruthy(); await act(async () => { form!.requestSubmit() }); await settle() }

beforeEach(() => {
  calls = []; signedIn = false; wrongPassword = false; opened = null
  newsAll = { today: "2026-12-22", announcements: [holiday, plan], total: 2, birthdaysShown: true, birthdays, myBirthday: { known: true, hidden: false } }
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
  vi.spyOn(window, "open").mockImplementation(() => {
    opened = { location: { href: "about:blank" }, opener: window, close: vi.fn() }
    return opened as unknown as Window
  })
  window.localStorage.clear()
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("«Kabinetim» signed out", () => {
  it("names the company of the link, says a wrong password in words and opens the panel after the right one", async () => {
    await render("numune")
    expect(byTest("kabinet-sign-in")).toBeTruthy()
    expect(byTest("kabinet-company-name")?.textContent).toBe("Nümunə MMC")
    await type(byTest<HTMLInputElement>("kabinet-phone"), "501234567")
    await type(byTest<HTMLInputElement>("kabinet-password"), "Fictional-Pass-2026!")
    wrongPassword = true
    await submit(byTest("kabinet-sign-in-submit")!.closest("form"))
    expect(byTest("kabinet-sign-in-problem")?.textContent).toBe("Nömrə və ya parol səhvdir.")
    expect(container.textContent).not.toContain("KABINET_")
    expect(calls.find(call => call.method === "POST")?.body).toEqual({ company: "numune", phone: "+994501234567", password: "Fictional-Pass-2026!" })

    wrongPassword = false
    await type(byTest<HTMLInputElement>("kabinet-password"), "Fictional-Pass-2026!")
    await submit(byTest("kabinet-sign-in-submit")!.closest("form"))
    expect(byTest("kabinet-panel")).toBeTruthy()
    expect(container.textContent).toContain("Xoş gəldiniz, Aynur")
    // The company is remembered for the next time on this computer; the number is not.
    expect(window.localStorage.getItem("ld-kabinet-company")).toBe("numune")
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("501234567")
  })

  it("asks for the company only when nothing names it", async () => {
    await render(null)
    expect(byTest("kabinet-company")).toBeTruthy()
    expect(byTest("kabinet-phone")).toBeNull()
  })
})

describe("«Kabinetim» signed in", () => {
  beforeEach(() => { signedIn = true })

  it("is the wall: «Bu gün», two blocks of tiles with live figures, and the account strip", async () => {
    await render("numune")
    const today = byTest("kabinet-today")!
    expect(today.textContent).toContain("İşdəsiniz · 09:02-dən")
    expect(today.textContent).toContain("1 sənəd imzanızı gözləyir")
    expect(today.textContent).toContain("Məzuniyyət qalığı: 14 gün")
    expect(byTest("kabinet-today-sign")?.dataset.hot).toBe("true")
    expect(byTest("kabinet-block-work")?.textContent).toContain("İş vaxtım")
    expect(byTest("kabinet-tile-sign")?.textContent).toContain("gözləyir")
    expect(byTest("kabinet-tile-me")?.textContent).toContain("2 sahə boş")
    expect(byTest("kabinet-tile-ask")?.textContent).toContain("1 baxılır")
    expect(byTest("kabinet-account")?.textContent).toContain("Parolu dəyiş")
  })

  it("opens a section under the pair of blocks, and «İmzala» opens the signing page in the window the press opened", async () => {
    await render("numune")
    await click(byTest("kabinet-tile-sign"))
    expect(byTest("kabinet-tile-sign")?.getAttribute("aria-expanded")).toBe("true")
    const section = byTest("kabinet-section-sign")!
    expect(section.parentElement?.className).toContain("mw-grid")
    expect(section.textContent).toContain("Əvvəlcə şirkətdən imzalayacaqlar")
    await click(byTest("kabinet-sign-doc-order"))
    expect(window.open).toHaveBeenCalledWith("about:blank", "_blank")
    expect(opened?.location.href).toBe("https://app.example.test/sign/fresh-token")
    expect(opened?.opener).toBeNull()
    // The same tile again folds it.
    await click(byTest("kabinet-tile-sign"))
    expect(byTest("kabinet-section-sign")).toBeNull()
  })

  it("finds a section typed without Azerbaijani letters", async () => {
    await render("numune")
    await type(byTest<HTMLInputElement>("kabinet-search"), "mezuniyyet")
    expect(byTest("kabinet-results")?.textContent).toContain("Məzuniyyət")
    expect(byTest("kabinet-today")).toBeNull()
  })

  it("sends a request as Time's own store reads it", async () => {
    await render("numune")
    await click(byTest("kabinet-tile-ask"))
    const kinds = [...byTest<HTMLSelectElement>("kabinet-ask-kind")!.options].map(option => option.textContent)
    expect(kinds).toEqual(["Xəstəlik", "Saatlıq icazə", "Vaxtın düzəlişi"])
    await type(byTest<HTMLTextAreaElement>("kabinet-ask-reason"), "Həkim tövsiyəsi")
    await submit(byTest("kabinet-ask-form") as HTMLFormElement)
    const sent = calls.find(call => call.method === "POST" && call.url === `${API}/requests`)
    expect(AttendanceRequestInputSchema.safeParse(sent?.body).success).toBe(true)
    expect(sent?.body).toMatchObject({ kind: "SICK_LEAVE", unit: "DAYS", reason: "Həkim tövsiyəsi", attachmentIds: [] })
    expect(byTest("kabinet-section-ask")?.textContent).toContain("Müraciət göndərildi")
  })

  it("goes back to the sign-in when the session is gone", async () => {
    await render("numune")
    await click(byTest("kabinet-sign-out"))
    expect(byTest("kabinet-sign-in")).toBeTruthy()
    expect(calls.some(call => call.method === "DELETE" && call.url === `${API}/session`)).toBe(true)
  })
})

describe("«Kabinetim» step 3b", () => {
  beforeEach(() => { signedIn = true; panel.lead = null })

  it("draws «Tabelim» and «Əməkdaşlar» with their figures, and «Rəhbərlər üçün» only for a manager", async () => {
    await render("numune")
    expect(byTest("kabinet-tile-tabel")?.textContent).toContain("15 gün")
    expect(byTest("kabinet-tile-colleagues")?.textContent).toContain("34 nəfər")
    expect(byTest("kabinet-block-lead")).toBeNull()
    await act(async () => root.unmount()); root = createRoot(container)
    panel.lead = { pending: 3, arrived: 7, expected: 8 }
    await render("numune")
    const lead = byTest("kabinet-block-lead")!
    expect(lead.textContent).toContain("Rəhbərlər üçün")
    expect(byTest("kabinet-tile-approvals")?.textContent).toContain("3")
    expect(byTest("kabinet-tile-team")?.textContent).toContain("7 / 8")
    // A manager the CRM lets read but not decide gets the team tile alone.
    await act(async () => root.unmount()); root = createRoot(container)
    panel.lead = { pending: null, arrived: 7, expected: 8 }
    await render("numune")
    expect(byTest("kabinet-tile-approvals")).toBeNull()
    expect(byTest("kabinet-tile-team")).toBeTruthy()
  })

  it("«Tabelim» is the month as a calendar; a day pressed tells its hours, and the month can be changed", async () => {
    await render("numune")
    await click(byTest("kabinet-tile-tabel"))
    const tabel = byTest("kabinet-tabel")!
    expect(byTest("kabinet-tabel-totals")?.textContent).toContain("15 gün · 121:15")
    expect(byTest("kabinet-tabel-totals")?.textContent).toContain("1 dəfə · 12 dəq")
    expect(tabel.querySelectorAll(".kb-day")).toHaveLength(31)
    // December 2026 starts on a Tuesday: one empty cell under Monday.
    expect(tabel.querySelector(".kb-cal")!.children[7]!.getAttribute("aria-hidden")).toBe("true")
    // Today is shown first.
    expect(byTest("kabinet-day-detail")?.textContent).toContain("22 dekabr 2026")
    expect(byTest("kabinet-day-2026-12-10")?.textContent).toContain("M")
    await click(byTest("kabinet-day-2026-12-15"))
    const detail = byTest("kabinet-day-detail")!
    expect(detail.textContent).toContain("12 dəqiqə gecikmə")
    expect(detail.textContent).toContain("09:09")
    expect(detail.textContent).toContain("8:05")
    const pick = byTest<HTMLSelectElement>("kabinet-tabel-month")!
    await act(async () => { pick.value = "2026-11"; pick.dispatchEvent(new Event("change", { bubbles: true })) }); await settle()
    expect(calls.some(call => call.url === `${API}/month?month=2026-11`)).toBe(true)
    // «Səhvdir?» goes to a correction request.
    await click(container.querySelector<HTMLElement>(".kb-day[data-kind='WORKED']"))
    await click([...byTest("kabinet-day-detail")!.querySelectorAll<HTMLElement>("button")].find(button => button.textContent?.includes("Düzəliş istə")) ?? null)
    expect(byTest<HTMLSelectElement>("kabinet-ask-kind")?.value).toBe("TIME_CORRECTION")
  })

  it("«Əməkdaşlar» finds a colleague typed without Azerbaijani letters and calls the work phone", async () => {
    await render("numune")
    await click(byTest("kabinet-tile-colleagues"))
    const people = byTest("kabinet-colleagues")!
    expect(people.textContent).toContain("Maliyyə")
    expect(people.textContent).toContain("Məzuniyyətdə · 26 dekabr-dək")
    expect(people.textContent).toContain("iş telefonu yazılmayıb")
    await type(byTest<HTMLInputElement>("kabinet-colleagues-search"), "huseynov")
    expect(people.textContent).toContain("Kamran Hüseynov")
    expect(people.textContent).not.toContain("Günel")
    // The line is dialled, not the extension glued on.
    expect(people.querySelector<HTMLAnchorElement>("a.kb-phone")?.getAttribute("href")).toBe("tel:+994125551010")
  })

  it("«Komandanın təqvimi» sits under «Məzuniyyət» and says who is away now", async () => {
    await render("numune")
    await click(byTest("kabinet-tile-leave"))
    const calendar = byTest("kabinet-team-leave")!
    expect(calendar.textContent).toContain("Komandanın təqvimi")
    expect(calendar.textContent).toContain("«Marketinq»")
    expect(calendar.textContent).toContain("Kamran Hüseynov")
    expect(calendar.textContent).toContain("indi")
    expect(calendar.textContent).toContain("Xəstəlik və digər səbəblər iş yoldaşlarına göstərilmir")
  })

  it("«Təsdiq gözləyənlər»: refusing asks why, approving sends the request as it was read", async () => {
    panel.lead = { pending: 1, arrived: 1, expected: 2 }
    await render("numune")
    await click(byTest("kabinet-tile-approvals"))
    const id = approvalsList[0]!.id
    const row = byTest(`kabinet-approval-${id}`)!
    expect(row.textContent).toContain("Rauf Əliyev")
    expect(row.textContent).toContain("Xəstəlik")
    expect(row.textContent).toContain("1 fayl əlavə olunub")
    await click(byTest(`kabinet-reject-${id}`))
    expect(byTest<HTMLButtonElement>(`kabinet-reject-send-${id}`)?.disabled).toBe(true)
    await type(byTest<HTMLInputElement>(`kabinet-reject-note-${id}`), "Sənəd yoxdur")
    await click(byTest(`kabinet-reject-send-${id}`))
    expect(calls.find(call => call.method === "POST" && call.url === `${API}/team/approvals/${id}`)?.body).toEqual({ decision: "REJECTED", version: "2026-12-21T10:00:00.000Z", note: "Sənəd yoxdur" })
    expect(byTest("kabinet-approvals")?.textContent).toContain("Rauf Əliyev — rədd edildi")
    // The panel's figures are read again after a decision.
    expect(calls.filter(call => call.url === `${API}/panel`).length).toBeGreaterThan(1)
  })

  it("«Komandam bu gün» lists the people with their state and filters the late ones", async () => {
    panel.lead = { pending: 0, arrived: 1, expected: 2 }
    await render("numune")
    await click(byTest("kabinet-tile-team"))
    const team = byTest("kabinet-team-today")!
    expect(team.textContent).toContain("Gəlib: 1 / 2")
    expect(team.textContent).toContain("İşdədir · 09:14-dən")
    expect(team.textContent).toContain("14 dəqiqə gecikib")
    expect(team.textContent).toContain("Ezamiyyət")
    await click([...team.querySelectorAll<HTMLElement>(".kb-chip")].find(chip => chip.textContent?.startsWith("Gecikib")) ?? null)
    expect(team.textContent).toContain("Rauf Əliyev")
    expect(team.textContent).not.toContain("Leyla Həsənova")
  })
})

describe("«Kabinetim» step 6 — «Elanlar və ad günləri»", () => {
  beforeEach(() => { signedIn = true; panel.lead = null; panel.news = { announcements: [holiday], total: 2, birthdaysShown: true, birthdays } })
  afterEach(() => { panel.news = null })

  it("«Arayışlar»: asks for one, takes the ready one, and says where a paper one waits", async () => {
    certificates = [{ id: "c-file", kind: "work", state: "ready", addressee: "Səfirlik", note: null, askedAt: "2026-12-10T08:00:00Z", number: "3-A", issuedOn: "2026-12-11", delivery: "file", declineReason: null },
      { id: "c-paper", kind: "work", state: "ready", addressee: null, note: null, askedAt: "2026-11-10T08:00:00Z", number: "1-A", issuedOn: "2026-11-11", delivery: "paper", declineReason: null }]
    await render("numune")
    await click(byTest("kabinet-tile-certificates"))
    const section = byTest("kabinet-certificates")!
    expect([...section.querySelectorAll('[data-testid="kabinet-certificate-file"]')].map((one) => one.getAttribute("href"))).toEqual([`${API}/certificates/c-file/file`])
    expect(section.textContent).toContain("kadrlar şöbəsindən götürün")
    await type(byTest<HTMLInputElement>("kabinet-certificate-where"), "Bank"); await submit(byTest<HTMLFormElement>("kabinet-certificate-form"))
    expect(calls.find((call) => call.method === "POST" && call.url === `${API}/certificates`)?.body).toEqual({ kind: "work", addressee: "Bank", note: "" })
    expect(byTest("kabinet-certificate-form")!.textContent).toContain(az.kabinet.certificates.sent)
    await click([...byTest("kabinet-certificates")!.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent === "Geri götür") ?? null)
    expect(calls.some((call) => call.method === "DELETE" && call.url === `${API}/certificates/c-new`)).toBe(true)
    expect(container.textContent).not.toMatch(/kabinet\.[a-z]+\.[a-z]/)
  })

  it("draws the announcements and today's birthday on the panel, and opens every announcement with its text", async () => {
    await render("numune")
    const block = byTest("kabinet-news")!
    expect(block.textContent).toContain("Elanlar və ad günləri")
    expect(block.textContent).toContain("Yeni il tətili: 31 dekabr – 4 yanvar")
    expect(block.textContent).toContain("Sabitlənib · Elçin Quliyev")
    expect(byTest("kabinet-birthdays")?.textContent).toContain("Kamran HüseynovBu gün ad günüdür")
    expect(byTest("kabinet-birthdays")?.textContent).toContain("Ad günü · 29 dekabr")
    // The year is never on the screen.
    expect(block.textContent).not.toMatch(/19\d\d|20[0-2]\d/)
    await click(byTest("kabinet-news-all"))
    const section = byTest("kabinet-section-news")!
    expect(section.textContent).toContain("Ofis bağlıdır.")
    expect(section.textContent).toContain("Marketinq planı")
    expect(section.textContent).toContain("Marketinq")
    expect(section.textContent).toContain("10 yanvar tarixinədək")
  })

  it("hides the person's own birthday from colleagues and shows it again", async () => {
    await render("numune")
    await click(byTest("kabinet-news-all"))
    expect(byTest("kabinet-own-birthday")?.textContent).toContain("həmkarlara görünür")
    await click(byTest("kabinet-own-birthday-toggle"))
    expect(calls.find(call => call.url === `${API}/birthday`)?.body).toEqual({ hidden: true })
    expect(byTest("kabinet-own-birthday")?.textContent).toContain("gizlədilib")
  })

  it("draws nothing when the company has nothing to say, and only the announcements when birthdays are off", async () => {
    panel.news = { announcements: [], total: 0, birthdaysShown: true, birthdays: [] }
    await render("numune")
    expect(byTest("kabinet-news")).toBeNull()
    await act(async () => root.unmount()); root = createRoot(container)
    panel.news = { announcements: [holiday], total: 1, birthdaysShown: false, birthdays: [] }
    await render("numune")
    expect(byTest("kabinet-news")?.textContent).toContain("Elanlar")
    expect(byTest("kabinet-news")?.textContent).not.toContain("ad günləri")
    expect(byTest("kabinet-birthdays")).toBeNull()
  })
})

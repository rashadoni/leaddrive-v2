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

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const API = "/api/v1/public/kabinet"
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

// @vitest-environment jsdom
/**
 * Personnel → «Elanlar» on the screen (owner 2026-12-21, step 6 of the mock «Панель, карточка сотрудника, SİMA»): the
 * real page in jsdom, in Azerbaijani, the server behind `fetch`. What the form sends is what the route reads
 * (`announcementInput`); a field the server would refuse is said at the field before anything is sent; the birthday
 * switch is the Personnel setting. People and dates are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MtmAttendanceAnnouncementsPage } from "@/components/mtm/attendance-announcements-page"
import { announcementInput } from "@/lib/mtm/announcements"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const BASE = "/api/v1/mtm/attendance"
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })

const holiday = { id: "ann-1", title: "Yeni il tətili: 31 dekabr – 4 yanvar", body: "Ofis bağlıdır.", pinned: true, department: null, showUntil: null,
  publishedAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z", author: "Elçin Quliyev", notified: true }
const over = { ...holiday, id: "ann-0", title: "Noyabr hesabatı", pinned: false, showUntil: "2026-12-01", notified: false }
let page: Record<string, unknown>
let root: Root, container: HTMLDivElement
let calls: Array<{ method: string; url: string; body: unknown }>

function server(input: RequestInfo | URL, init?: RequestInit): Response {
  const url = String(input), method = init?.method ?? "GET"
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  calls.push({ method, url, body })
  if (url === `${BASE}/announcements` && method === "GET") return answer(page)
  if (url === `${BASE}/announcements` && method === "POST") {
    if (!announcementInput.safeParse(body).success) return answer(null, 400, { code: "MTM_ATTENDANCE_ANNOUNCEMENT_INVALID", field: "title", problem: "INVALID" })
    return answer({ ...holiday, id: "ann-2", title: body.title, pinned: body.pinned, notified: body.notify }, 201)
  }
  if (url === `${BASE}/announcements/ann-1` && method === "PATCH") return answer(null, 409, { code: "MTM_ATTENDANCE_ANNOUNCEMENT_STALE" })
  if (url === `${BASE}/announcements/ann-1` && method === "DELETE") { page = { ...page, announcements: [over] }; return answer({ deleted: true }) }
  if (url === `${BASE}/policy` && method === "PUT") { page = { ...page, birthdaysShown: body.attendanceBirthdaysShown }; return answer({ changed: ["attendanceBirthdaysShown"] }) }
  throw new Error(`unexpected ${method} ${url}`)
}

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
async function render() {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az, children: createElement(MtmAttendanceAnnouncementsPage) })))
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
async function choose(select: HTMLSelectElement | null, value: string) {
  expect(select).toBeTruthy()
  await act(async () => { select!.value = value; select!.dispatchEvent(new Event("change", { bubbles: true })) }); await settle()
}

beforeEach(() => {
  calls = []
  page = { today: "2026-12-21", max: 200, announcements: [holiday, over], departments: [{ id: "dep-sales", name: "Satış" }], birthdaysShown: true,
    birthdays: [{ agentId: "rauf", name: "Rauf Əliyev", position: null, department: "Satış", date: "2026-12-24", inDays: 3, me: false }] }
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server(input, init)))
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("Personnel → «Elanlar»", () => {
  it("lists what is shown now, the pinned one marked, the one past its day greyed out, and the coming birthdays", async () => {
    await render()
    expect(container.textContent).toContain("İndi görünür (1)")
    const rows = container.querySelectorAll('[data-testid="announcement-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain("Yeni il tətili")
    expect(rows[0].textContent).toContain("Bildiriş göndərilib")
    expect(rows[1].textContent).toContain("Müddəti bitib, görünmür")
    expect(byTest("birthdays-list")?.textContent).toContain("Rauf Əliyev")
    expect(byTest("birthdays-list")?.textContent).toContain("24 dekabr")
  })

  it("says an empty title at the field before sending, then publishes for a department with a push", async () => {
    await render()
    await click(byTest("announcement-new"))
    await click(byTest("announcement-save"))
    expect(byTest("field-problem")?.textContent).toBe("Başlıq yazın.")
    expect(calls.filter(call => call.method === "POST")).toHaveLength(0)
    await type(byTest<HTMLInputElement>("announcement-title"), "Satış planı: yanvar")
    expect(byTest("field-problem")).toBeNull()
    await type(byTest<HTMLTextAreaElement>("announcement-body"), "Hədəflər cədvəldə.")
    await choose(byTest<HTMLSelectElement>("announcement-department"), "dep-sales")
    await click(byTest("announcement-save"))
    const sent = calls.find(call => call.method === "POST")!.body
    expect(announcementInput.parse(sent)).toMatchObject({ title: "Satış planı: yanvar", body: "Hədəflər cədvəldə.", departmentId: "dep-sales", pinned: false, notify: true })
    expect(byTest("announcements-notice")?.textContent).toBe("Elan dərc olundu, əməkdaşlara bildiriş getdi.")
  })

  it("a change made elsewhere is said in words, and a delete asks once more", async () => {
    await render()
    await click(container.querySelector<HTMLElement>('[aria-label="Dəyiş"]'))
    expect(byTest("announcement-notify")).toBeNull()
    await click(byTest("announcement-save"))
    expect(byTest("announcements-notice")?.textContent).toContain("başqası dəyişib")
    await click(byTest("announcement-delete"))
    expect(calls.some(call => call.method === "DELETE")).toBe(false)
    await click(byTest("announcement-delete-confirm"))
    expect(calls.some(call => call.method === "DELETE" && call.url.endsWith("/ann-1"))).toBe(true)
    expect(byTest("announcements-notice")?.textContent).toBe("Elan silindi.")
  })

  it("turns birthdays off as the Personnel setting", async () => {
    await render()
    await click(byTest("birthdays-shown"))
    expect(calls.find(call => call.method === "PUT")).toMatchObject({ url: `${BASE}/policy`, body: { attendanceBirthdaysShown: false } })
    expect(byTest<HTMLInputElement>("birthdays-shown")?.checked).toBe(false)
  })
})

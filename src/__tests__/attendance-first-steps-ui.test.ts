// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { name: "Leyla Nümunəvi" } } }) }))
// The map is Leaflet: here it is a button that puts the pin where a person would.
vi.mock("@/components/mtm/location-picker-map", async () => {
  const React = await import("react")
  return { LocationPickerDialog: (props: { search: string; onChange: (lat: number, lng: number) => void; onAddress: (place: { label: string }) => void; onClose: () => void }) =>
    React.createElement("button", { "data-testid": "fake-map", "data-search": props.search, onClick: () => { props.onChange(40.41, 49.87); props.onAddress({ label: "Nizami küç. 10, Bakı" }); props.onClose() } }) }
})
import { MtmAttendanceToday } from "@/components/mtm/attendance-today"
import type { AttendanceSetup } from "@/lib/mtm/attendance-setup"
import { lunchOfDay } from "@/components/mtm/attendance-first-steps"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const messages = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
const STEPS = ["company", "hours", "employees", "marking", "app"] as const
let done: Set<string>, setup: AttendanceSetup, sent: Array<{ url: string; method: string; body: unknown }>, refuse: string | null, register: number
let container: HTMLDivElement, root: Root

const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : data), { status })
const RULE = { id: "base", effectiveFrom: "0001-01-01", timezone: "Asia/Baku", startTime: "09:00", endTime: "18:00", lunchMinutes: 60, lateGraceMinutes: 10, weekendDays: [0, 6], createdAt: null, createdBy: null }
async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input), method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
  if (method !== "GET") sent.push({ url, method, body })
  if (refuse && url.includes(refuse) && method !== "GET") return json({ error: "no", code: "NO" }, 500)
  if (url.endsWith("/setup") && method === "GET") return json({ ...setup, steps: setup.steps.map(step => ({ ...step, done: done.has(step.key) })) })
  if (url.endsWith("/setup")) { done.add(body.shared ? "app" : "marking"); return json(null) }
  if (url.endsWith("/setup-helper/taxpayer")) return register === 200 ? json({ voen: "1234567891", name: "Nümunə Ticarət MMC", address: "Bakı, Nizami 10", director: "Leyla Nümunəvi" }) : json({ code: "REGISTRY_UNAVAILABLE" }, register)
  if (url.endsWith("/settings/invoice")) { if (method === "PUT") done.add("company"); return json(method === "PUT" ? body : {}) }
  if (url.endsWith("/rules")) { if (method === "POST") { done.add("hours"); return json({}, 201) } return json({ current: RULE, versions: [], today: "2026-12-27", minEffectiveFrom: "2026-12-28", canManageRules: true }) }
  if (url.endsWith("/calendar/official")) return json({ added: 3 })
  if (url.endsWith("/employees/new")) { done.add("employees"); setup = { ...setup, employees: 1, people: [{ name: body.name, inApp: false }] }; return json({ name: body.name }, 201) }
  if (url.endsWith("/branches")) return json({ idempotent: false, branch: { revisionId: "r" } })
  if (url.endsWith("/policy")) return json({ changed: [] })
  if (url.includes("/report?")) return json({ rows: [] })
  if (url.includes("/requests") || url.includes("/review") || url.includes("/explanations")) return json({ items: [] })
  throw new Error(`unexpected ${method} ${url}`)
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
async function open(locale = "az") {
  root = createRoot(container)
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale, timeZone: "Asia/Baku", messages: messages(locale), onError: (error: Error) => { throw error }, children: createElement(MtmAttendanceToday) })))
  await settle()
}
const one = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
async function press(id: string) { const element = one(id); expect(element, id).not.toBeNull(); await act(async () => element!.click()); await settle() }
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
const now = () => container.querySelector('[aria-current="step"]')?.getAttribute("data-testid")
const live = () => one("first-step-live")!.textContent ?? ""
const posts = (part: string) => sent.filter(item => item.url.includes(part))

beforeEach(() => {
  done = new Set(); sent = []; refuse = null; register = 200
  setup = { phase: "first", steps: STEPS.map(key => ({ key, done: false })), later: [], marking: null, hasBranch: false, companySlug: "numune", employees: 0, inApp: 0, people: [], firstMark: null }
  sessionStorage.clear(); container = document.createElement("div"); document.body.append(container)
  vi.stubGlobal("fetch", vi.fn(answer))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("Personnel → «Bu gün» of a new company (owner, 2026-12-27)", () => {
  it("walks the five questions, saving each through the setting it belongs to", async () => {
    await open()
    const t = messages("az").attendanceFirst
    expect(container.querySelector("h1")!.textContent).toContain("Xoş gəlmisiniz, Leyla!")
    expect(one("attendance-today")).toBeNull()

    await type("first-voen", "1234567891"); await press("first-company-find")
    expect(one("first-company-card")!.textContent).toContain("Nümunə Ticarət MMC")
    expect(live()).toContain(t.company.full)
    await press("first-step-next")
    expect(posts("/settings/invoice")).toMatchObject([{ method: "PUT", body: { companyVoen: "1234567891", companyName: "Nümunə Ticarət MMC", companyAddress: "Bakı, Nizami 10", signerName: "Leyla Nümunəvi" } }])

    // 09:14 is late with ten minutes forgiven and in time with fifteen.
    expect(now()).toBe("first-step-hours")
    expect(live()).toContain(t.hours.lateWord)
    await press("first-grace-15"); expect(live()).not.toContain(t.hours.lateWord)
    await press("first-days-6"); await press("first-start-less"); await press("first-step-next")
    expect(posts("/rules")[0].body).toEqual({ effectiveFrom: "2026-12-28", startTime: "08:30", endTime: "18:00", lateGraceMinutes: 15, weekendDays: [0], lunchMinutes: 60, lunchStart: "13:00" })
    // In December: what is left of this year and the whole of the next.
    expect(posts("/calendar/official").map(item => item.body)).toEqual([{ year: 2026 }, { year: 2027 }])

    expect(now()).toBe("first-step-employees")
    expect((one("first-step-next") as HTMLButtonElement).disabled).toBe(true)
    await type("first-person", "Aysel Nümunəvi"); await press("first-person-add")
    expect(one("first-phone-problem")).not.toBeNull(); expect(posts("/employees/new")).toEqual([])
    await type("first-phone", "+994501112233"); await press("first-person-add")
    expect(posts("/employees/new")[0].body).toMatchObject({ name: "Aysel Nümunəvi" })
    expect(live()).toContain("Aysel Nümunəvi")
    await press("first-step-next")

    expect(now()).toBe("first-step-marking")
    await press("first-marking-qr"); await press("first-step-next")
    expect(container.textContent).toContain(t.marking.needPlace); expect(posts("/branches")).toEqual([])
    await press("first-office-pick"); expect(one("fake-map")!.dataset.search).toBe("/api/v1/mtm/attendance/geocode"); await press("fake-map")
    expect(one("first-office")!.textContent).toContain("Nizami küç. 10, Bakı")
    // The rule is refused after the office was written: the next press does not write a second office.
    refuse = "/policy"; await press("first-step-next"); expect(now()).toBe("first-step-marking")
    refuse = null; await press("first-step-next")
    expect(posts("/branches")).toHaveLength(1)
    expect(posts("/branches")[0].body).toMatchObject({ address: "Nizami küç. 10, Bakı", latitude: 40.41, longitude: 49.87, active: true })
    expect(posts("/policy").at(-1)!.body).toEqual({ attendanceBranchQrEnabled: true })

    expect(now()).toBe("first-step-app")
    expect((one("first-step-next") as HTMLButtonElement).disabled).toBe(true)
    const link = one("first-app-whatsapp") as HTMLAnchorElement
    expect(decodeURIComponent(link.href)).toContain("https://app.leaddrivecrm.org/time")
    // The app asks for the company before the number: a text without its short name leaves the person at the first screen.
    for (const text of [decodeURIComponent(link.href), one("first-app-message")!.textContent!]) expect(text).toContain("şirkət yerinə bunu yazın: numune")
    link.addEventListener("click", event => event.preventDefault()); await press("first-app-whatsapp")
    setup = { ...setup, phase: "ready", later: ["screen", "leave"] }
    await press("first-step-next")
    expect(posts("/attendance/setup").map(item => item.body)).toEqual([{ marking: "qr" }, { shared: true }])
    // The day itself, with what can wait under it.
    expect(one("attendance-today")).not.toBeNull()
    expect(one("attendance-works")!.textContent).toContain(t.ready)
    expect(one("attendance-later-screen")!.querySelector("a")!.getAttribute("href")).toBe("/mtm/attendance/settings?tab=qr")
  })

  it("keeps what was typed for another day and goes on from the first question left", async () => {
    done = new Set(["company", "hours"])
    await open("ru")
    expect(one("attendance-first-steps")).toBeNull()
    expect(one("attendance-nobody-yet")).not.toBeNull(); expect(one("attendance-today-arrived")).toBeNull()
    await press("attendance-first-continue-go")
    expect(now()).toBe("first-step-employees")
    // The same tab reloaded stays in the questions; put off to the end, it returns to the day.
    await act(async () => root.unmount()); await open("ru")
    expect(one("attendance-first-steps")).not.toBeNull()
    for (let left = 3; left > 0; left -= 1) await press("first-step-skip")
    expect(one("attendance-first-continue")).not.toBeNull(); expect(sent).toEqual([])
  })

  it("lets the company be typed by hand when the register does not answer", async () => {
    register = 502
    await open("en")
    await type("first-voen", "1234567891"); await press("first-company-find")
    expect(one("first-voen-problem")).not.toBeNull()
    await press("first-step-next"); expect(one("first-name-problem")).not.toBeNull(); expect(posts("/settings/invoice")).toEqual([])
    await type("first-companyName", "Sample LLC"); await press("first-step-next")
    expect(posts("/settings/invoice")[0].body).toEqual({ companyVoen: "1234567891", companyName: "Sample LLC" })
  })

  it("does not write the hours twice when only the holidays were refused", async () => {
    done = new Set(["company"]); sessionStorage.setItem("ld-attendance-first-steps", "1")
    await open(); refuse = "/calendar/official"; await press("first-step-next")
    expect(now()).toBe("first-step-hours"); expect(container.textContent).toContain(messages("az").attendanceFirst.hours.holidaysFailed)
    await press("first-step-next")
    expect(posts("/rules")).toHaveLength(1); expect(now()).toBe("first-step-employees")
  })

  it("shows a running company its day, and asks nothing of whoever does not run the section", async () => {
    setup = { ...setup, phase: "running", steps: setup.steps.map(step => ({ ...step, done: true })), employees: 4, later: [] }; done = new Set(STEPS)
    await open()
    expect(one("attendance-today-arrived")).not.toBeNull()
    for (const id of ["attendance-first-steps", "attendance-first-continue", "attendance-works", "attendance-later"]) expect(one(id), id).toBeNull()
  })

  it("gives lunch only to a day that has room for it", () => {
    expect(lunchOfDay(540, 1080)).toEqual({ from: 780, minutes: 60 })
    expect(lunchOfDay(840, 1380)).toBeNull()
  })
})

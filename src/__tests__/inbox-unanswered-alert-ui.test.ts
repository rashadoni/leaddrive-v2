// @vitest-environment jsdom

/**
 * The settings screen of «Клиент без ответа N минут» (components/inbox/unanswered-alert) and its way in
 * from «Gələnlər analitikası», on real React in jsdom with the real Azerbaijani and Russian texts. Only
 * `fetch` is stood in — by a server that keeps the setting with the library's own validation, so a body
 * the real route would refuse is refused here too.
 *
 * What a person reads, what each press changes, what «Yadda saxla» sends — and that the live example
 * beside the form announces the same customers the form describes, in the words the bell will use.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import { mergeUnansweredAlertInput, readUnansweredAlertSettings, type UnansweredAlertSettings } from "@/lib/inbox/unanswered-alert"

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))

import { UnansweredAlertSettingsScreen } from "@/components/inbox/unanswered-alert/alert-settings"
import { UnansweredAlertCallout } from "@/components/inbox/unanswered-alert/alert-callout"

const PEOPLE = [
  { id: "u-admin", name: "Rəşad Məmmədov", role: "admin", telegram: true },
  { id: "u-head", name: "Nigar Əliyeva", role: "manager", telegram: true },
  { id: "u-dir", name: "Elçin Quliyev", role: "manager", telegram: false },
  { id: "u-aynur", name: "Aynur Həsənova", role: "sales", telegram: false },
]

let container: HTMLDivElement
let root: Root
let stored: UnansweredAlertSettings
let people: typeof PEOPLE
let hoursConfigured: boolean
let access: "admin" | "manager"
let calls: Array<{ method: string; url: string; body: unknown }>

const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  stored = readUnansweredAlertSettings(null)
  people = [...PEOPLE]
  hoursConfigured = true
  access = "admin"
  calls = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    if (url.startsWith("/api/v1/inbox/analytics/frt")) {
      // The later the threshold, the fewer replies come after it.
      const sla = Number(new URL(url, "http://localhost").searchParams.get("sla"))
      return json(200, { success: true, data: { medianMinutes: 14, sla: { threshold: sla, slaMetPct: 52 + sla, answered: 40 } } })
    }
    if (url === "/api/v1/settings/inbox-unanswered-alert") {
      if (access !== "admin") return json(403, { error: "Forbidden" })
      if (method === "PUT") {
        const merged = mergeUnansweredAlertInput(stored, body, new Date("2026-12-22T10:00:00.000Z"))
        if (!merged.ok) return json(400, { error: "Invalid setting", code: "INVALID", ...merged.error })
        const known = new Set(people.map((person) => person.id))
        if (merged.value.people.some((id) => !known.has(id))) return json(400, { error: "unknown", code: "PERSON_UNKNOWN", field: "people" })
        if (merged.value.second && !known.has(merged.value.second.userId)) return json(400, { error: "unknown", code: "PERSON_UNKNOWN", field: "second" })
        stored = merged.value
      }
      return json(200, { data: { settings: stored, people, hours: { configured: hoursConfigured } } })
    }
    return json(404, {})
  }))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type Messages = typeof az
async function open(what: "screen" | "callout" = "screen", locale: "az" | "ru" = "az") {
  const messages = (locale === "az" ? az : ru) as Messages
  const children = what === "screen" ? createElement(UnansweredAlertSettingsScreen) : createElement(UnansweredAlertCallout)
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, { locale, messages, timeZone: "UTC" } as Parameters<typeof NextIntlClientProvider>[0], children))
  })
  await passes(0)
}
/** Lets promises settle and moves the clock: a second of it is a minute of the example. */
const passes = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const find = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const all = (testId: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)]
const text = (testId: string) => find(testId)?.textContent?.replace(/\s+/g, " ").trim() ?? null
const press = async (target: Element | null | undefined) => {
  if (!target) throw new Error("nothing to press")
  await act(async () => { (target as HTMLElement).click() })
  await passes(0)
}
const button = (label: string) => [...container.querySelectorAll("button")].find((node) => node.textContent?.replace(/\s+/g, " ").trim() === label)
const person = (name: string) => all("alert-person").find((node) => node.textContent?.includes(name))
const puts = () => calls.filter((call) => call.method === "PUT")
/** The phone's notices, newest first: «title | when | message». */
const phone = () => all("example-notice").map((node) => {
  const [title, message] = [...node.querySelectorAll("p")].map((part) => part.textContent?.replace(/\s+/g, " ").trim() ?? "")
  return `${title} | ${node.querySelector("span")?.textContent?.trim() ?? ""} | ${message}`
})
const type = async (testId: string, value: string) => {
  const input = find(testId) as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const choose = async (testId: string, value: string) => {
  const select = find(testId) as HTMLSelectElement
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

describe("the unanswered customer alert — its settings screen", () => {
  it("opens switched off, and says in a sentence what switching it on will do — nothing is saved until asked", async () => {
    await open()
    expect(container.querySelector("h1")?.textContent).toBe("Cavabsız müştəri xəbərdarlığı")
    expect(container.querySelector('a[href="/inbox/analytics"]')?.textContent).toContain("Gələnlər analitikası")
    expect(text("alert-summary")).toBe("Söndürülüb — heç kimə xəbər getmir.")
    expect(text("alert-state")).toBe("Dəyişiklik yoxdur")
    expect((find("alert-save") as HTMLButtonElement).disabled).toBe(true)

    await press(find("alert-enabled"))
    expect(text("alert-summary")).toBe("Müştəri 10 dəqiqə cavabsız qalsa, xəbər gedir: menecerlər və administratorlar · iş saatlarında")
    // Nobody chosen: it says who that means, with the number of them.
    expect(text("alert-nobody")).toBe("Heç kim seçilməyib — xəbər bütün menecer və administratorlara gedir (3 nəfər).")
    expect(text("alert-state")).toBe("Saxlanmamış dəyişikliklər var")
    expect((find("alert-save") as HTMLButtonElement).disabled).toBe(false)
    expect(puts()).toEqual([])
  })

  it("who can be chosen, and who of them the bot reaches", async () => {
    await open()
    expect(all("alert-person").map((node) => node.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "RMRəşad MəmmədovAdministrator · Telegram bağlıdır", "NƏNigar ƏliyevaMenecer · Telegram bağlıdır", "EQElçin QuliyevMenecer", "AHAynur HəsənovaSatış",
    ])
    expect(find("alert-push")?.getAttribute("aria-pressed")).toBe("true")
  })

  it("saves exactly what the form shows, and then says so", async () => {
    await open()
    await press(find("alert-enabled"))
    await press(button("5 dəq"))
    await press(person("Nigar Əliyeva"))
    await press(find("alert-hours-always"))
    await press(find("alert-ai-no"))
    await press(find("alert-push"))
    expect(text("alert-summary")).toBe("Müştəri 5 dəqiqə cavabsız qalsa, xəbər gedir: Nigar Əliyeva · gecə-gündüz")

    await press(find("alert-save"))
    expect(puts().map((call) => call.body)).toEqual([
      { enabled: true, minutes: 5, people: ["u-head"], push: false, onlyBusinessHours: false, second: null, aiCounts: false },
    ])
    expect(text("alert-state")).toBe("Saxlanıldı")
    expect((find("alert-save") as HTMLButtonElement).disabled).toBe(true)
    expect(stored).toMatchObject({ enabled: true, minutes: 5, people: ["u-head"], push: false, onlyBusinessHours: false, aiCounts: false, enabledAt: "2026-12-22T10:00:00.000Z" })
  })

  it("the second person: a step without a person is said at the field and not sent", async () => {
    await open()
    await press(find("alert-enabled"))
    expect(find("alert-second-person")).toBeNull()
    await press(find("alert-second"))
    await press(find("alert-save"))
    expect(text("field-problem")).toBe("İkinci pillə üçün əməkdaş seçin.")
    expect(puts()).toEqual([])

    await choose("alert-second-person", "u-dir")
    expect(find("field-problem")).toBeNull()
    await type("alert-second-after", "30")
    await press(find("alert-save"))
    expect(puts().at(-1)?.body).toMatchObject({ enabled: true, second: { afterMinutes: 30, userId: "u-dir" } })
    expect(text("alert-state")).toBe("Saxlanıldı")
  })

  it("a person the server no longer accepts is named at the people, and nothing is saved", async () => {
    await open()
    await press(find("alert-enabled"))
    await press(person("Aynur Həsənova"))
    people = people.filter((one) => one.id !== "u-aynur") // an administrator hid the inbox from her meanwhile
    await press(find("alert-save"))
    expect(text("field-problem")).toBe("Seçilmiş əməkdaşlardan biri artıq gələn qutusunu aça bilmir. Onu siyahıdan çıxarın.")
    expect(stored.enabled).toBe(false)
    expect(text("alert-state")).toBe("Saxlanmamış dəyişikliklər var")
  })

  it("the figure under the minutes is the organization's own and follows the minutes", async () => {
    await open()
    await passes(400)
    expect(text("alert-stat")).toBe("Son 7 gündə 10 dəqiqədən gec cavab alan söhbətlər: 38%. İlk cavabın medianı — 14 dəq.")
    await press(button("30 dəq"))
    expect(find("alert-stat")).toBeNull() // not the old figure under the new minutes
    await passes(400)
    expect(text("alert-stat")).toBe("Son 7 gündə 30 dəqiqədən gec cavab alan söhbətlər: 18%. İlk cavabın medianı — 14 dəq.")
    const asked = calls.filter((call) => call.url.includes("/analytics/frt")).map((call) => new URL(call.url, "http://localhost").searchParams.get("sla"))
    expect(asked).toEqual(["10", "30"])
  })

  it("without business hours «only in business hours» says it means always, and leads to setting them", async () => {
    hoursConfigured = false
    await open()
    expect(text("alert-hours-unset")).toBe("İş saatları qurulmayıb — hər vaxt iş saatı sayılır.")
    expect(container.querySelector('a[href="/inbox/business-hours"]')?.textContent).toBe("İş saatlarını qur")
    await press(find("alert-hours-always"))
    expect(find("alert-hours-unset")).toBeNull()
  })

  it("somebody who may not read the setting is told so, and sees no form", async () => {
    access = "manager"
    await open()
    expect(container.textContent).toContain("Bu ayarı yalnız administrator görür və dəyişir.")
    expect(find("alert-save")).toBeNull()
  })
})

describe("the unanswered customer alert — the live example beside the form", () => {
  it("switched off, the phone stays empty however long the customers wait", async () => {
    await open()
    await passes(15_000)
    expect(text("example-phone")).toContain("Xəbərdarlıq söndürülüb — telefona heç nə gəlmir.")
    expect(phone()).toEqual([])
  })

  it("the tenth minute brings the notice the bell will bring — in the reader's words", async () => {
    await open()
    await press(find("alert-enabled"))
    await press(button("Yenidən"))
    await passes(9_000)
    expect(phone()).toEqual([])
    expect(text("example-phone")).toContain("Hələ xəbərdarlıq yoxdur.")
    await passes(1_000)
    expect(text("example-clock")).toBe("Nümunədə keçən vaxt: 10 dəq")
    expect(phone()).toEqual(["Müştəri 10 dəq cavabsızdır | indi | Kamran Əliyev · WhatsApp · Məsul: Aynur"])
    expect(find("example-notice")?.textContent).toContain("Telegram-da düymə")

    // «Götür» on the phone: the conversation is the reader's, and the customer still waits.
    await press(button("Götür"))
    expect(find("example-notice")?.textContent).toContain("Götürdünüz — yazışma sizdədir")
    const kamran = all("example-row").find((node) => node.textContent?.includes("Kamran Əliyev"))
    expect(kamran?.textContent).toContain("Məsul: Siz")
    expect(kamran?.dataset.state).toBe("waiting")
  })

  it("the form moves the example: fewer minutes — sooner; only an employee's reply — the AI's customer too", async () => {
    await open()
    await press(find("alert-enabled"))
    await press(button("5 dəq"))
    await press(find("alert-ai-no"))
    await press(button("Yenidən"))
    await passes(6_000)
    // Kamran at the fifth minute; Leyla, whom the AI answered, at the sixth.
    expect(phone()).toEqual([
      "Müştəri 5 dəq cavabsızdır | indi | Leyla Məmmədova · Instagram · Məsul yoxdur",
      "Müştəri 5 dəq cavabsızdır | 1 dəq əvvəl | Kamran Əliyev · WhatsApp · Məsul: Aynur",
    ])
  })

  it("«Dayandır» stops the clock; an answer takes the customer off the wait", async () => {
    await open()
    await press(find("alert-enabled"))
    await press(button("Yenidən"))
    await passes(3_000)
    await press(find("example-run"))
    await passes(20_000)
    expect(text("example-clock")).toBe("Nümunədə keçən vaxt: 3 dəq")
    const kamran = () => all("example-row").find((node) => node.textContent?.includes("Kamran Əliyev"))
    await press([...kamran()!.querySelectorAll("button")].find((node) => node.textContent === "Cavabla"))
    expect(kamran()?.dataset.state).toBe("answered")
    await press(find("example-run"))
    await passes(12_000)
    expect(phone().join(" ")).not.toContain("Kamran")
  })

  it("twelve customers at once arrive as one line; a night arrives as one line in the morning", async () => {
    await open()
    await press(find("alert-enabled"))
    await press(button("Yenidən"))
    await press(find("example-burst"))
    expect(find("example-burst")).toBeNull()
    await passes(10_000)
    expect(phone()).toEqual(["13 müştəri 10 dəqiqədən çox gözləyir | indi | Gələn qutusunda «Cavab gözləyir» siyahısını açın"])
    expect(container.textContent).toContain("söhbət gözləyir")

    await press(button("Yenidən"))
    await press(button("Gecə"))
    await passes(15_000)
    expect(phone()).toEqual([])
    expect(text("example-phone")).toContain("Gecədir: xəbər getmir. Həddi keçən 2 müştəri iş başlayanda bir bildirişlə gələcək.")
    await press(button("Gündüz"))
    expect(phone()).toEqual(["İş vaxtından kənar 2 müştəri yazıb | indi | Cavab gözləyirlər — gələn qutusunda «Cavab gözləyir» siyahısını açın"])
  })

  it("a Russian reader reads the example in Russian", async () => {
    await open("screen", "ru")
    await press(find("alert-enabled"))
    await press(button("Заново"))
    await passes(10_000)
    expect(phone()[0]).toContain("Клиент 10 мин без ответа")
    expect(phone()[0]).toContain("Kamran Əliyev · WhatsApp · Ответственный: Aynur")
  })
})

describe("the unanswered customer alert — the way in from the inbox analytics", () => {
  it("offers to set it up while it is off, and says its minutes once it is on", async () => {
    await open("callout")
    expect(text("alert-callout")).toBe("Müştəri cavabsız qalanda sizə xəbər gəlsin?Neçə dəqiqədən sonra və kimə — özünüz seçirsiniz.Xəbərdarlıq qur")
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/inbox/analytics/unanswered-alert")

    act(() => root.unmount())
    root = createRoot(container)
    stored = { ...stored, enabled: true, minutes: 15 }
    await open("callout")
    expect(text("alert-callout")).toBe("Cavabsız müştəri xəbərdarlığı aktivdir: 15 dəqiqəDəyiş")
  })

  it("draws nothing for somebody the server refuses", async () => {
    access = "manager"
    await open("callout")
    expect(container.innerHTML).toBe("")
  })
})

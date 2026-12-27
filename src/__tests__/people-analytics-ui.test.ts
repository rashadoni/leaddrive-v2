// @vitest-environment jsdom
/** Personnel → «Analitika» drawn for real: what each figure opens, whose names stand behind it, what a closed part leaves out. */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MtmAttendanceAnalyticsPage } from "@/components/mtm/attendance-analytics-page"
import { monthsUpTo, type PeopleAnalytics } from "@/lib/mtm/people-analytics"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as typeof ResizeObserver

const person = (id: string, name: string, unit: string | null) => ({ id, name, unit })
const A = person("a", "Aysel Nümunəvi", "Anbar"), B = person("b", "Babək Nümunəvi", "Anbar"), C = person("c", "Cəmilə Nümunəvi", "Satış"), D = person("d", "Davud Nümunəvi", null)
const page = (): PeopleAnalytics => ({
  today: "2026-12-27", range: { now: { from: "2026-12-01", to: "2026-12-27" }, before: { from: "2026-11-01", to: "2026-11-27" } }, manages: true,
  staff: [A, B, C, D], yearAgo: 3, noHireDate: 1,
  months: monthsUpTo("2026-12", 12).map((month, index) => ({ month, count: index < 10 ? 3 : index === 10 ? 5 : 4, joined: index === 10 ? 2 : 0, left: index === 11 ? 1 : 0 })),
  joined: { now: 0, before: 2, people: [{ ...C, on: "2026-11-02" }, { ...B, on: "2026-11-02" }] },
  left: { now: 1, before: 0, people: [{ ...person("e", "Elçin Nümunəvi", "Satış"), on: "2026-12-10", reason: "own" }] },
  marks: {
    late: { now: 10, before: 20, units: [{ unit: "Anbar", count: 8 }, { unit: "Satış", count: 2 }], weekdays: [6, 1, 1, 1, 1, 0, 0], people: [{ ...A, count: 5 }, { ...B, count: 3 }, { ...C, count: 2 }] },
    absent: { now: 2, before: null, months: [{ month: "2026-11", days: 0 }, { month: "2026-12", days: 2 }], people: [{ ...D, count: 2 }] },
  },
  leave: {
    range: { from: "2026-12-27", to: "2027-01-25" }, people: 2, saved: [{ ...C, days: 34.5 }], clash: { unit: "Anbar", people: 2, of: 4, from: "2027-01-08", to: "2027-01-14" },
    bars: [{ ...A, from: "2027-01-05", to: "2027-01-14" }, { ...B, from: "2027-01-08", to: "2027-02-10" }],
  },
  pay: { currency: "AZN", other: false, months: [{ month: "2026-10", people: 3, gross: 3000, units: [{ unit: "Anbar", gross: 3000 }], joined: 0, left: 0, raised: 0 }, { month: "2026-11", people: 4, gross: 4500, units: [{ unit: "Anbar", gross: 3300 }, { unit: null, gross: 1200 }], joined: 1, left: 0, raised: 2 }] },
  probation: [{ id: "c", name: C.name, on: "2027-01-20" }],
})
let answer: PeopleAnalytics | null, asked: string[], container: HTMLDivElement, root: Root
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
async function open(locale = "az", search = "") {
  window.history.replaceState(null, "", `/mtm/attendance/analytics${search}`)
  root = createRoot(container)
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale, timeZone: "Asia/Baku", messages: JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")), onError: (error: Error) => { throw error } }, createElement(MtmAttendanceAnalyticsPage))))
  await settle()
}
const find = (selector: string) => container.querySelector<HTMLElement>(selector)
const text = (selector = "[data-testid=people-analytics]") => find(selector)?.textContent?.replace(/\u00a0/g, " ") ?? ""
const press = async (element: HTMLElement | null | undefined) => { expect(element).toBeTruthy(); await act(async () => element!.click()); await settle() }
const button = (name: string) => [...container.querySelectorAll("button")].find((one) => one.textContent?.includes(name))

beforeEach(() => {
  answer = page(); asked = []; container = document.createElement("div"); document.body.append(container)
  vi.stubGlobal("fetch", async (input: string) => { asked.push(input); return new Response(JSON.stringify(answer ? { success: true, data: answer } : { code: "X" }), { status: answer ? 200 : 500 }) })
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

describe("people analytics", () => {
  it("says the main thing in a sentence and opens on lateness, with the names behind it", async () => {
    await open()
    expect(text("[data-testid=people-headline]")).toContain("Bu ay 0 nəfər gəlib, 1 nəfər gedib. Gecikmələr azalıb. Onların 80%-i bu bölmədədir: Anbar.")
    expect(text("[data-tile=late]")).toContain("10əvvəl 20, −50%")
    expect(text("[data-tile=absent]")).toContain("müqayisə üçün keçmiş dövr yoxdur")
    expect(text("[data-testid=chart-late]")).toContain("Gecikmələrin 80%-i: Anbar")
    expect(text("[data-testid=people-behind]")).toContain("Aysel Nümunəvi")
    await press(find("[data-testid=chart-late] button"))
    expect(text("[data-testid=people-behind]")).toContain("Kim gecikib: Anbar"); expect(text("[data-testid=people-behind]")).not.toContain("Cəmilə")
    expect(find("[data-testid=people-behind] a")?.getAttribute("href")).toBe("/mtm/attendance/people/a")
  })

  it.each(["az", "ru", "en"])("opens every figure in %s and keeps it in the address", async (locale) => {
    await open(locale)
    for (const view of ["people", "moves", "late", "absent", "leave", "pay"]) {
      await press(find(`[data-tile=${view}]`))
      expect(find(`[data-testid=chart-${view}]`), view).not.toBeNull()
      expect(window.location.search).toBe(`?period=month&show=${view}`)
    }
    expect(text("[data-testid=chart-pay]")).toMatch(/4[ ,]500/)
    await press(find("[data-tile=moves]")); expect(text()).toContain("Elçin Nümunəvi")
    for (const chip of container.querySelectorAll<HTMLElement>("[data-testid=people-questions] button")) { await press(chip); expect(text("[data-testid=people-questions] [role=status]")).not.toBe("") }
  })

  it("asks again for another period and begins where a link points", async () => {
    await open("ru", "?period=quarter&show=leave")
    expect(asked).toEqual(["/api/v1/mtm/attendance/analytics?period=quarter"])
    expect(text("[data-testid=chart-leave]")).toContain("Anbar, 8 января – 14 января: в отпуске будут 2 из 4.")
    await press(button("Год")); expect(asked.at(-1)).toContain("period=year")
  })

  it("has no pay for whoever may not see salaries, no cards for a manager, no lateness before the first mark", async () => {
    answer = { ...page(), pay: null, probation: null, manages: false, marks: null }
    await open("az", "?show=pay")
    expect(find("[data-tile=pay]")).toBeNull(); expect(find("[data-tile=late]")).toBeNull(); expect(find("[data-testid=chart-people]")).not.toBeNull()
    expect(text()).not.toContain("₼"); expect(find("[data-testid=people-behind] a")).toBeNull(); expect(find("[data-testid=people-questions]")).toBeNull()
    expect(text("[data-testid=people-headline]")).toContain("Hələ heç kim gəlişini qeyd etməyib")
  })

  it("says it did not open and tries again", async () => {
    answer = null; await open()
    expect(text()).toContain("Analitika açılmadı.")
    answer = page(); await press(button("Yenidən cəhd edin")); expect(find("[data-tile=people]")).not.toBeNull()
  })
})

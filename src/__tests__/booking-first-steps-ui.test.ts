// @vitest-environment jsdom
/**
 * «İlk addımlar» on «Görüşlər» (src/components/booking/booking-first-steps.tsx).
 *
 * The owner approved the mockup on 2026-12-02 with two rules of his own: the
 * services are typed in, never picked from somebody else's list, and the
 * price is optional. What is checked here is what a new organisation goes
 * through — what reaches the server at each step, and that the card gives the
 * screen back once it has nothing to say.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  return {
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }),
    useLocale: () => "az",
  }
})
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))

import { BookingFirstSteps, type FirstStepsData } from "@/components/booking/booking-first-steps"
import { BookingWordsProvider } from "@/components/booking/booking-words"
import { defaultWeeklyHours } from "@/lib/booking/availability"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const HOSTS = [{ id: "u-leyla", name: "Leyla" }, { id: "u-anar", name: "Anar" }]
function fresh(): FirstStepsData {
  return {
    steps: { services: false, hours: false, shared: false, whatsapp: null },
    done: 0, total: 4, show: true,
    services: [], servicesCount: 0,
    weekly: defaultWeeklyHours(),
    link: null,
    hosts: HOSTS,
    currency: "AZN",
  }
}

let server: FirstStepsData
let posted: Record<string, unknown>[]
let vocabularyPut: Record<string, unknown> | null
let changed: number
let container: HTMLDivElement
let root: Root

function answer(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data }
}

beforeEach(() => {
  server = fresh()
  posted = []
  vocabularyPut = null
  changed = 0
  window.localStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === "/api/v1/booking-pages/vocabulary") {
      if (init?.method === "PUT") {
        vocabularyPut = JSON.parse(init.body ?? "{}")
        return answer({ success: true, data: { vocabulary: vocabularyPut } })
      }
      return answer({ success: true, data: { vocabulary: { item: null, host: null, noHost: false, clientPicksHost: true } } })
    }
    if (url === "/api/v1/booking-pages/first-steps") {
      if (init?.method === "POST") {
        const body = JSON.parse(init.body ?? "{}") as Record<string, unknown>
        posted.push(body)
        if (body.step === "service") {
          server = {
            ...server,
            steps: { ...server.steps, services: true },
            done: server.done + (server.steps.services ? 0 : 1),
            services: [...server.services, { id: `s${server.services.length + 1}`, title: String(body.title), durationMinutes: Number(body.durationMinutes), price: body.price === null ? null : String(body.price), priceCurrency: body.price === null ? null : "AZN" }],
            servicesCount: server.servicesCount + 1,
            link: server.link ?? { title: String(body.title), url: "https://app.example/book/sac-kesimi" },
          }
        }
        if (body.step === "hours") server = { ...server, steps: { ...server.steps, hours: true }, done: server.done + 1, weekly: body.weekly as FirstStepsData["weekly"] }
        return answer({ success: true, data: server })
      }
      return answer({ success: true, data: server })
    }
    return answer({ success: false }, 404)
  }))
  container = document.createElement("div")
  document.body.append(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function mount() {
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(BookingWordsProvider, null,
      createElement(BookingFirstSteps, { identity: "org-1:user-1", fallback: createElement("p", { "data-testid": "fallback" }, "LINK STRIP"), onChanged: () => { changed += 1 } })))
  })
  await act(async () => { await Promise.resolve() })
}

const buttonSaying = (text: string) => [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === text)
const step = (id: string) => container.querySelector<HTMLElement>(`[data-step="${id}"]`)!
const input = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!

function type(element: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  setter.call(element, value)
  element.dispatchEvent(new Event("input", { bubbles: true }))
}

describe("first steps of a new organisation", () => {
  it("open on its own services, with nothing to pick from somebody else's list", async () => {
    await mount()
    expect(container.textContent).toContain("Yazılışı 4 addımda başladın")
    expect(container.textContent).toContain("0 / 4 hazır")
    expect(step("services").dataset.state).toBe("open")
    expect(step("hours").dataset.state).toBe("waiting")
    // The link strip waits until the card has nothing to say.
    expect(container.querySelector("[data-testid=fallback]")).toBeNull()
    // A name field, not a catalogue.
    expect(input("fs-service-title").placeholder).toBe("məs. Saç kəsimi")
  })

  it("adds a service with no price, for everybody who takes clients, and moves on to the hours", async () => {
    await mount()
    await act(async () => type(input("fs-service-title"), "Konsultasiya"))
    await act(async () => buttonSaying("Xidməti əlavə et")!.click())

    expect(posted).toEqual([{ step: "service", title: "Konsultasiya", durationMinutes: 45, price: null, hostIds: ["u-leyla", "u-anar"] }])
    expect(changed).toBe(1)
    expect(step("services").dataset.state).toBe("done")
    expect(step("services").textContent).toContain("1 xidmət: Konsultasiya")
    expect(step("hours").dataset.state).toBe("open")
    expect(container.textContent).toContain("1 / 4 hazır")
  })

  it("sends the price as a number when one is written, and only the people ticked", async () => {
    await mount()
    await act(async () => type(input("fs-service-title"), "Saç kəsimi"))
    await act(async () => type(input("fs-service-price"), "25,5"))
    await act(async () => buttonSaying("Anar")!.click())
    await act(async () => buttonSaying("Xidməti əlavə et")!.click())
    expect(posted[0]).toMatchObject({ price: 25.5, hostIds: ["u-leyla"] })
  })

  it("says what is missing instead of sending a nameless service", async () => {
    await mount()
    await act(async () => buttonSaying("Xidməti əlavə et")!.click())
    expect(posted).toEqual([])
    expect(container.querySelector("[role=alert]")?.textContent).toBe("Xidmətin adını yazın.")
  })

  it("asks whether the client chooses who takes them, and says when the answer is saved", async () => {
    await mount()
    const no = [...container.querySelectorAll("label")].find((label) => label.textContent?.includes("Xeyr, yalnız vaxtı seçsin"))!
    await act(async () => no.querySelector("input")!.click())
    await act(async () => { await Promise.resolve() })
    expect(vocabularyPut).toEqual({ item: null, host: null, noHost: false, clientPicksHost: false })
    expect(container.querySelector("[role=status]")?.textContent).toContain("Yadda saxlanıldı")
  })

  it("sets one working week with a break for every service", async () => {
    server = { ...server, steps: { ...server.steps, services: true }, done: 1, services: [{ id: "s1", title: "Saç kəsimi", durationMinutes: 45, price: "25", priceCurrency: "AZN" }], servicesCount: 1, link: { title: "Saç kəsimi", url: "https://app.example/book/sac-kesimi" } }
    await mount()
    expect(step("hours").dataset.state).toBe("open")
    const days = [...container.querySelectorAll<HTMLButtonElement>("[aria-labelledby=fs-hours-days] button")]
    expect(days.map((day) => day.getAttribute("aria-pressed"))).toEqual(["true", "true", "true", "true", "true", "false", "false"])
    // Azerbaijani names from format-date, not the browser: Chrome printed «Mon».
    expect(days.map((day) => day.textContent)).toEqual(["b.e", "ç.a", "ç", "c.a", "c", "ş", "baz"])
    await act(async () => days[5].click())
    await act(async () => type(input("fs-hours-from"), "10:00"))
    await act(async () => type(input("fs-hours-to"), "20:00"))
    await act(async () => buttonSaying("+ Fasilə əlavə et")!.click())
    await act(async () => buttonSaying("Yadda saxla və davam et")!.click())

    const weekly = posted[0].weekly as Record<string, { start: string; end: string }[]>
    expect(posted[0].step).toBe("hours")
    expect(weekly["6"]).toEqual([{ start: "10:00", end: "13:00" }, { start: "14:00", end: "20:00" }])
    expect(weekly["0"]).toEqual([])
    expect(step("hours").textContent).toContain("b.e–ş, 10:00–20:00, fasilə 13:00–14:00")
    expect(step("shared").dataset.state).toBe("open")
  })

  it("gives the screen back to the link strip when it has nothing to say", async () => {
    server = { ...server, show: false }
    await mount()
    expect(container.querySelector("[data-testid=fallback]")?.textContent).toBe("LINK STRIP")
    expect(container.textContent).not.toContain("İlk addımlar")
  })

  it("folds to one line on «Sonra» and remembers it", async () => {
    await mount()
    await act(async () => buttonSaying("Sonra")!.click())
    expect(container.querySelector("[data-step]")).toBeNull()
    expect(container.textContent).toContain("0 / 4 hazır")
    expect(container.querySelector("[data-testid=fallback]")).not.toBeNull()
    await act(async () => root.unmount())
    await mount()
    expect(buttonSaying("Davam et")).toBeTruthy()
    await act(async () => buttonSaying("Davam et")!.click())
    expect(step("services").dataset.state).toBe("open")
  })
})

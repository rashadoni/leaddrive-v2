// @vitest-environment jsdom
/**
 * «Müştərini yaz» tells the day around it what it is booking
 * (src/components/booking/booking-create-panel.tsx, `onChoiceChange`).
 *
 * Until 2026-12-02 it did not, and the day drew the time being taken as long
 * as the day's own service: a 45-minute «Saç kəsimi» was a two-hour block
 * named «Makiyaj dərsi». What is checked is what the form reports for the
 * service, the person and the length the server gave — through the real form,
 * its select boxes and its availability request.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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

import { BookingCreatePanel, type BookingCreateChoice } from "@/components/booking/booking-create-panel"
import { BookingWordsProvider } from "@/components/booking/booking-words"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PAGES = [
  { id: "p-makeup", title: "Makiyaj dərsi", hostIds: ["u-aynur"] },
  { id: "p-haircut", title: "Saç kəsimi", hostIds: ["u-aynur", "u-sebine"] },
]
const HOSTS = [{ id: "u-aynur", name: "Aynur Həsənli" }, { id: "u-sebine", name: "Səbinə Rzayeva" }]
const LENGTH: Record<string, number> = { "p-makeup": 120, "p-haircut": 45 }

let reported: BookingCreateChoice[]
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  reported = []
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/v1/bookings/availability?")) {
      const pageId = new URLSearchParams(url.split("?")[1]).get("pageId")!
      const page = PAGES.find((item) => item.id === pageId)!
      return { ok: true, status: 200, json: async () => ({ success: true, data: {
        page: { orgName: "Demo", title: page.title, description: null, durationMinutes: LENGTH[pageId], locationType: "office", locationText: null, price: null, priceCurrency: null, hostNames: [], timezone: "Asia/Baku" },
        days: [{ date: "2026-12-04", slots: [] }],
      } }) }
    }
    return { ok: false, status: 404, json: async () => ({ success: false }) }
  }))
  container = document.createElement("div")
  document.body.append(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function settle() {
  for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function mount(props: Record<string, unknown> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(QueryClientProvider, { client },
      createElement(BookingWordsProvider, null,
        createElement(BookingCreatePanel, {
          pages: PAGES,
          hosts: HOSTS,
          timezone: "Asia/Baku",
          onSaved: () => {},
          initial: { pageId: "p-makeup", day: "2026-12-04" },
          onChoiceChange: (choice: BookingCreateChoice) => { reported.push(choice) },
          ...props,
        }))))
  })
  await settle()
}

function choose(id: string, value: string) {
  const select = container.querySelector<HTMLSelectElement>(`#${id}`)!
  select.value = value
  select.dispatchEvent(new Event("change", { bubbles: true }))
}

describe("«Müştərini yaz» tells the day what it books", () => {
  it("names the day's service and its length once the server gave it", async () => {
    await mount()
    expect(reported[0]).toEqual({ pageId: "p-makeup", hostId: "", durationMinutes: null })
    expect(reported.at(-1)).toEqual({ pageId: "p-makeup", hostId: "", durationMinutes: 120 })
  })

  it("follows another service with that service's own length", async () => {
    await mount()
    await act(async () => choose("create-meeting-page", "p-haircut"))
    await settle()
    expect(reported.at(-1)).toEqual({ pageId: "p-haircut", hostId: "", durationMinutes: 45 })
    // Never a moment where the haircut was announced with the lesson's two hours.
    expect(reported.some((choice) => choice.pageId === "p-haircut" && choice.durationMinutes === 120)).toBe(false)
  })

  it("names the person once one is picked", async () => {
    await mount()
    await act(async () => choose("create-meeting-page", "p-haircut"))
    await settle()
    await act(async () => choose("create-meeting-host", "u-sebine"))
    await settle()
    expect(reported.at(-1)).toEqual({ pageId: "p-haircut", hostId: "u-sebine", durationMinutes: 45 })
  })

  // «Sevimli usta» of the client's card (owner, 2026-12-13): offered first, never forced.
  it("starts with the person the client prefers, on a service they do, and forgets them on one they do not", async () => {
    await mount({ initial: undefined, preferredHostId: "u-sebine" })
    expect(reported[0]).toMatchObject({ pageId: "p-haircut", hostId: "u-sebine" })
    await act(async () => choose("create-meeting-page", "p-makeup"))
    await settle()
    expect(reported.at(-1)).toMatchObject({ pageId: "p-makeup", hostId: "" })
    await act(async () => choose("create-meeting-page", "p-haircut"))
    await settle()
    expect(reported.at(-1)).toMatchObject({ pageId: "p-haircut", hostId: "u-sebine" })
    await act(async () => root.unmount())
    // Somebody who takes no clients any more is nobody's first choice.
    reported = []
    await mount({ initial: undefined, preferredHostId: "u-left" })
    expect(reported[0]).toMatchObject({ pageId: "p-makeup", hostId: "" })
  })
})

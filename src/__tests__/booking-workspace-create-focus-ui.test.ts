// @vitest-environment jsdom
/**
 * The day on «Görüşlər» while «Müştərini yaz» books another service than the
 * day's own — through the real workspace, its form and its rail.
 *
 * The day filmed for the help video on 2026-12-02: the day's service is
 * «Makiyaj dərsi» (two hours, Aynur only), a 45-minute «Saç kəsimi» is booked
 * at 13:10 with «anyone free». Aynur has Günel at 13:00, Nərgiz has Günay;
 * Səbinə, who also cuts hair, is free. The screen drew a two-hour red block
 * «Günay ilə üst-üstə düşür» and listed «Makiyaj dərsi» before booking.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages
const booking = az.booking as Record<string, string>
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  return {
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never, timeZone: "Asia/Baku" }),
    useLocale: () => "az",
  }
})
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-nergiz", organizationId: "org-demo" } }, status: "authenticated" }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))

import { BookingWorkspace } from "@/components/booking/booking-workspace"
import { PIXELS_PER_HOUR } from "@/components/booking/booking-day-timeline"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const DAY = "2026-12-03"
/** Baku is UTC+4 all year. */
const baku = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 3, hour - 4, minute)).toISOString()
const AYNUR = "u-aynur", SEBINE = "u-sebine", NERGIZ = "u-nergiz"
const PAGES = [
  { id: "p-makeup", title: "Makiyaj dərsi", hostIds: [AYNUR], isActive: true, category: null, url: "https://app.example/book/makiyaj" },
  { id: "p-haircut", title: "Saç kəsimi", hostIds: [AYNUR, SEBINE], isActive: true, category: null, url: "https://app.example/book/sac-kesimi" },
]
const LENGTH: Record<string, number> = { "p-makeup": 120, "p-haircut": 45 }
const HOSTS = [AYNUR, SEBINE, NERGIZ].map((id, index) => ({ id, name: ["Aynur Həsənli", "Səbinə Rzayeva", "Nərgiz Məmmədova"][index], isActive: true, canReceiveBookings: true }))

function meeting(id: string, name: string, hostUserId: string, from: string, to: string, page = "Saç kəsimi") {
  return {
    id, version: 1, bookingPageId: "p-haircut", hostUserId, name, phone: "+994 50 000 00 00", email: null, note: null,
    startsAt: from, endsAt: to, status: "confirmed", createdAt: baku(8), cancelledAt: null,
    hostName: HOSTS.find((host) => host.id === hostUserId)!.name, calendarLinked: false,
    bookingPage: { title: page, locationType: "office", locationText: null },
  }
}
const MEETINGS = [
  meeting("b-gunel", "Günel Əliyeva", AYNUR, baku(13), baku(13, 45)),
  meeting("b-gunay", "Günay Məmmədova", NERGIZ, baku(13), baku(14), "İlkin konsultasiya"),
]
// The haircut is free at 13:10 with Səbinə; the lesson has nothing that day.
const SLOTS: Record<string, { startsAt: string; endsAt: string; hostIds: string[] }[]> = {
  "p-makeup": [],
  "p-haircut": [{ startsAt: baku(13, 10), endsAt: baku(13, 55), hostIds: [SEBINE] }, { startsAt: baku(15), endsAt: baku(15, 45), hostIds: [AYNUR, SEBINE] }],
}

const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(baku(9)))
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input)
    if (url.startsWith("/api/v1/booking-pages/vocabulary")) return ok({ vocabulary: { item: null, host: null, noHost: false, clientPicksHost: true } })
    if (url.startsWith("/api/v1/bookings/context")) return ok({ writableHostIds: null, timezone: "Asia/Baku", userId: NERGIZ, canConfigure: false, canCoordinate: true, hosts: HOSTS, pages: PAGES })
    if (url.startsWith("/api/v1/bookings/calendar")) return ok({ days: [{ day: DAY, count: MEETINGS.length }] })
    if (url.startsWith("/api/v1/bookings/availability")) {
      const query = new URLSearchParams(url.split("?")[1])
      const pageId = query.get("pageId")!
      const page = PAGES.find((item) => item.id === pageId)!
      return ok({
        page: { orgName: "Demo", title: page.title, description: null, durationMinutes: LENGTH[pageId], locationType: "office", locationText: null, price: null, priceCurrency: null, hostNames: [], timezone: "Asia/Baku" },
        hosts: [],
        days: [{ date: query.get("day"), slots: SLOTS[pageId] }],
        busy: [],
      })
    }
    if (url.startsWith("/api/v1/bookings/external-events")) return ok({ events: [], unavailable: false })
    if (url.startsWith("/api/v1/bookings/requests")) return ok({ requests: [] })
    if (url.startsWith("/api/v1/bookings?")) return ok({ items: MEETINGS, nextCursor: null })
    return { ok: false, status: 404, json: async () => ({ success: false, code: "NOT_FOUND" }) }
  }))
  container = document.createElement("div")
  document.body.append(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function settle() {
  for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(QueryClientProvider, { client }, createElement(BookingWorkspace)))
  })
  await settle()
}

const button = (text: string) => [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === text)
function choose(id: string, value: string) {
  const select = container.querySelector<HTMLSelectElement>(`#${id}`)!
  select.value = value
  select.dispatchEvent(new Event("change", { bubbles: true }))
}
const beforeBooking = () => {
  const heading = [...container.querySelectorAll("p")].find((item) => item.textContent === booking.beforeBooking)
  return heading?.parentElement?.textContent ?? ""
}

describe("the day while «Müştərini yaz» books another service", () => {
  it("draws a 45-minute haircut at 13:10 as 45 minutes, not in anybody's way, and names the haircut", async () => {
    await mount()
    expect(container.textContent).toContain("Günel Əliyeva")
    await act(async () => button(booking.createMeeting)!.click())
    await settle()
    // The form opens on the day's own service, as before.
    expect(container.querySelector<HTMLSelectElement>("#create-meeting-page")!.value).toBe("p-makeup")
    await act(async () => choose("create-meeting-page", "p-haircut"))
    await settle()
    await act(async () => button("13:10")!.click())
    await settle()

    const pending = container.querySelector<HTMLElement>("[data-testid=timeline-pending]")!
    expect(pending).not.toBeNull()
    // 45 minutes tall, not the lesson's two hours.
    expect(pending.style.height).toBe(`${(45 / 60) * PIXELS_PER_HOUR - 4}px`)
    // Günel and Günay are under it, but neither is in Səbinə's way.
    expect(pending.textContent).toContain(booking.newMeeting)
    expect(pending.textContent).not.toContain(booking.clashTag)
    // «Before booking» names the service being booked.
    expect(beforeBooking()).toContain("Saç kəsimi")
    expect(beforeBooking()).not.toContain("Makiyaj dərsi")
  })

  it("still calls it a clash when the person picked is the one who is busy, and names her client", async () => {
    await mount()
    await act(async () => button(booking.createMeeting)!.click())
    await settle()
    await act(async () => choose("create-meeting-page", "p-haircut"))
    await settle()
    await act(async () => choose("create-meeting-host", AYNUR))
    await settle()
    await act(async () => button("13:10")!.click())
    await settle()
    const pending = container.querySelector<HTMLElement>("[data-testid=timeline-pending]")!
    expect(pending.textContent).toContain(booking.clashTag)
    // Aynur's own client, not Nərgiz's Günay who is first on the rail.
    expect(pending.textContent).toContain("Günel Əliyeva")
    expect(pending.textContent).not.toContain("Günay")
    expect(beforeBooking()).toContain("Aynur Həsənli")
  })
})

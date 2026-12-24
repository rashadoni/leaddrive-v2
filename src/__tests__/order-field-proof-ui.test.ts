// @vitest-environment jsdom
/**
 * «Harada yazılıb» on an agent's order (owner, 2026-12-24, «Sifariş
 * qaydaları»): the real block with the real Azerbaijani copy — where the agent
 * was, the route day, the visit and its photos, and a rule set to «Var» that
 * was not met marked as such.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"

import { OrderFieldProof, type OrderFieldProofValue } from "@/components/pharmacy-orders/order-field-proof"

const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const words = az.pharmacyPhoneOrders.field as Record<string, string>

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => { act(() => root.unmount()); container.remove() })

const draw = async (field: OrderFieldProofValue) => {
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku", onError: () => undefined },
      createElement(OrderFieldProof, { field, takenAt: "2026-12-24T07:20:00.000Z" })))
  })
}
const row = (key: string) => container.querySelector(`[data-field-row="${key}"]`) as HTMLElement | null

describe("«Harada yazılıb»", () => {
  it("says the agent was at the client on his route day, with the visit's photos", async () => {
    await draw({
      check: { place: "at_client", distanceMeters: 24, radiusMeters: 100, onRoute: true, photos: 2, rules: { atClient: "required", routeDay: "ask", shelfPhoto: "ask" }, missed: [] },
      point: { latitude: 40.4, longitude: 49.8, accuracyMeters: 6 },
      visit: { id: "v1", checkInAt: "2026-12-24T07:05:00.000Z", checkOutAt: null },
      photos: [{ id: "p1", url: "/uploads/mtm/a.jpg" }, { id: "p2", url: "/uploads/mtm/b.jpg" }],
    })
    expect(row("place")?.textContent).toContain("24 m")
    expect(row("place")?.textContent).toContain("100 m")
    expect(row("route")?.textContent).toBe(words.onRoute)
    expect(row("photos")?.textContent).toContain("2")
    expect(container.querySelectorAll('[data-missed="true"]')).toHaveLength(0)
    expect(container.querySelector('[data-testid="mtm-visit-photo-grid"]')?.querySelectorAll("li")).toHaveLength(2)
  })

  it("marks a rule set to «Var» that the order did not meet", async () => {
    await draw({
      check: { place: "no_visit", distanceMeters: null, radiusMeters: null, onRoute: null, photos: 0, rules: { atClient: "ask", routeDay: "ask", shelfPhoto: "ask" }, missed: ["atClient", "routeDay", "shelfPhoto"] },
      point: null, visit: null, photos: [],
    })
    expect(row("place")?.textContent).toContain(words.noVisit)
    expect(row("route")?.textContent).toContain(words.offRoute)
    for (const key of ["place", "route", "photos"]) {
      expect(row(key)?.getAttribute("data-missed")).toBe("true")
      expect(row(key)?.textContent).toContain(words.ruleMissed)
    }
  })

  it("is not drawn for an order the rules never looked at and no visit stands behind", async () => {
    await draw({ check: null, point: null, visit: null, photos: [] })
    expect(container.querySelector('[data-testid="order-field-proof"]')).toBeNull()
  })
})

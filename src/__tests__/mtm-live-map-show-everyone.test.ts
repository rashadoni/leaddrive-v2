// @vitest-environment jsdom
/**
 * Owner, 2026-10-30 (Zeytun, live map): «после нажатия на одного сотрудника
 * заново не могу посмотреть всех сотрудников». A press flew the map to the
 * employee; pressing him again cleared the selection but the frame of «all»
 * had not changed, so nothing brought the others back. Now leaving him, or
 * «Все сотрудники» under the map, frames the whole team again.
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import type { LiveMapAgent } from "@/lib/mtm-types"
import type { RouteStop } from "@/components/mtm/live-map"

type Messages = { [key: string]: string | Messages }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Messages
const leaflet = vi.hoisted(() => ({ calls: [] as Array<[string, unknown]> }))

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: (namespace: string) => (key: string, values?: Record<string, unknown>) => {
    let node: unknown = ru
    for (const part of `${namespace}.${key}`.split(".")) node = (node as Messages | undefined)?.[part]
    const raw = typeof node === "string" ? node : `${namespace}.${key}`
    return raw.replace(/\{(\w+)\}/g, (_match, name) => String(values?.[name] ?? ""))
  },
}))
vi.mock("leaflet/dist/leaflet.css", () => ({}))
vi.mock("@/components/mtm/carto-basemap", () => ({ CartoBasemap: () => null }))
vi.mock("react-leaflet", async () => {
  const { createElement: h } = await import("react")
  const bounds = { pad: () => bounds, getNorth: () => 41, getSouth: () => 40, getWest: () => 49, getEast: () => 50, contains: () => true }
  const record = (name: string) => (value: unknown, zoom?: unknown) => { leaflet.calls.push([name, zoom === undefined ? value : { value, zoom }]) }
  const map = {
    closePopup: () => {}, getContainer: () => document.createElement("div"), invalidateSize: () => {},
    fitBounds: record("fitBounds"), setView: record("setView"), flyTo: record("flyTo"), panTo: () => {},
    getBounds: () => bounds, getZoom: () => 12, on: () => map, off: () => map,
    doubleClickZoom: { enabled: () => true, disable: () => {}, enable: () => {} },
  }
  const plain = ({ children }: { children?: ReactNode }) => h("div", null, children)
  return {
    MapContainer: plain, Pane: plain, Circle: plain, Polygon: plain, CircleMarker: plain, Polyline: plain, Marker: plain, Tooltip: plain, Popup: plain,
    useMap: () => map, useMapEvents: () => map,
  }
})

import MtmLiveMap from "@/components/mtm/live-map"
import { LiveMapTools } from "@/components/mtm/live-map-tools"

const agent = (agentId: string, latitude: number, longitude: number): LiveMapAgent => ({
  agentId, name: agentId, isOnline: true, latitude, longitude, recordedAt: new Date().toISOString(), freshness: "ONLINE", workdayState: "ACTIVE",
})
// Two invented employees across the city.
const TEAM = [agent("first", 40.37, 49.83), agent("second", 40.41, 49.95)]
let root: Root, container: HTMLDivElement
const draw = async (element: ReactNode) => { await act(async () => { root.render(element) }) }
const drawMap = (focusAgentId: string | null, everyoneTurn = 0) => draw(createElement(MtmLiveMap, { agents: TEAM, focusAgentId, everyoneTurn }))
const framedEveryone = () => leaflet.calls.filter(([name, value]) => name === "fitBounds"
  && JSON.stringify(value).includes("40.37") && JSON.stringify(value).includes("40.41")).length

beforeEach(() => {
  leaflet.calls = []
  container = document.createElement("div"); document.body.append(container); root = createRoot(container)
  // The map waits for a frame with a size before it mounts Leaflet.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) })
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks() })

// An invented day across the country: Baku, Ganja, Shaki.
const FAR_STOPS: RouteStop[] = [
  { orderIndex: 1, status: "VISITED", latitude: 40.38, longitude: 49.85, name: "Stop 1" },
  { orderIndex: 2, status: "NEXT", latitude: 40.68, longitude: 46.36, name: "Stop 2" },
  { orderIndex: 3, status: "PENDING", latitude: 41.19, longitude: 47.17, name: "Stop 3" },
]

describe("an employee pressed in the list is shown up close", () => {
  // Owner, 2026-12-08: «при нажатии на имя тут он опять показывает из далека и
  // мне приходится приближать». The press flew to him, then his day's stops
  // arrived and the map was framed around all of them — across the country.
  it("flies to him at street level and stays there when his stops arrive", async () => {
    await drawMap(null); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    leaflet.calls = []
    await drawMap("second")
    await draw(createElement(MtmLiveMap, { agents: TEAM, focusAgentId: "second", plannedRoute: FAR_STOPS }))
    const flights = leaflet.calls.filter(([name]) => name === "flyTo")
    expect(flights).toHaveLength(1)
    expect(leaflet.calls.filter(([name]) => name === "fitBounds")).toHaveLength(0)
    expect(leaflet.calls.filter(([name]) => name === "setView")).toHaveLength(0)
  })
  it("frames his stops when he himself is not on the map: there is nothing else to show", async () => {
    await draw(createElement(MtmLiveMap, { agents: TEAM, focusAgentId: "absent", plannedRoute: FAR_STOPS }))
    const framed = leaflet.calls.filter(([name, value]) => name === "fitBounds" && JSON.stringify(value).includes("46.36"))
    expect(framed.length).toBeGreaterThan(0)
  })
})

describe("an old point across the world", () => {
  // Owner, 2026-12-31: «почему показывает мир и кто там 2 в америке».
  const OLD: LiveMapAgent = { ...agent("reviewer", 39.24, -123.15), freshness: "STALE", isOnline: false }
  const wait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  it("does not zoom the team out, at the start and on «Все сотрудники»; a press on his name still flies to him", async () => {
    const map = (more: object) => draw(createElement(MtmLiveMap, { agents: [...TEAM, OLD], focusAgentId: null, ...more }))
    await map({}); await wait()
    expect(framedEveryone()).toBe(1)
    await map({ everyoneTurn: 1 })
    expect(framedEveryone()).toBe(2)
    expect(leaflet.calls.some(([name, value]) => name === "fitBounds" && JSON.stringify(value).includes("-123.15"))).toBe(false)
    await map({ everyoneTurn: 1, focusAgentId: "reviewer" })
    expect(leaflet.calls.some(([name, value]) => name === "flyTo" && JSON.stringify(value).includes("-123.15"))).toBe(true)
  })
})

describe("back to the whole team on the live map", () => {
  it("frames everyone again when the selected employee is left", async () => {
    await drawMap(null); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const first = framedEveryone()
    expect(first).toBeGreaterThan(0)
    await drawMap("second")
    expect(leaflet.calls.some(([name]) => name === "flyTo")).toBe(true)
    expect(framedEveryone()).toBe(first)
    await drawMap(null)
    expect(framedEveryone()).toBe(first + 1)
  })
  it("frames everyone on «Все сотрудники» even when nobody was selected", async () => {
    await drawMap(null); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const first = framedEveryone()
    await drawMap(null, 1)
    expect(framedEveryone()).toBe(first + 1)
    // Re-rendering with the same turn does not undo the dispatcher's own zoom.
    await drawMap(null, 1)
    expect(framedEveryone()).toBe(first + 1)
  })
  it("puts «Все сотрудники» among the map's tools, in words", async () => {
    const onShowEveryone = vi.fn()
    await draw(createElement(LiveMapTools, {
      near: null, referencePoint: null, onReferencePointChange: () => {}, pickingPoint: false, onPickingPointChange: () => {},
      rulerActive: false, onRulerToggle: () => {}, rulerMeters: 0, rulerPointCount: 0, onRulerUndo: () => {}, formatDistance: String,
      fullscreen: false, onFullscreenToggle: () => {}, fullscreenSupported: false, onShowEveryone,
    }))
    const button = container.querySelector<HTMLButtonElement>('[data-testid="live-map-tool-everyone"]')!
    expect(button.textContent).toBe("Все сотрудники")
    await act(async () => { button.click() })
    expect(onShowEveryone).toHaveBeenCalledOnce()
  })
})

describe("where the selected employee started his day", () => {
  // Owner, 2026-12-08: «может, я дома сидел и начал день, а руководство будет
  // думать, что я в пути к клиентам». A flag where «Начать день» was pressed.
  it("puts a flag there, with the moment in its balloon, and the map is not framed around it", async () => {
    await draw(createElement(MtmLiveMap, { agents: TEAM, focusAgentId: "second", dayStart: { latitude: 40.45, longitude: 49.7, label: "Здесь начат день · 08:47" } }))
    expect(container.querySelector('[data-testid="live-map-day-start"]')?.textContent).toBe("Здесь начат день · 08:47")
    expect(leaflet.calls.some(([name, value]) => name === "fitBounds" && JSON.stringify(value).includes("49.7"))).toBe(false)
  })
  it("draws nothing without one", async () => {
    await draw(createElement(MtmLiveMap, { agents: TEAM, focusAgentId: "second" }))
    expect(container.querySelector('[data-testid="live-map-day-start"]')).toBeNull()
  })
})

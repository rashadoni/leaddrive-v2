// @vitest-environment jsdom
/**
 * «Formanı dəyiş» and «Rayon və ya şəhər tap» on the live map's zones, in
 * Azerbaijani, the way the owner reads them (2026-12-24: «нужны регионы
 * других городов… и чтоб их можно было редактировать растягивая или же
 * координатами»): the panel beside the map, the search in the zones' card,
 * and the row's new action. Real components in jsdom; the map's handles are
 * the pure helpers of zone-shape-edit.ts, tested on their own.
 */
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { IntlMessageFormat } from "intl-messageformat"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages

vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: (namespace: string) => (key: string, values?: Record<string, unknown>) => {
    let node: unknown = az
    for (const part of `${namespace}.${key}`.split(".")) node = (node as Messages | undefined)?.[part]
    if (typeof node !== "string") return `${namespace}.${key}`
    return String(new IntlMessageFormat(node, "az").format(values as Record<string, string | number>))
  },
}))

import { LiveMapZoneShapeEditor } from "@/components/mtm/live-map-zone-shape-editor"
import { LiveMapZoneSearch } from "@/components/mtm/live-map-zone-search"
import { LiveMapZonesCard } from "@/components/mtm/live-map-zones-card"
import type { LiveMapZone, LiveMapZoneShape } from "@/lib/mtm/live-map-zones"

const SQUARE = [
  { latitude: 40.4, longitude: 49.8 },
  { latitude: 40.4, longitude: 49.81 },
  { latitude: 40.41, longitude: 49.81 },
  { latitude: 40.41, longitude: 49.8 },
]
const SQUARE_SHAPE: LiveMapZoneShape = { kind: "POLYGON", outline: SQUARE }

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const draw = async (element: ReactElement) => { await act(async () => { root.render(element) }) }
const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = async (element: Element | null) => { await act(async () => { (element as HTMLElement).click() }) }
async function type(element: Element | null, value: string) {
  const field = element as HTMLInputElement | HTMLTextAreaElement
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!
  await act(async () => {
    setter.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("the panel beside the map while a zone's shape is changed", () => {
  function editor(over: Partial<Parameters<typeof LiveMapZoneShapeEditor>[0]> = {}) {
    const calls = { shapes: [] as LiveMapZoneShape[], saved: [] as Array<{ name: string; color: string | null }>, selected: [] as Array<number | null> }
    const props: Parameters<typeof LiveMapZoneShapeEditor>[0] = {
      zoneName: "Səbail rayonu",
      shape: SQUARE_SHAPE,
      changed: false,
      canUndo: false,
      selectedCorner: null,
      onShape: (shape) => { calls.shapes.push(shape) },
      onSelectCorner: (index) => { calls.selected.push(index) },
      onUndo: () => {},
      onSave: async (values) => { calls.saved.push(values); return null },
      onCancel: () => {},
      ...over,
    }
    return { props, calls }
  }

  it("says what to do on the map, counts the corners, and keeps «Yadda saxla» waiting until something has moved", async () => {
    const { props } = editor()
    await draw(createElement(LiveMapZoneShapeEditor, props))
    expect(byTestId("live-map-zone-shape-title")?.textContent).toBe("«Səbail rayonu» — forma")
    expect(byTestId("live-map-zone-shape-howto")?.textContent).toContain("Künclərini sürüşdürün")
    expect(byTestId("live-map-zone-shape-size")?.textContent).toMatch(/^4 künc · /)
    expect((byTestId("live-map-zone-shape-save") as HTMLButtonElement).disabled).toBe(true)
    await draw(createElement(LiveMapZoneShapeEditor, { ...props, changed: true }))
    expect((byTestId("live-map-zone-shape-save") as HTMLButtonElement).disabled).toBe(false)
  })

  it("shows the same corners as text, takes a corrected line back, and names a wrong line", async () => {
    const { props, calls } = editor()
    await draw(createElement(LiveMapZoneShapeEditor, props))
    await press(byTestId("live-map-zone-shape-coordinates"))
    const area = byTestId("live-map-zone-shape-textarea") as HTMLTextAreaElement
    expect(area.value.split("\n")).toEqual(["40.4, 49.8", "40.4, 49.81", "40.41, 49.81", "40.41, 49.8"])

    await type(area, "40.4, 49.8\nkənar\n40.41, 49.81")
    await press(byTestId("live-map-zone-shape-apply"))
    expect(byTestId("live-map-zone-shape-text-problem")?.textContent).toBe("Sətir 2 oxunmadı: «enlik, uzunluq» olmalıdır.")
    expect(calls.shapes).toEqual([])

    await type(area, "40.4, 49.8\n40.39, 49.815\n40.41, 49.81\n40.41, 49.8")
    await press(byTestId("live-map-zone-shape-apply"))
    expect(calls.shapes).toEqual([{ kind: "POLYGON", outline: [SQUARE[0], { latitude: 40.39, longitude: 49.815 }, SQUARE[2], SQUARE[3]] }])
    expect(byTestId("live-map-zone-shape-text-problem")).toBeNull()
  })

  it("removes the corner pressed on the map — and none until one is pressed", async () => {
    const { props, calls } = editor()
    await draw(createElement(LiveMapZoneShapeEditor, props))
    expect((byTestId("live-map-zone-shape-remove-corner") as HTMLButtonElement).disabled).toBe(true)
    await draw(createElement(LiveMapZoneShapeEditor, { ...props, selectedCorner: 1 }))
    await press(byTestId("live-map-zone-shape-remove-corner"))
    expect(calls.shapes).toEqual([{ kind: "POLYGON", outline: [SQUARE[0], SQUARE[2], SQUARE[3]] }])
    expect(calls.selected).toEqual([null])
  })

  it("says why the server refused, in words, and keeps the panel", async () => {
    const { props } = editor({ changed: true, onSave: async () => "readOnly" })
    await draw(createElement(LiveMapZoneShapeEditor, props))
    await press(byTestId("live-map-zone-shape-save"))
    expect(byTestId("live-map-zone-shape-refused")?.textContent).toBe("Zonaları dəyişmək hüququnuz yoxdur")
    expect(byTestId("live-map-zone-shape-editor")).not.toBeNull()
  })

  it("for a place found by name: says the sea and the islands were left out, asks its name and colour, and keeps it as a zone", async () => {
    const { props, calls } = editor({
      zoneName: "Sumqayıt",
      changed: true,
      found: { name: "Sumqayıt", label: "Sumqayıt, Azərbaycan", cutAtSea: true, piecesLeftOut: 2 },
    })
    await draw(createElement(LiveMapZoneShapeEditor, props))
    expect(byTestId("live-map-zone-shape-title")?.textContent).toBe("Yeni zona: Sumqayıt")
    expect(byTestId("live-map-zone-found-notes")?.textContent).toBe("Rəsmi sərhədin dənizə düşən hissəsi kəsildi. 2 ada daxil edilmədi.")
    expect((byTestId("live-map-zone-found-name") as HTMLInputElement).value).toBe("Sumqayıt")
    expect(byTestId("live-map-zone-shape-save")?.textContent).toBe("Zona kimi saxla")

    await type(byTestId("live-map-zone-found-name"), "  ")
    await press(byTestId("live-map-zone-shape-save"))
    expect(byTestId("live-map-zone-shape-refused")?.textContent).toBe("Zonanın adını yazın")
    expect(calls.saved).toEqual([])

    await type(byTestId("live-map-zone-found-name"), "Sumqayıt şəhəri")
    await press(byTestId("live-map-zone-color-teal"))
    await press(byTestId("live-map-zone-shape-save"))
    expect(calls.saved).toEqual([{ name: "Sumqayıt şəhəri", color: "teal" }])
  })
})

describe("«Rayon və ya şəhər tap» in the zones' card", () => {
  const HIT = {
    name: "Sumqayıt", label: "Sumqayıt, Azərbaycan", placeKind: "city",
    outline: SQUARE, areaSquareMeters: 64_000_000, cutAtSea: true, piecesLeftOut: 0,
  }

  it("searches on «Axtar» with the name and where the map is, lists what was found, and hands over the place pressed", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data: { results: [HIT] } }) })
    vi.stubGlobal("fetch", fetchMock)
    const picked: unknown[] = []
    await draw(createElement(LiveMapZoneSearch, { near: { latitude: 40.4093, longitude: 49.8671 }, onPick: (place) => { picked.push(place) }, onClose: () => {} }))
    await type(byTestId("live-map-zone-search-input"), "Sumqayıt")
    // Nothing is asked while typing: the map search behind it takes one request a second.
    expect(fetchMock).not.toHaveBeenCalled()
    await press(byTestId("live-map-zone-search-go"))
    const url = new URL(String(fetchMock.mock.calls[0][0]), "http://localhost")
    expect(url.pathname).toBe("/api/v1/mtm/locations/zones/boundaries")
    expect([url.searchParams.get("q"), url.searchParams.get("lang"), url.searchParams.get("lat"), url.searchParams.get("lng")]).toEqual(["Sumqayıt", "az", "40.409", "49.867"])
    expect(byTestId("live-map-zone-search-hit-0")?.textContent).toContain("dəniz kəsilib")
    await press(byTestId("live-map-zone-search-hit-0"))
    expect(picked).toEqual([HIT])
  })

  it("says so when nothing was found, when too many were asked, and when the search is down", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await draw(createElement(LiveMapZoneSearch, { near: null, onPick: () => {}, onClose: () => {} }))
    await type(byTestId("live-map-zone-search-input"), "Xyzabad")
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, data: { results: [] } }) })
    await press(byTestId("live-map-zone-search-go"))
    expect(byTestId("live-map-zone-search-none")?.textContent).toContain("tapılmadı")
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) })
    await press(byTestId("live-map-zone-search-go"))
    expect(byTestId("live-map-zone-search-failed")?.textContent).toBe("Çox axtarış oldu. Bir dəqiqə gözləyin.")
    fetchMock.mockRejectedValueOnce(new Error("offline"))
    await press(byTestId("live-map-zone-search-go"))
    expect(byTestId("live-map-zone-search-failed")?.textContent).toContain("alınmadı")
  })

  it("the card offers the search and «Formanı dəyiş» to whoever may change zones, and neither to a reader", async () => {
    const zone: LiveMapZone = { id: "z1", name: "Xəzər rayonu", color: "navy", kind: "POLYGON", outline: SQUARE }
    const reshaped: string[] = []
    const card = (canWrite: boolean) => createElement(LiveMapZonesCard, {
      zones: [zone], canWrite, unfolded: true, onUnfoldedChange: () => {}, gone: false, onGoneClose: () => {},
      formatArea: () => "1 km²", onChange: async () => null, onShowOnMap: () => {},
      onReshape: (picked: LiveMapZone) => { reshaped.push(picked.id) }, near: null, onPickPlace: () => {},
    })
    await draw(card(true))
    expect(byTestId("live-map-zones-card-find")?.textContent).toBe("Rayon və ya şəhər tap")
    await press(byTestId("live-map-zones-card-find"))
    expect(byTestId("live-map-zone-search")).not.toBeNull()
    await press(byTestId("live-map-zone-reshape-row-z1"))
    expect(reshaped).toEqual(["z1"])

    await draw(card(false))
    expect(byTestId("live-map-zones-card-find")).toBeNull()
    expect(byTestId("live-map-zone-reshape-row-z1")).toBeNull()
  })
})

/**
 * A place's official boundary made into a zone (src/lib/mtm/zone-land.ts).
 *
 * Owner, 2026-12-24, on Zeytun's map: Baku's districts, loaded as their
 * official outlines, reached far into the Caspian — «на море вышли границы» —
 * and of the islands that fell away when they were cut back: «они не нужны».
 *
 * The boundaries here are what OpenStreetMap's Nominatim answered for those
 * names on 2026-12-24 (fixtures/nominatim-*.json, public map data): the
 * sea is cut from the real outline, not from a square drawn for the test.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import * as clippingModule from "polygon-clipping"
import caspianSea from "@/lib/mtm/caspian-sea.json"
import { FOUND_ZONE_MAX_CORNERS, boundaryPolygons, landOutline, simplifyZoneOutline } from "@/lib/mtm/zone-land"
import { liveMapZoneRing, liveMapZoneRingProblem, type LiveMapZonePoint } from "@/lib/mtm/live-map-zones"
import { polygonAreaSquareMeters } from "@/lib/mtm/live-map-trails"

type Hit = { name: string; addresstype: string; geojson: unknown }
const hits = (file: string): Hit[] => JSON.parse(readFileSync(`src/__tests__/fixtures/${file}`, "utf8"))

const SEA = (caspianSea as number[][][]).map((ring) => [ring.map(([longitude, latitude]) => [longitude, latitude] as [number, number])])
const clipping = ((clippingModule as unknown as { default?: typeof clippingModule }).default ?? clippingModule)

/**
 * How much of a zone lies in the water, as a share of its area. Its corners on
 * the shore stand on the sea's own edge, so a corner-by-corner «in or out»
 * would be a coin toss; the overlap of the two areas is not.
 */
function shareInSea(outline: LiveMapZonePoint[]): number {
  const ring = liveMapZoneRing(outline)
  const wet = clipping.intersection([ring], ...SEA)
  const area = (polygons: number[][][][]) => polygons.reduce((sum, polygon) => sum + polygonAreaSquareMeters(polygon[0].map(([longitude, latitude]) => ({ latitude, longitude }))), 0)
  return area(wet) / polygonAreaSquareMeters(outline)
}

describe("an official boundary as a zone", () => {
  it("cuts Pirallahı's four thousand square kilometres of sea down to its land, a zone the server keeps", () => {
    const [pirallahi] = hits("nominatim-pirallahi-rayonu.json")
    const official = boundaryPolygons(pirallahi.geojson)!
    const officialArea = polygonAreaSquareMeters(official[0][0].map(([longitude, latitude]) => ({ latitude, longitude })))
    expect(officialArea / 1e6).toBeGreaterThan(3_000)

    const land = landOutline(pirallahi.geojson)!
    expect(land.cutAtSea).toBe(true)
    expect(land.areaSquareMeters / 1e6).toBeLessThan(100)
    expect(land.outline.length).toBeLessThanOrEqual(FOUND_ZONE_MAX_CORNERS)
    expect(liveMapZoneRingProblem(liveMapZoneRing(land.outline))).toBeNull()
    expect(shareInSea(land.outline)).toBeLessThan(0.01)
  })

  it("cuts Sumqayıt's county at the shore, and leaves Gəncə — far from any sea — as its boundary is", () => {
    const sumqayit = landOutline(hits("nominatim-sumqayit.json")[0].geojson)!
    expect(sumqayit.cutAtSea).toBe(true)
    expect(shareInSea(sumqayit.outline)).toBeLessThan(0.01)

    const gence = landOutline(hits("nominatim-gence.json")[0].geojson)!
    expect(gence.cutAtSea).toBe(false)
    expect(gence.piecesLeftOut).toBe(0)
    expect(gence.areaSquareMeters / 1e6).toBeGreaterThan(100)
    expect(liveMapZoneRingProblem(liveMapZoneRing(gence.outline))).toBeNull()
  })

  it("keeps one piece of a boundary in several — the largest — and says how many were left out", () => {
    const abseron = landOutline(hits("nominatim-abseron-rayonu.json")[0].geojson)!
    expect(abseron.piecesLeftOut).toBeGreaterThanOrEqual(1)
    expect(abseron.areaSquareMeters / 1e6).toBeGreaterThan(1_000)
    const lenkeran = landOutline(hits("nominatim-lenkeran-rayonu.json")[0].geojson)!
    expect(lenkeran.cutAtSea).toBe(true)
    expect(shareInSea(lenkeran.outline)).toBeLessThan(0.01)
  })

  it("is no zone for what is not a boundary: a point, a line, nonsense", () => {
    expect(landOutline({ type: "Point", coordinates: [49.8, 40.4] })).toBeNull()
    expect(landOutline({ type: "LineString", coordinates: [[49.8, 40.4], [49.9, 40.5]] })).toBeNull()
    expect(landOutline({ type: "Polygon", coordinates: [[[49.8, 40.4], ["x", 40.5]]] })).toBeNull()
    expect(landOutline(null)).toBeNull()
  })

  it("brings a long outline down to what a zone holds without the line crossing itself", () => {
    // A circle of a thousand corners around the middle of Gəncə.
    const many = Array.from({ length: 1_000 }, (_unused, index) => {
      const angle = (index / 1_000) * 2 * Math.PI
      return { latitude: 40.68 + 0.05 * Math.sin(angle), longitude: 46.36 + 0.07 * Math.cos(angle) }
    })
    const brought = simplifyZoneOutline(many)!
    expect(brought.length).toBeLessThanOrEqual(FOUND_ZONE_MAX_CORNERS)
    expect(liveMapZoneRingProblem(liveMapZoneRing(brought))).toBeNull()
    // The shape is kept: the area is within a percent of the thousand-cornered one.
    expect(Math.abs(polygonAreaSquareMeters(brought) - polygonAreaSquareMeters(many)) / polygonAreaSquareMeters(many)).toBeLessThan(0.01)
  })
})

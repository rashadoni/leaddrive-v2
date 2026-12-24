/**
 * «Formanı dəyiş»: a zone's corners moved, added and taken away, and the same
 * corners as text (src/lib/mtm/zone-shape-edit.ts). Owner, 2026-12-24:
 * «чтоб их можно было редактировать растягивая или же координатами».
 */
import { describe, expect, it } from "vitest"
import {
  clampRadius,
  edgeMiddle,
  insertCorner,
  metersBetween,
  moveCorner,
  outlineText,
  radiusHandle,
  readOutlineText,
  removeCorner,
  sameShape,
} from "@/lib/mtm/zone-shape-edit"
import { LIVE_MAP_ZONE_MAX_CORNERS, LIVE_MAP_ZONE_MAX_RADIUS_METERS, LIVE_MAP_ZONE_MIN_RADIUS_METERS } from "@/lib/mtm/live-map-zones"

const SQUARE = [
  { latitude: 40.4, longitude: 49.8 },
  { latitude: 40.4, longitude: 49.81 },
  { latitude: 40.41, longitude: 49.81 },
  { latitude: 40.41, longitude: 49.8 },
]

describe("corners on the map", () => {
  it("moves the corner that was dragged, and only that one", () => {
    const moved = moveCorner(SQUARE, 2, { latitude: 40.4123456789, longitude: 49.8155555555 })
    expect(moved[2]).toEqual({ latitude: 40.412346, longitude: 49.815556 })
    expect(moved.filter((_point, index) => index !== 2)).toEqual(SQUARE.filter((_point, index) => index !== 2))
  })

  it("pulls a new corner out of the middle of an edge, after the corner it starts from", () => {
    expect(edgeMiddle(SQUARE, 0)).toEqual({ latitude: 40.4, longitude: 49.805 })
    // The last edge closes the ring: its middle is between the last corner and the first.
    expect(edgeMiddle(SQUARE, 3)).toEqual({ latitude: 40.405, longitude: 49.8 })
    const added = insertCorner(SQUARE, 0, { latitude: 40.399, longitude: 49.805 })
    expect(added).toHaveLength(5)
    expect(added[1]).toEqual({ latitude: 40.399, longitude: 49.805 })
  })

  it("adds no corner past the most a zone may have, and takes none below three", () => {
    const full = Array.from({ length: LIVE_MAP_ZONE_MAX_CORNERS }, (_unused, index) => ({ latitude: 40 + index / 1000, longitude: 49 + (index % 2) / 1000 }))
    expect(insertCorner(full, 0, { latitude: 41, longitude: 50 })).toHaveLength(LIVE_MAP_ZONE_MAX_CORNERS)
    expect(removeCorner(SQUARE, 1)).toEqual([SQUARE[0], SQUARE[2], SQUARE[3]])
    expect(removeCorner(SQUARE.slice(0, 3), 0)).toHaveLength(3)
  })

  it("sets a circle's radius by its handle, inside what a zone allows", () => {
    const center = { latitude: 40.4, longitude: 49.85 }
    const handle = radiusHandle(center, 1_500)
    expect(Math.abs(metersBetween(center, handle) - 1_500)).toBeLessThan(5)
    expect(clampRadius(3)).toBe(LIVE_MAP_ZONE_MIN_RADIUS_METERS)
    expect(clampRadius(10_000_000)).toBe(LIVE_MAP_ZONE_MAX_RADIUS_METERS)
  })
})

describe("corners as text", () => {
  it("writes a corner on a line, latitude first, and reads it back the same", () => {
    const text = outlineText(SQUARE)
    expect(text.split("\n")[0]).toBe("40.4, 49.8")
    expect(readOutlineText(text)).toEqual({ outline: SQUARE })
  })

  it("reads the ways people paste coordinates: a semicolon, spaces, decimal commas, blank lines, a closing repeat", () => {
    const pasted = "40.4; 49.8\n\n40.4 49.81\n40,41; 49,81\n40.41, 49.8\n40.4, 49.8\n"
    expect(readOutlineText(pasted)).toEqual({ outline: SQUARE })
  })

  it("says which line is wrong rather than guessing", () => {
    expect(readOutlineText("40.4, 49.8\n40.4 49.81 7\n40.41, 49.81")).toEqual({ problem: { kind: "line", line: 2 } })
    expect(readOutlineText("40.4, 49.8\n140.4, 49.81\n40.41, 49.81")).toEqual({ problem: { kind: "range", line: 2 } })
    expect(readOutlineText("40.4, 49.8\n40.4, 49.81")).toEqual({ problem: { kind: "tooFew" } })
    expect(readOutlineText("abc")).toEqual({ problem: { kind: "line", line: 1 } })
  })

  it("tells a changed shape from the one that was there", () => {
    expect(sameShape({ kind: "POLYGON", outline: SQUARE }, { kind: "POLYGON", outline: [...SQUARE] })).toBe(true)
    expect(sameShape({ kind: "POLYGON", outline: SQUARE }, { kind: "POLYGON", outline: moveCorner(SQUARE, 0, { latitude: 40.39, longitude: 49.8 }) })).toBe(false)
    expect(sameShape({ kind: "CIRCLE", center: SQUARE[0], radiusMeters: 500 }, { kind: "CIRCLE", center: SQUARE[0], radiusMeters: 500.2 })).toBe(true)
  })
})

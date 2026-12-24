/**
 * A place's official boundary made into a zone the map can keep.
 *
 * Owner, 2026-12-24, on Zeytun's map, where the twelve districts of Baku had
 * been loaded as their official outlines: «на море вышли границы» — and,
 * after they were cut back to the shore, «они не нужны» of the islands that
 * fell away. An official boundary of a coastal district takes in its waters
 * (Pirallahı's covered four thousand square kilometres of the Caspian). A
 * zone is where people work, so the sea is cut off, and of what is left the
 * one largest piece of land is kept: a zone is one outline, and islands are
 * not where anybody is sent.
 *
 * The shore is OpenStreetMap's (© OpenStreetMap contributors, ODbL), the same
 * map the zones are drawn on: the Caspian off Azerbaijan, from Astara to
 * Yalama, as one outline of the water in caspian-sea.json (islands counted
 * as sea), simplified to about fifteen metres. scripts/mtm-caspian-sea.py
 * makes it again from a fresh coastline. A place away from that water is
 * kept as its boundary is.
 *
 * Pure: no network, no database. The search (zone-boundaries.ts) and the
 * tests share it.
 */
import * as clippingModule from "polygon-clipping"
import type { MultiPolygon, Polygon, Ring } from "polygon-clipping"
import caspianSea from "./caspian-sea.json"
import { polygonAreaSquareMeters } from "@/lib/mtm/live-map-trails"
import { LIVE_MAP_ZONE_MAX_CORNERS, liveMapZoneRing, liveMapZoneRingProblem, type LiveMapZonePoint } from "@/lib/mtm/live-map-zones"

// The package's types name its functions; what it exports at run time is one
// object of them as the default. Either way, the same four functions.
const polygonClipping = ((clippingModule as unknown as { default?: typeof clippingModule }).default ?? clippingModule)

/**
 * Corners a found boundary is brought down to. Below the most a zone may
 * have: whoever moves its corners afterwards has room to add a few.
 */
export const FOUND_ZONE_MAX_CORNERS = Math.min(180, LIVE_MAP_ZONE_MAX_CORNERS)

/** A piece of land under this is not a place anybody is sent (a pier, a sandbank). */
const SMALLEST_PIECE_SQUARE_METERS = 10_000

const SEA: Polygon[] = (caspianSea as number[][][]).map((ring) => [ring.map(([longitude, latitude]) => [longitude, latitude] as [number, number])])
const SEA_BOX = SEA.reduce(
  (box, polygon) => polygon[0].reduce((inner, [longitude, latitude]) => ({
    west: Math.min(inner.west, longitude), east: Math.max(inner.east, longitude),
    south: Math.min(inner.south, latitude), north: Math.max(inner.north, latitude),
  }), box),
  { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity },
)

export interface LandOutline {
  /** Every corner once, not closed: what the page and the zone's request take. */
  outline: LiveMapZonePoint[]
  areaSquareMeters: number
  /** The boundary reached into the sea, and that part was cut off. */
  cutAtSea: boolean
  /** Islands and other separate pieces of land that were left out. */
  piecesLeftOut: number
}

function isPair(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length >= 2
    && typeof value[0] === "number" && Number.isFinite(value[0]) && value[0] >= -180 && value[0] <= 180
    && typeof value[1] === "number" && Number.isFinite(value[1]) && value[1] >= -90 && value[1] <= 90
}

function ringOf(value: unknown): Ring | null {
  if (!Array.isArray(value) || value.length < 4) return null
  const ring: Ring = []
  for (const pair of value) {
    if (!isPair(pair)) return null
    ring.push([pair[0], pair[1]])
  }
  return ring
}

function polygonOf(value: unknown): Polygon | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const rings: Polygon = []
  for (const candidate of value) {
    const ring = ringOf(candidate)
    if (!ring) return null
    rings.push(ring)
  }
  return rings
}

/** A GeoJSON Polygon or MultiPolygon as polygons; anything else (a point, a line) is not a boundary. */
export function boundaryPolygons(geometry: unknown): Polygon[] | null {
  if (!geometry || typeof geometry !== "object") return null
  const { type, coordinates } = geometry as { type?: unknown; coordinates?: unknown }
  if (type === "Polygon") {
    const polygon = polygonOf(coordinates)
    return polygon ? [polygon] : null
  }
  if (type === "MultiPolygon" && Array.isArray(coordinates)) {
    const polygons: Polygon[] = []
    for (const candidate of coordinates) {
      const polygon = polygonOf(candidate)
      if (!polygon) return null
      polygons.push(polygon)
    }
    return polygons.length > 0 ? polygons : null
  }
  return null
}

function outlineOfRing(ring: Ring): LiveMapZonePoint[] {
  const points = ring.map(([longitude, latitude]) => ({ latitude, longitude }))
  const first = points[0]
  const last = points[points.length - 1]
  return first && last && first.latitude === last.latitude && first.longitude === last.longitude ? points.slice(0, -1) : points
}

function touchesSea(polygons: Polygon[]): boolean {
  return polygons.some((polygon) => polygon[0].some(([longitude, latitude]) => (
    longitude >= SEA_BOX.west && longitude <= SEA_BOX.east && latitude >= SEA_BOX.south && latitude <= SEA_BOX.north
  )))
}

/** Metres per degree where the outline lies: enough for areas and crossings, not for a survey. */
function metresPerDegree(points: readonly LiveMapZonePoint[]): { x: number; y: number } {
  const latitude = points.reduce((sum, point) => sum + point.latitude, 0) / Math.max(1, points.length)
  return { x: 111_320 * Math.cos((latitude * Math.PI) / 180), y: 110_540 }
}

type XY = readonly [number, number]

function cross(o: XY, a: XY, b: XY): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

/** Whether segments ab and cd cross or touch (shared ends excluded by the caller). */
function segmentsMeet(a: XY, b: XY, c: XY, d: XY): boolean {
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  const on = (p: XY, q: XY, r: XY) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1])
  return (d1 === 0 && on(c, d, a)) || (d2 === 0 && on(c, d, b)) || (d3 === 0 && on(a, b, c)) || (d4 === 0 && on(a, b, d))
}

/**
 * Visvalingam–Whyatt with a guard: the corner that matters least (the
 * smallest triangle with its two neighbours) goes first — unless the edge
 * that would replace it crosses another edge, then the next one goes. So
 * the line never crosses itself on the way down, and a coast keeps its shape
 * as long as corners are left. Null when no corner can go any more.
 */
function simplifyClosed(points: readonly LiveMapZonePoint[], maxCorners: number): LiveMapZonePoint[] | null {
  const scale = metresPerDegree(points)
  const xy: XY[] = points.map((point) => [point.longitude * scale.x, point.latitude * scale.y])
  const alive = points.map((_point, index) => index)
  const triangle = (at: number) => {
    const n = alive.length
    return Math.abs(cross(xy[alive[(at - 1 + n) % n]], xy[alive[at]], xy[alive[(at + 1) % n]])) / 2
  }
  const replacementCrosses = (at: number) => {
    const n = alive.length
    const prev = alive[(at - 1 + n) % n]
    const next = alive[(at + 1) % n]
    for (let edge = 0; edge < n; edge += 1) {
      const from = alive[edge]
      const to = alive[(edge + 1) % n]
      // The two edges that go with the corner, and the ones that share an end with the new edge, are not crossings.
      if (from === prev || to === prev || from === next || to === next) continue
      if (segmentsMeet(xy[prev], xy[next], xy[from], xy[to])) return true
    }
    return false
  }
  while (alive.length > maxCorners) {
    const order = alive.map((_index, at) => at).sort((left, right) => triangle(left) - triangle(right))
    const removable = order.find((at) => !replacementCrosses(at))
    if (removable === undefined) return null
    alive.splice(removable, 1)
  }
  return alive.map((index) => points[index])
}

function rounded(points: readonly LiveMapZonePoint[]): LiveMapZonePoint[] {
  const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000
  const out: LiveMapZonePoint[] = []
  for (const point of points) {
    const next = { latitude: round(point.latitude), longitude: round(point.longitude) }
    const previous = out[out.length - 1]
    if (previous && previous.latitude === next.latitude && previous.longitude === next.longitude) continue
    out.push(next)
  }
  return out
}

/**
 * An outline brought down to at most `maxCorners` corners that the server will
 * keep: the smallest tolerance that gets there without the line crossing
 * itself. Null when no tolerance does (a sliver).
 */
export function simplifyZoneOutline(points: readonly LiveMapZonePoint[], maxCorners = FOUND_ZONE_MAX_CORNERS): LiveMapZonePoint[] | null {
  const start = rounded(points)
  if (start.length < 3) return null
  const brought = start.length <= maxCorners ? start : simplifyClosed(start, maxCorners)
  if (!brought) return null
  return liveMapZoneRingProblem(liveMapZoneRing(brought)) === null ? brought : null
}

/**
 * The land of a boundary as one zone: the sea cut off, the largest piece kept,
 * the line brought down to what a zone holds. Null when nothing of it is land
 * enough to be a zone.
 */
export function landOutline(geometry: unknown): LandOutline | null {
  const polygons = boundaryPolygons(geometry)
  if (!polygons) return null
  let pieces: MultiPolygon = polygons
  let cutAtSea = false
  if (touchesSea(polygons)) {
    try {
      const before = polygonClipping.union(polygons[0], ...polygons.slice(1))
      const after = polygonClipping.difference(before, ...SEA)
      const area = (multi: MultiPolygon) => multi.reduce((sum, polygon) => sum + polygonAreaSquareMeters(outlineOfRing(polygon[0])), 0)
      cutAtSea = area(after) < area(before) * 0.995
      pieces = after
    } catch (error) {
      // A boundary the clipper cannot read is kept as it is rather than lost.
      console.warn("[MTM/zone-land] sea cut failed", error instanceof Error ? error.message : "unknown")
    }
  }
  const land = pieces
    .map((polygon) => outlineOfRing(polygon[0]))
    .map((outline) => ({ outline, area: polygonAreaSquareMeters(outline) }))
    .filter((piece) => piece.outline.length >= 3 && piece.area >= SMALLEST_PIECE_SQUARE_METERS)
    .sort((left, right) => right.area - left.area)
  const largest = land[0]
  if (!largest) return null
  const outline = simplifyZoneOutline(largest.outline)
  if (!outline) return null
  return {
    outline,
    areaSquareMeters: Math.round(polygonAreaSquareMeters(outline)),
    cutAtSea,
    piecesLeftOut: land.length - 1,
  }
}

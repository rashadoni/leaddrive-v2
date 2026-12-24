/**
 * «Formanı dəyiş» — a zone's shape changed after it was drawn.
 *
 * Owner, 2026-12-24: «чтоб их можно было редактировать растягивая или же
 * координатами». Until then a zone's shape could not be changed at all (the
 * note on LiveMapZoneChange said: remove it and outline it again), and a
 * district loaded from its official boundary could only be taken whole.
 *
 * Two ways onto the same draft, which the page holds until «Сохранить»:
 *
 *   - on the map: a corner is dragged; the small point in the middle of an
 *     edge is dragged out into a new corner; a corner pressed and then «Sil»
 *     goes. A circle: its centre is dragged, the handle on its edge sets the
 *     radius;
 *   - in words: every corner on a line, «latitude, longitude» — the order a
 *     person reads off any map — copied out, changed, put back.
 *
 * Pure: the page, the map and the tests share it, so the corners the map
 * drags are the corners the text shows.
 */
import {
  LIVE_MAP_ZONE_MAX_CORNERS,
  LIVE_MAP_ZONE_MAX_RADIUS_METERS,
  LIVE_MAP_ZONE_MIN_CORNERS,
  LIVE_MAP_ZONE_MIN_RADIUS_METERS,
  type LiveMapZonePoint,
  type LiveMapZoneShape,
} from "@/lib/mtm/live-map-zones"

function rounded(point: LiveMapZonePoint): LiveMapZonePoint {
  const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000
  return { latitude: round(point.latitude), longitude: round(point.longitude) }
}

export function moveCorner(outline: readonly LiveMapZonePoint[], index: number, to: LiveMapZonePoint): LiveMapZonePoint[] {
  if (index < 0 || index >= outline.length) return [...outline]
  return outline.map((point, at) => (at === index ? rounded(to) : point))
}

/** A new corner after `afterIndex` (on the edge to the next one); none past the most a zone may have. */
export function insertCorner(outline: readonly LiveMapZonePoint[], afterIndex: number, point: LiveMapZonePoint): LiveMapZonePoint[] {
  if (outline.length >= LIVE_MAP_ZONE_MAX_CORNERS || afterIndex < 0 || afterIndex >= outline.length) return [...outline]
  return [...outline.slice(0, afterIndex + 1), rounded(point), ...outline.slice(afterIndex + 1)]
}

/** A corner gone; an outline is never left with fewer than it takes to enclose anything. */
export function removeCorner(outline: readonly LiveMapZonePoint[], index: number): LiveMapZonePoint[] {
  if (outline.length <= LIVE_MAP_ZONE_MIN_CORNERS || index < 0 || index >= outline.length) return [...outline]
  return outline.filter((_point, at) => at !== index)
}

/** The point halfway along the edge from corner `index` to the next — where a new corner is pulled out. */
export function edgeMiddle(outline: readonly LiveMapZonePoint[], index: number): LiveMapZonePoint {
  const from = outline[index]
  const to = outline[(index + 1) % outline.length]
  return { latitude: (from.latitude + to.latitude) / 2, longitude: (from.longitude + to.longitude) / 2 }
}

/** Metres from one point to another (haversine): the radius handle's distance from the centre. */
export function metersBetween(a: LiveMapZonePoint, b: LiveMapZonePoint): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180
  const dLat = radians(b.latitude - a.latitude)
  const dLon = radians(b.longitude - a.longitude)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2
  return 6_371_000 * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The point due east of the centre at the radius: where the circle's handle stands. */
export function radiusHandle(center: LiveMapZonePoint, radiusMeters: number): LiveMapZonePoint {
  const metresPerDegree = 111_320 * Math.cos((center.latitude * Math.PI) / 180)
  return { latitude: center.latitude, longitude: center.longitude + radiusMeters / Math.max(1, metresPerDegree) }
}

export function clampRadius(meters: number): number {
  return Math.round(Math.min(LIVE_MAP_ZONE_MAX_RADIUS_METERS, Math.max(LIVE_MAP_ZONE_MIN_RADIUS_METERS, meters)))
}

/** The outline as text: a corner on each line, «latitude, longitude». */
export function outlineText(outline: readonly LiveMapZonePoint[]): string {
  return outline.map((point) => `${point.latitude}, ${point.longitude}`).join("\n")
}

/**
 * Why the text is not an outline: a line that is not two numbers (`line`,
 * counted from 1), a number off the globe, too few or too many corners.
 */
export type OutlineTextProblem =
  | { kind: "line"; line: number }
  | { kind: "range"; line: number }
  | { kind: "tooFew" }
  | { kind: "tooMany" }

/**
 * The text read back. A line is «40.4093, 49.8671» — a comma, a semicolon or
 * spaces between the two numbers; a decimal comma is read when the two numbers
 * are apart by a semicolon or a space («40,4093; 49,8671»). Blank lines are
 * skipped. The last corner repeated as the first (a closed ring pasted from
 * elsewhere) counts once.
 */
export function readOutlineText(text: string): { outline: LiveMapZonePoint[] } | { problem: OutlineTextProblem } {
  const outline: LiveMapZonePoint[] = []
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (!line) continue
    let parts: string[]
    if (line.includes(";")) parts = line.split(";")
    else if (/^\s*-?\d+(?:[.,]\d+)?\s+-?\d+(?:[.,]\d+)?\s*$/.test(line)) parts = line.split(/\s+/)
    else parts = line.split(",")
    if (parts.length !== 2) return { problem: { kind: "line", line: index + 1 } }
    const [latitude, longitude] = parts.map((part) => Number(part.trim().replace(",", ".")))
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || parts.some((part) => part.trim() === "")) {
      return { problem: { kind: "line", line: index + 1 } }
    }
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return { problem: { kind: "range", line: index + 1 } }
    outline.push(rounded({ latitude, longitude }))
  }
  const first = outline[0]
  const last = outline[outline.length - 1]
  if (outline.length > 1 && first.latitude === last.latitude && first.longitude === last.longitude) outline.pop()
  if (outline.length < LIVE_MAP_ZONE_MIN_CORNERS) return { problem: { kind: "tooFew" } }
  if (outline.length > LIVE_MAP_ZONE_MAX_CORNERS) return { problem: { kind: "tooMany" } }
  return { outline }
}

/** Whether two drafts are the same shape: «Сохранить» waits until something has changed. */
export function sameShape(left: LiveMapZoneShape, right: LiveMapZoneShape): boolean {
  if (left.kind === "CIRCLE" && right.kind === "CIRCLE") {
    return left.center.latitude === right.center.latitude && left.center.longitude === right.center.longitude
      && Math.round(left.radiusMeters) === Math.round(right.radiusMeters)
  }
  if (left.kind === "POLYGON" && right.kind === "POLYGON") {
    return left.outline.length === right.outline.length && left.outline.every((point, index) => (
      point.latitude === right.outline[index].latitude && point.longitude === right.outline[index].longitude
    ))
  }
  return false
}

import { RACK, placeKey, shelfHeightsMm, versionSizes, type VersionPlace, type VersionShelf } from "@/lib/mtm/planogram/shelf"

/**
 * The planogram laid over a photo by the four corners of the shelf: where each
 * product has to be on the picture. No recognition — geometry only. Points are
 * shares of the picture (0..1), so a frame fits any size of the same photo.
 */

export type Point = [number, number]
export type PhotoFrame = {
  /** Top left, top right, bottom right, bottom left of the shelf's opening. */
  corners: [Point, Point, Point, Point]
  /** Bottom edge of every shelf but the last, as a share of the rack's height. */
  lines: number[]
}

export const START_CORNERS: PhotoFrame["corners"] = [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]]

/** Maps a point of the flat rack (0..1 both ways) onto the photo. */
export function project(corners: PhotoFrame["corners"]): (u: number, v: number) => Point {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners
  const a1 = x1 - x2, a2 = x3 - x2, a3 = x0 - x1 + x2 - x3
  const b1 = y1 - y2, b2 = y3 - y2, b3 = y0 - y1 + y2 - y3
  const det = a1 * b2 - a2 * b1
  const g = det ? (a3 * b2 - a2 * b3) / det : 0
  const h = det ? (a1 * b3 - a3 * b1) / det : 0
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3
  return (u, v) => {
    const w = g * u + h * v + 1
    return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w]
  }
}

/** The inverse, for dragging a shelf line: how far down the rack a photo point is. */
export function rackHeightAt(corners: PhotoFrame["corners"], point: Point): number {
  const at = project(corners)
  let low = 0, high = 1
  // Down the rack's left edge the photo's y only grows, so halving finds it.
  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2
    const [x, y] = at(0, middle), [x2, y2] = at(1, middle)
    const edge = x2 === x ? y : y + ((point[0] - x) * (y2 - y)) / (x2 - x)
    if (edge < point[1]) low = middle
    else high = middle
  }
  return (low + high) / 2
}

/** Four corners that go round without crossing: anything else lays cells inside out. */
export function convexCorners(corners: readonly Point[]): boolean {
  if (corners.length !== 4) return false
  return corners.every((point, index) => {
    const next = corners[(index + 1) % 4], after = corners[(index + 2) % 4]
    return (next[0] - point[0]) * (after[1] - next[1]) - (next[1] - point[1]) * (after[0] - next[0]) > 0.0005
  })
}

export function readPhotoFrame(value: unknown, shelfCount: number): PhotoFrame | null {
  const raw = value as Partial<PhotoFrame> | null
  if (!raw || !Array.isArray(raw.corners) || !Array.isArray(raw.lines) || raw.lines.length !== shelfCount - 1) return null
  const point = (item: unknown): item is Point => Array.isArray(item) && item.length === 2 && item.every((n) => Number.isFinite(n) && n >= -0.5 && n <= 1.5)
  if (!raw.corners.every(point) || !convexCorners(raw.corners)) return null
  let previous = 0
  for (const line of raw.lines) {
    if (!Number.isFinite(line) || line <= previous || line >= 1) return null
    previous = line
  }
  return { corners: raw.corners as PhotoFrame["corners"], lines: [...raw.lines] }
}

/** Shelf lines as the drawing has them — the start until somebody sets this rack's own. */
export function drawnLines(shelves: readonly VersionShelf[]): number[] {
  const heights = shelfHeightsMm(shelves, versionSizes(shelves))
  const total = heights.reduce((sum, height) => sum + height, 0)
  let y = 0
  return heights.slice(0, -1).map((height) => (y += height) / total)
}

export type PhotoCell = { key: string; place: VersionPlace; corners: [Point, Point, Point, Point] }

export function photoCells(shelves: readonly VersionShelf[], widthMm: number, frame: PhotoFrame): PhotoCell[] {
  const at = project(frame.corners)
  const heights = shelfHeightsMm(shelves, versionSizes(shelves))
  return shelves.flatMap((shelf, s) => {
    const top = s ? frame.lines[s - 1] : 0
    const bottom = s < frame.lines.length ? frame.lines[s] : 1
    const space = bottom - top
    const floor = bottom - (space * RACK.boardMm) / heights[s]
    let x = 0
    return shelf.items.map((place, i) => {
      const left = x / widthMm
      x += place.widthMm * place.facings
      const right = Math.min(1, x / widthMm)
      const ceiling = Math.max(top + space * 0.02, floor - (space * (place.heightMm + 8)) / heights[s])
      return {
        key: placeKey(s, i),
        place,
        corners: [at(left, ceiling), at(right, ceiling), at(right, floor), at(left, floor)] as PhotoCell["corners"],
      }
    })
  })
}

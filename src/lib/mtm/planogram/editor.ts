import {
  PLANOGRAM_LIMITS as L,
  freeWidthMm,
  packMisfit,
  type PackMisfit,
  type Shelf,
  type Sizes,
} from "@/lib/mtm/planogram/shelf"

/**
 * What the shelf editor can do to a draft. Each step either gives the new
 * draft or says why it cannot be done; a refused step changes nothing.
 * Pure — src/__tests__/lib-mtm-planogram-shelf.test.ts.
 */

export type Draft = { widthMm: number; depthMm?: number | null; shelves: Shelf[] }
/** Shelf and place, both from 0. */
export type Place = readonly [number, number]

export type StepProblem =
  | { code: "NO_ROOM"; missingMm: number }
  | { code: "TOO_NARROW" }
  | { code: "SHELF_NOT_EMPTY"; shelf: number }
  | { code: "LIMIT" }
  | (PackMisfit & { productId: string; shelf: number })

export type Step = { ok: true; draft: Draft; selected: Place | null } | { ok: false; problem: StepProblem }

const copy = (draft: Draft): Draft => ({
  ...draft,
  shelves: draft.shelves.map((shelf) => ({ ...shelf, items: shelf.items.map((item) => ({ ...item })) })),
})

function done(draft: Draft, sizes: Sizes, shelf: number, selected: Place | null): Step {
  const put = selected ? draft.shelves[selected[0]].items[selected[1]] : null
  const misfit = put && packMisfit(sizes[put.productId], draft.shelves[shelf], draft.depthMm ?? null)
  if (misfit) return { ok: false, problem: { ...misfit, productId: put.productId, shelf } }
  const free = freeWidthMm(draft.shelves[shelf], draft.widthMm, sizes)
  if (free < 0) return { ok: false, problem: { code: "NO_ROOM", missingMm: -free } }
  const items = draft.shelves[shelf].items
  if (items.length > L.maxPlacesPerShelf || items.some((item) => item.facings > L.maxFacings)) {
    return { ok: false, problem: { code: "LIMIT" } }
  }
  return { ok: true, draft, selected }
}

/**
 * One pack more. Without a place: the shelf that already has the product, then
 * the chosen shelf, then the first one with room. One product stands once on a
 * shelf, so a second pack of it widens its place.
 */
export function addPack(draft: Draft, sizes: Sizes, productId: string, at: Place | null, chosenShelf: number | null = null): Step {
  const width = sizes[productId]?.widthMm ?? 0
  const misfit = (shelf: Shelf) => packMisfit(sizes[productId], shelf, draft.depthMm ?? null)
  const room = (shelf: Shelf) => !misfit(shelf) && freeWidthMm(shelf, draft.widthMm, sizes) >= width
  let shelf = at?.[0] ?? -1
  if (!at) {
    shelf = draft.shelves.findIndex((row) => room(row) && row.items.some((item) => item.productId === productId))
    if (shelf < 0 && chosenShelf !== null && draft.shelves[chosenShelf] && room(draft.shelves[chosenShelf])) shelf = chosenShelf
    if (shelf < 0) shelf = draft.shelves.findIndex(room)
    if (shelf < 0) {
      const stands = draft.shelves.filter((row) => !misfit(row))
      if (!stands.length) {
        // The shelf that comes nearest: what is missing there is the least he has to change.
        const nearest = draft.shelves.map((row, index) => ({ ...misfit(row)!, productId, shelf: index })).sort((a, b) => a.missingMm - b.missingMm)[0]
        return { ok: false, problem: nearest }
      }
      const best = Math.max(...stands.map((row) => freeWidthMm(row, draft.widthMm, sizes)))
      return { ok: false, problem: { code: "NO_ROOM", missingMm: width - best } }
    }
  }
  const next = copy(draft)
  const items = next.shelves[shelf].items
  const same = items.findIndex((item) => item.productId === productId)
  if (same >= 0) {
    items[same].facings += 1
    return done(next, sizes, shelf, [shelf, same])
  }
  const place = at ? Math.min(at[1], items.length) : items.length
  items.splice(place, 0, { productId, facings: 1 })
  return done(next, sizes, shelf, [shelf, place])
}

export function setFacings(draft: Draft, sizes: Sizes, [shelf, place]: Place, facings: number): Step {
  if (facings < 1) return { ok: false, problem: { code: "LIMIT" } }
  const next = copy(draft)
  const fewer = facings < next.shelves[shelf].items[place].facings
  next.shelves[shelf].items[place].facings = facings
  // Taking packs off always helps, also on a shelf a product's new size overfilled.
  return fewer ? { ok: true, draft: next, selected: [shelf, place] } : done(next, sizes, shelf, [shelf, place])
}

/** Dragged before place `to`; onto a shelf that has the product already, the two become one. */
export function movePack(draft: Draft, sizes: Sizes, from: Place, to: Place): Step {
  const next = copy(draft)
  const [moved] = next.shelves[from[0]].items.splice(from[1], 1)
  const items = next.shelves[to[0]].items
  const same = items.findIndex((item) => item.productId === moved.productId)
  if (same >= 0) {
    items[same].facings += moved.facings
    return done(next, sizes, to[0], [to[0], same])
  }
  const place = Math.min(to[0] === from[0] && to[1] > from[1] ? to[1] - 1 : to[1], items.length)
  items.splice(place, 0, moved)
  return done(next, sizes, to[0], [to[0], place])
}

/** One place left or right on the same shelf. */
export function shiftPack(draft: Draft, [shelf, place]: Place, by: -1 | 1): Step {
  const next = copy(draft)
  const items = next.shelves[shelf].items
  const target = place + by
  if (target < 0 || target >= items.length) return { ok: true, draft, selected: [shelf, place] }
  ;[items[place], items[target]] = [items[target], items[place]]
  return { ok: true, draft: next, selected: [shelf, target] }
}

export function removePack(draft: Draft, [shelf, place]: Place): Step {
  const next = copy(draft)
  next.shelves[shelf].items.splice(place, 1)
  return { ok: true, draft: next, selected: null }
}

export function setWidth(draft: Draft, sizes: Sizes, widthMm: number): Step {
  if (!Number.isInteger(widthMm) || widthMm > L.maxWidthMm) return { ok: false, problem: { code: "LIMIT" } }
  if (widthMm < L.minWidthMm || draft.shelves.some((shelf) => freeWidthMm(shelf, widthMm, sizes) < 0)) {
    return { ok: false, problem: { code: "TOO_NARROW" } }
  }
  return { ok: true, draft: { ...copy(draft), widthMm }, selected: null }
}

/** Depth of every shelf; one pack deeper than it would hang over the edge. */
export function setDepth(draft: Draft, sizes: Sizes, depthMm: number): Step {
  if (!Number.isInteger(depthMm) || depthMm < L.minDepthMm || depthMm > L.maxDepthMm) return { ok: false, problem: { code: "LIMIT" } }
  return refit({ ...copy(draft), depthMm }, sizes, "TOO_DEEP")
}

/** Clear height over one shelf; null — as high as its packs ask. */
export function setShelfHeight(draft: Draft, sizes: Sizes, shelf: number, heightMm: number | null): Step {
  if (heightMm !== null && (!Number.isInteger(heightMm) || heightMm < L.minShelfHeightMm || heightMm > L.maxShelfHeightMm)) return { ok: false, problem: { code: "LIMIT" } }
  const next = copy(draft)
  next.shelves[shelf].heightMm = heightMm
  return refit(next, sizes, "TOO_TALL")
}

function refit(next: Draft, sizes: Sizes, code: PackMisfit["code"]): Step {
  for (const [shelf, row] of next.shelves.entries()) {
    for (const { productId } of row.items) {
      const misfit = packMisfit(sizes[productId], row, next.depthMm ?? null)
      if (misfit?.code === code) return { ok: false, problem: { ...misfit, productId, shelf } }
    }
  }
  return { ok: true, draft: next, selected: null }
}

/** Shelves are added and taken away at the bottom; one with packs on it stays. */
export function setShelfCount(draft: Draft, count: number): Step {
  if (count < 1 || count > L.maxShelves) return { ok: false, problem: { code: "LIMIT" } }
  const next = copy(draft)
  while (next.shelves.length < count) next.shelves.push({ ...next.shelves.at(-1), items: [] })
  while (next.shelves.length > count) {
    if (next.shelves[next.shelves.length - 1].items.length) {
      return { ok: false, problem: { code: "SHELF_NOT_EMPTY", shelf: next.shelves.length - 1 } }
    }
    next.shelves.pop()
  }
  return { ok: true, draft: next, selected: null }
}

/** The place a pack dropped at `xMm` of a shelf lands before. */
export function dropPlace(shelf: Shelf, sizes: Sizes, xMm: number): number {
  let left = 0
  for (const [index, item] of shelf.items.entries()) {
    const width = (sizes[item.productId]?.widthMm ?? 0) * item.facings
    if (xMm < left + width / 2) return index
    left += width
  }
  return shelf.items.length
}

/** The planogram's arithmetic: what fits, what an edit does, the score, the frame on a photo. */
import { describe, expect, it } from "vitest"
import { addPack, dropPlace, movePack, removePack, setFacings, setShelfCount, setWidth, shiftPack, type Draft } from "@/lib/mtm/planogram/editor"
import { START_CORNERS, convexCorners, drawnLines, photoCells, project, rackHeightAt, readPhotoFrame } from "@/lib/mtm/planogram/photo-frame"
import { freeWidthMm, layoutKey, layoutProblem, newMark, percentOf, readMarks, readShelves, scoreOf, shelfHeightsMm, type VersionShelf } from "@/lib/mtm/planogram/shelf"

const sizes = { soap: { widthMm: 60, heightMm: 170 }, cream: { widthMm: 45, heightMm: 120 }, wipes: { widthMm: 150, heightMm: 90 } }
const draft = (): Draft => ({
  widthMm: 300,
  shelves: [{ items: [{ productId: "soap", facings: 2 }, { productId: "cream", facings: 2 }] }, { items: [] }],
})

describe("what fits on a shelf", () => {
  it("counts the room left in millimetres and refuses what does not fit", () => {
    expect(freeWidthMm(draft().shelves[0], 300, sizes)).toBe(90)
    expect(layoutProblem(300, draft().shelves, sizes, true)).toBeNull()
    expect(layoutProblem(200, draft().shelves, sizes)).toEqual({ code: "NO_ROOM", shelf: 0, missingMm: 10 })
    expect(layoutProblem(300, [{ items: [{ productId: "gone", facings: 1 }] }], sizes)).toEqual({ code: "UNKNOWN_PRODUCT", productId: "gone" })
    expect(layoutProblem(300, [{ items: [] }], sizes)).toBeNull()
    expect(layoutProblem(300, [{ items: [] }], sizes, true)).toEqual({ code: "EMPTY" })
    expect(layoutProblem(300, [{ items: [{ productId: "soap", facings: 1.5 }] }], sizes)).toEqual({ code: "SIZE" })
  })

  it("draws a shelf as high as its tallest pack and never flatter than an empty one", () => {
    expect(shelfHeightsMm(draft().shelves, sizes)).toEqual([170 + 24 + 18, 112 + 18])
  })

  it("reads what the table holds, dropping what is not a place", () => {
    expect(readShelves([{ items: [{ productId: "a", facings: 2 }, { productId: "b", facings: 0 }, null] }, {}])).toEqual([{ items: [{ productId: "a", facings: 2 }] }, { items: [] }])
    expect(readShelves("x")).toEqual([])
    expect(layoutKey(300, draft().shelves)).not.toBe(layoutKey(350, draft().shelves))
  })
})

describe("an edit", () => {
  it("puts a pack beside its own kind first, then on the chosen shelf, then where there is room", () => {
    const own = addPack(draft(), sizes, "soap", null, 1)
    expect(own.ok && [own.draft.shelves[0].items[0].facings, own.selected]).toEqual([3, [0, 0]])
    const chosen = addPack({ widthMm: 300, shelves: [{ items: [] }, { items: [] }] }, sizes, "cream", null, 1)
    expect(chosen.ok && chosen.selected).toEqual([1, 0])
    const second = addPack(draft(), sizes, "wipes", null)
    expect(second.ok && second.selected).toEqual([1, 0])
  })

  it("says how many millimetres are missing and leaves the draft as it was", () => {
    const before = draft()
    expect(addPack(before, sizes, "wipes", [0, 0])).toEqual({ ok: false, problem: { code: "NO_ROOM", missingMm: 60 } })
    expect(setFacings(before, sizes, [0, 0], 4)).toEqual({ ok: false, problem: { code: "NO_ROOM", missingMm: 30 } })
    expect(before).toEqual(draft())
  })

  it("moves within a shelf, across shelves, and joins the same product", () => {
    const within = movePack(draft(), sizes, [0, 0], [0, 2])
    expect(within.ok && within.draft.shelves[0].items.map((item) => item.productId)).toEqual(["cream", "soap"])
    const same = movePack(draft(), sizes, [0, 0], [0, 1])
    expect(same.ok && same.draft).toEqual(draft())
    const two: Draft = { widthMm: 300, shelves: [{ items: [{ productId: "soap", facings: 2 }] }, { items: [{ productId: "soap", facings: 1 }] }] }
    const joined = movePack(two, sizes, [0, 0], [1, 0])
    expect(joined.ok && joined.draft.shelves).toEqual([{ items: [] }, { items: [{ productId: "soap", facings: 3 }] }])
    const shifted = shiftPack(draft(), [0, 0], 1)
    expect(shifted.ok && shifted.selected).toEqual([0, 1])
    const removed = removePack(draft(), [0, 0])
    expect(removed.ok && removed.draft.shelves[0].items).toHaveLength(1)
  })

  it("does not narrow past the packs or drop a shelf that has some", () => {
    expect(setWidth(draft(), sizes, 200)).toEqual({ ok: false, problem: { code: "TOO_NARROW" } })
    expect(setWidth(draft(), sizes, 250).ok).toBe(true)
    const one = setShelfCount(draft(), 1)
    expect(one.ok && one.draft.shelves).toHaveLength(1)
    expect(setShelfCount({ widthMm: 300, shelves: [...draft().shelves].reverse() }, 1)).toEqual({ ok: false, problem: { code: "SHELF_NOT_EMPTY", shelf: 1 } })
  })

  it("drops before the product whose middle is still ahead", () => {
    const shelf = draft().shelves[0]
    expect([10, 70, 160, 170, 290].map((x) => dropPlace(shelf, sizes, x))).toEqual([0, 1, 1, 2, 2])
  })
})

describe("the score of a photo", () => {
  const shelves = draft().shelves
  it("counts packs in their place, not products", () => {
    expect(scoreOf(shelves, {})).toEqual({ expected: 4, present: 4, percent: 100 })
    expect(scoreOf(shelves, { "0:0": { type: "MISSING", present: 0 }, "0:1": { type: "FEW", present: 1 } })).toEqual({ expected: 4, present: 1, percent: 25 })
    expect(percentOf(299, 300)).toBe(99)
  })
  it("takes only marks that can be true of this shelf", () => {
    expect(readMarks({ "0:0": { type: "FEW", present: 1 } }, shelves)).toEqual({ "0:0": { type: "FEW", present: 1 } })
    for (const bad of [{ "0:9": newMark("MISSING", 2) }, { "0:0": { type: "FEW", present: 2 } }, { "0:0": { type: "MISSING", present: 1 } }, { "0:0": { type: "FEW", present: 0 } }, { "0:0": { type: "GONE", present: 0 } }, [], null]) {
      expect(readMarks(bad, shelves)).toBeNull()
    }
    expect([newMark("OTHER", 1), newMark("FEW", 3), newMark("MISSING", 3)].map((mark) => mark.present)).toEqual([0, 2, 0])
  })
})

describe("the planogram over a photo", () => {
  const shelves: VersionShelf[] = draft().shelves.map((shelf) => ({
    items: shelf.items.map((item) => ({ ...item, ...sizes[item.productId as "soap"], name: item.productId, barcode: null, imageId: null })),
  }))
  it("puts the rack's corners on the photo's, and finds a height back", () => {
    const corners: [[number, number], [number, number], [number, number], [number, number]] = [[0.1, 0.2], [0.9, 0.1], [0.85, 0.95], [0.15, 0.85]]
    const at = project(corners)
    ;[[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], index) => {
      at(u, v).forEach((value, axis) => expect(value).toBeCloseTo(corners[index][axis], 9))
    })
    expect(rackHeightAt(corners, at(0.5, 0.37))).toBeCloseTo(0.37, 4)
  })
  it("gives every place a cell inside the frame, left to right", () => {
    const frame = { corners: START_CORNERS, lines: drawnLines(shelves) }
    const cells = photoCells(shelves, 300, frame)
    expect(cells.map((cell) => cell.key)).toEqual(["0:0", "0:1"])
    expect(cells[0].corners[1][0]).toBeCloseTo(cells[1].corners[0][0], 9)
    expect(cells[0].corners[2][1]).toBeLessThan(0.08 + 0.84 * frame.lines[0])
  })
  it("refuses a frame that is crossed or whose lines are out of order", () => {
    expect(readPhotoFrame({ corners: START_CORNERS, lines: [0.4] }, 2)).not.toBeNull()
    expect(readPhotoFrame({ corners: START_CORNERS, lines: [] }, 2)).toBeNull()
    expect(readPhotoFrame({ corners: START_CORNERS, lines: [0.6, 0.4] }, 3)).toBeNull()
    expect(convexCorners([START_CORNERS[1], START_CORNERS[0], START_CORNERS[2], START_CORNERS[3]])).toBe(false)
  })
})

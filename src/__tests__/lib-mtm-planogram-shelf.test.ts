/** The planogram's arithmetic: what fits, what an edit does, the score, the frame on a photo. */
import { describe, expect, it } from "vitest"
import { addPack, dropPlace, movePack, removePack, setDepth, setFacings, setShelfCount, setShelfHeight, setWidth, shiftPack, type Draft } from "@/lib/mtm/planogram/editor"
import { autoLayout, shelvesByEye, type AutoProduct } from "@/lib/mtm/planogram/auto-layout"
import { START_CORNERS, convexCorners, drawnLines, photoCells, project, rackHeightAt, readPhotoFrame } from "@/lib/mtm/planogram/photo-frame"
import { freeWidthMm, fullShelf, layoutKey, layoutProblem, newMark, ownShare, packsDeep, percentOf, readMarks, readShelves, scoreOf, shelfHeightsMm, type VersionShelf } from "@/lib/mtm/planogram/shelf"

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

describe("the height and the depth of a shelf", () => {
  const deep = { soap: { widthMm: 60, heightMm: 170, depthMm: 70 }, cream: { widthMm: 45, heightMm: 120, depthMm: null }, tall: { widthMm: 80, heightMm: 320, depthMm: 80 } }
  const rack = (): Draft => ({ widthMm: 300, depthMm: 300, shelves: [{ heightMm: 200, items: [{ productId: "soap", facings: 2 }] }, { heightMm: 350, items: [] }] })

  it("does not stand a tall pack on a low shelf, and finds the one it fits", () => {
    expect(addPack(rack(), deep, "tall", [0, 0])).toEqual({ ok: false, problem: { code: "TOO_TALL", missingMm: 120, productId: "tall", shelf: 0 } })
    const found = addPack(rack(), deep, "tall", null)
    expect(found.ok && found.selected).toEqual([1, 0])
    const low: Draft = { ...rack(), shelves: [{ heightMm: 200, items: [] }, { heightMm: 300, items: [] }] }
    expect(addPack(low, deep, "tall", null)).toEqual({ ok: false, problem: { code: "TOO_TALL", missingMm: 20, productId: "tall", shelf: 1 } })
    const both = addPack(rack(), deep, "tall", null)
    expect(both.ok && movePack(both.draft, deep, [1, 0], [0, 0])).toMatchObject({ ok: false, problem: { code: "TOO_TALL" } })
  })
  it("does not lower or narrow a shelf under what stands on it", () => {
    expect(setShelfHeight(rack(), deep, 0, 160)).toEqual({ ok: false, problem: { code: "TOO_TALL", missingMm: 10, productId: "soap", shelf: 0 } })
    const open = setShelfHeight(rack(), deep, 0, null)
    expect(open.ok && addPack(open.draft, deep, "tall", [0, 0]).ok).toBe(true)
    expect(setDepth({ ...rack(), shelves: [{ items: [{ productId: "tall", facings: 1 }] }] }, { tall: { ...deep.tall, depthMm: 400 } }, 350)).toMatchObject({ ok: false, problem: { code: "TOO_DEEP", missingMm: 50 } })
    const added = setShelfCount(rack(), 3)
    expect(added.ok && added.draft.shelves[2]).toEqual({ heightMm: 350, items: [] })
  })
  it("counts a full shelf only from depths it knows", () => {
    expect([packsDeep(deep.soap, 300), packsDeep(deep.soap, null), packsDeep(deep.cream, 300)]).toEqual([4, null, null])
    const shelves = [{ items: [{ productId: "soap", facings: 2 }, { productId: "cream", facings: 3 }] }]
    expect(fullShelf(shelves, deep, 300)).toEqual({ packs: 8, unknown: 1 })
  })
  it("stores a draft a product outgrew, says so, and never over a worse fault", () => {
    const shelves = [{ heightMm: 100, items: [{ productId: "soap", facings: 1 }] }]
    expect(layoutProblem(300, shelves, deep, true, 300)).toEqual({ code: "TOO_TALL", missingMm: 70, shelf: 0, productId: "soap" })
    expect(layoutProblem(300, [...shelves, { items: [{ productId: "gone", facings: 1 }] }], deep, false, 300)).toEqual({ code: "UNKNOWN_PRODUCT", productId: "gone" })
  })
  it("draws a shelf at its own height and keeps the key of a shelf that has none", () => {
    expect(shelfHeightsMm([{ heightMm: 250, items: [] }, { heightMm: 100, items: [{ productId: "soap", facings: 1 }] }], deep)).toEqual([268, 188])
    expect(layoutKey(300, [{ items: [{ productId: "a", facings: 2 }] }, { items: [] }])).toBe("300|a*2/")
    expect(layoutKey(300, [{ heightMm: 200, items: [] }], 300)).not.toBe(layoutKey(300, [{ heightMm: 210, items: [] }], 300))
    expect(readShelves([{ heightMm: 200, items: [] }, { heightMm: "x", items: [] }])).toEqual([{ heightMm: 200, items: [] }, { items: [] }])
  })
})

describe("the automatic layout", () => {
  const product = (id: string, widthMm: number, more: Partial<AutoProduct> = {}): AutoProduct => ({ id, widthMm, heightMm: 150, depthMm: 60, category: null, brand: null, isKey: false, ...more })
  const rack = (shelves: number, widthMm = 1000, heightMm = 300) => ({ widthMm, depthMm: 300, shelves: Array.from({ length: shelves }, () => ({ heightMm })) })
  const where = (layout: ReturnType<typeof autoLayout>, id: string) => layout.shelves.flatMap((shelf, index) => (shelf.items.some((item) => item.productId === id) ? [index] : []))
  const sizesOf = (products: AutoProduct[]) => Object.fromEntries(products.map((row) => [row.id, row]))

  it("looks at the eye level first, not at the top", () => {
    expect([1, 2, 3, 5, 6].map((count) => shelvesByEye(count)[0])).toEqual([0, 0, 1, 1, 2])
    expect(shelvesByEye(4)).toEqual([1, 0, 2, 3])
    const products = [product("main", 80, { isKey: true }), ...Array.from({ length: 11 }, (_, n) => product(`p${n}`, 80))]
    expect(where(autoLayout(rack(4), products), "main")).toEqual([1])
  })
  it("fills every shelf until nothing more fits, and gives a main product more room", () => {
    const products = [product("main", 70, { isKey: true }), ...Array.from({ length: 8 }, (_, n) => product(`p${n}`, 60 + 7 * n))]
    const { shelves, rejected } = autoLayout(rack(3), products)
    expect(rejected).toEqual([])
    for (const shelf of shelves) {
      const free = freeWidthMm(shelf, 1000, sizesOf(products))
      expect(free).toBeGreaterThanOrEqual(0)
      expect(free).toBeLessThan(Math.min(...shelf.items.map((item) => sizesOf(products)[item.productId].widthMm)))
    }
    expect(new Set(shelves.flatMap((shelf) => shelf.items.map((item) => item.productId))).size).toBe(9)
    const eye = shelves[1].items
    const main = eye.find((item) => item.productId === "main")!
    expect(main.facings).toBeGreaterThan(Math.max(...eye.filter((item) => item !== main).map((item) => item.facings)))
    expect(layoutProblem(1000, shelves, sizesOf(products), true, 300)).toBeNull()
  })
  it("keeps a category together and answers the same twice", () => {
    const products = ["tea", "soap", "tea", "soap", "tea", "soap"].map((category, n) => product(`${category}${n}`, 150, { category }))
    const layout = autoLayout(rack(2), products)
    for (const shelf of layout.shelves) {
      const kinds = shelf.items.map((item) => item.productId.slice(0, 3))
      expect(kinds.filter((kind, index) => kind !== kinds[index - 1]).length).toBe(new Set(kinds).size)
    }
    expect(autoLayout(rack(2), [...products].reverse())).toEqual(layout)
  })
  it("names what it could not place and why, and leaves no shelf bare while something fits it", () => {
    const products = [product("tall", 50, { heightMm: 500 }), product("deep", 50, { depthMm: 400 }), product("wide", 1200), product("ok", 100)]
    const { shelves, rejected } = autoLayout(rack(3), products)
    expect(Object.fromEntries(rejected.map((row) => [row.productId, row.code]))).toEqual({ tall: "TOO_TALL", deep: "TOO_DEEP", wide: "NO_ROOM" })
    expect(shelves.map((shelf) => shelf.items)).toEqual(Array(3).fill([{ productId: "ok", facings: 10 }]))
    expect(autoLayout(rack(2), []).shelves.every((shelf) => !shelf.items.length)).toBe(true)
  })
})

describe("the share of the shelf", () => {
  it("counts an own pack outside the plan as own, and nothing uncounted", () => {
    expect(ownShare(6, { rival: 4, extraOwn: 0 })).toBe(60)
    expect(ownShare(6, { rival: 4, extraOwn: 6 })).toBe(75)
    expect([ownShare(6, null), ownShare(0, { rival: 0, extraOwn: 0 })]).toEqual([null, null])
  })
})

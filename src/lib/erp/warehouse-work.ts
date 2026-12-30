/**
 * The warehouse as the people who work in it see it (the owner's mock-up docs/mockups/erp-ux of 2026-12-23): what the
 * panel, the documents' shelves and the steps of a document read. Only reading: every rule of a document stays in
 * `documents.ts` and its store.
 */
import { formatFigure, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { PRODUCTION_KIND, STOCK_DIRECTION, type BookKind, type DocumentState, type StockKind } from "@/lib/erp/documents"

/** A document in a line of a feed: who, what, how many. */
export interface DocumentGlance {
  id: string; kind: StockKind; number: string; date: string; state: DocumentState
  counterpartyName: string; warehouseName: string; toWarehouseName: string
  /** The first names of its goods, and how many lines there are in all. */
  items: string[]; count: number; /** So many of them are services (card 047p). */ services?: number
  /** null — the document has no sums. */
  total: string | null
  /** A posted receipt or sale without «Накладная №» (rule E-03). */
  needsEqaime: boolean
}

/** The shelves of «Bütün sənədlər». */
export const SHELVES = ["all", "in", "out", "eqaime", "draft"] as const
export type Shelf = (typeof SHELVES)[number]
export const isShelf = (text: string): text is Shelf => (SHELVES as readonly string[]).includes(text)
/** A production report (card 047a) goes both ways: the materials leave, what was made of them comes. */
export const kindsGoing = (way: "in" | "out"): StockKind[] =>
  [...(Object.entries(STOCK_DIRECTION) as [StockKind, "in" | "out"][]).filter(([kind, direction]) => direction === way && kind !== "transfer").map(([kind]) => kind), PRODUCTION_KIND]

/** Posted documents of a day, counted by kind and warehouse. */
export interface DayCount { day: string; kind: StockKind; warehouseId: string | null; toWarehouseId: string | null; count: number }
export interface DayMoves { day: string; in: number; out: number }

/** The week of the panel: this day and the six before it. */
export function weekOf(today: string): string[] {
  const [year, month, day] = today.split("-").map(Number)
  return Array.from({ length: 7 }, (_, index) => new Date(Date.UTC(year, month - 1, day - 6 + index)).toISOString().slice(0, 10))
}

/**
 * How many documents brought goods and how many took them, day by day. A transfer is neither for the whole company: the
 * goods are where they were. For one warehouse it is what it is there — a leaving or an arrival.
 */
export function movesByDay(days: readonly string[], counts: readonly DayCount[], warehouseId: string | null): DayMoves[] {
  const moves = new Map(days.map((day) => [day, { day, in: 0, out: 0 }]))
  for (const one of counts) {
    const day = moves.get(one.day)
    const way = STOCK_DIRECTION[one.kind]
    if (day && one.kind === PRODUCTION_KIND && (!warehouseId || one.warehouseId === warehouseId)) { day.in += one.count; day.out += one.count }
    if (!day || !way) continue
    if (one.kind === "transfer") {
      if (!warehouseId) continue
      if (one.warehouseId === warehouseId) day.out += one.count
      if (one.toWarehouseId === warehouseId) day.in += one.count
    } else if (!warehouseId || one.warehouseId === warehouseId) {
      day[way] += one.count
    }
  }
  return days.map((day) => moves.get(day)!)
}

/** What a warehouse where nothing has moved yet already has. */
export interface WarehouseStart { organization: boolean; goods: number; opening: boolean }
export interface WarehouseSummary {
  /** The organization's day. */
  today: string
  warehouses: { id: string; name: string; items: number; negative: number }[]
  /** Items there are at all, and places below zero. */
  items: number; negative: number
  days: DayCount[]
  /** Posted receipts and sales without the number of the e-qaimə, the late of them, and those of the last thirty days that have it. */
  eqaime: { missing: number; late: number; lateNames: string[]; withNumber: number }
  /** null — something has moved here already. */
  start: WarehouseStart | null
  /** Incoming e-qaimə of the last month whose goods are not received (card 024a). */
  incoming: number
  drafts: { count: number; first: DocumentGlance[] }
  recent: DocumentGlance[]
  mayWrite: boolean
}
/** An item with what each warehouse holds of it. */
export interface StockGlance { id: string; name: string; unit: string; places: { warehouseId: string; quantity: string }[] }
/** Which goods «Qalıqlar» shows: what there is, what is below zero, what has run out. */
export const STOCK_VIEWS = ["there", "negative", "gone"] as const
export type StockView = (typeof STOCK_VIEWS)[number]
export const isStockView = (text: string): text is StockView => (STOCK_VIEWS as readonly string[]).includes(text)
export interface StockShelf {
  items: (StockGlance & { total: string })[]; more: boolean
  counts: Record<StockView, number>
  /** The folders of «Номенклатура» that hold something of this view. */
  folders: { id: string; name: string; count: number }[]
  warehouses: { id: string; name: string }[]
  mayWrite: boolean
}
/** A document that moved the item: `change` — with its sign; a transfer seen over all warehouses only changes the place. */
export interface ItemMove { documentId: string; kind: BookKind; number: string; date: string; counterpartyName: string; warehouseName: string; toWarehouseName: string; change: string; moved: string }
export interface ItemStory { id: string; name: string; unit: string; article: string; places: { warehouseId: string; quantity: string }[]; salePrice: string; purchasePrice: string; moves: ItemMove[]; more: boolean }

/** A counterparty this kind of document was last made with. */
export interface UsualParty { id: string; name: string; last: { date: string; count: number; /** null — the person sees no sums. */ total: string | null } }
/** An item of the second step: its price for this document and what the document's warehouse holds. */
export interface StepItem { id: string; name: string; unit: string; vatRate: "18" | "0" | "none" | null; price: string; stock: string; usual: boolean; /** What this customer may take, when a part of the stock is kept for others (card 047f). */ free?: string }
export interface StepItems {
  items: StepItem[]; total: number
  /** What the warehouse holds of the document's own goods. */
  held: Record<string, string>
  /** «Оприходование»: the price of the last purchase, by item — of the document's own goods and of the ones shown. */
  lastPrices: Record<string, string>
  /** A sale (card 047g): what the goods were bought for, for whoever sees it, and what the document's own cost by the kind of price just chosen. */
  bought?: Record<string, string>; ownPrices?: Record<string, string>
  /** Posting refuses to take more than there is («Проведение документов», rule B-312). */
  guarded: boolean
}

/** «20,000» of the books is «20» to the person who counts; the document itself keeps the three places (rule A-69). */
export function plainQuantity(decimal: string): string {
  const text = formatFigure(decimal, SCALE.quantity)
  return text.includes(",") ? text.replace(/,?0+$/, "") : text
}

/** What the warehouse will hold after the line, and how much is missing when it takes more than there is. */
export function afterLine(way: "in" | "out", held: string, quantity: string): { before: bigint; after: bigint; missing: bigint } {
  const before = toUnits(held, SCALE.quantity)
  const typed = readNumber(quantity)
  const move = typed && !typed.startsWith("-") ? toUnits(typed, SCALE.quantity) : 0n
  const after = way === "in" ? before + move : before - move
  return { before, after, missing: way === "out" && after < 0n ? -after : 0n }
}

/** Two letters of a name for its badge: «Kofe İdxal MMC» → «Kİ», «“Nümunə” MMC» → «N». */
export function initialsOf(name: string): string {
  const words = name.replace(/[«»"“”'()]/g, " ").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word))
  const own = words.filter((word) => !/^(mmc|asc|qsc|ooo|ооо|llc|ltd|fs)$/iu.test(word))
  return (own.length ? own : words).slice(0, 2).map((word) => word.match(/[\p{L}\p{N}]/u)![0]).join("").toLocaleUpperCase("az")
}
/** A steady place among `count` colours for a name. */
export const hueOf = (name: string, count: number): number => [...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, 7) % count

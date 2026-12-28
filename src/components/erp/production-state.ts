"use client"

/**
 * What the form of a production report knows (ERP card 047a): one mind for both looks. The order or the composition says what goes into it, the person
 * says how much is ready and corrects what differed; the figures are counted by the functions the server counts with (lib/erp/production.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { pressKey } from "@/components/erp/document-state"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { takeFromLayers } from "@/lib/erp/cost-layers"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { normOf, piecesEnough, plannedFigures, productionCommands, quantityOf, shortOf, type CompositionLine } from "@/lib/erp/production"
import type { NewProduction, ProductionCard, ProductionFrame, ProductionStock } from "@/lib/erp/production-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"

export type SeenProduction = ProductionCard & { sums: boolean }
export interface ProductionStart {
  saved: SeenProduction | null; frame: ProductionFrame; mayWrite: boolean; sums: boolean
  /** Of a new one: whose it is, where and when. */
  legalEntityId: string | null; warehouseId: string | null; date: string; costAccount: string
}
export interface ProductionAsk { orderId: string; itemId: string; organization: string; warehouse: string }

/** A new report reads its order or its product, a written one itself. */
export function useProductionStart(id: string | null, ask: ProductionAsk) {
  const problemText = useErpProblem()
  const [data, setData] = useState<(ProductionStart & { of: string }) | null>(null)
  const [failed, setFailed] = useState("")
  const of = JSON.stringify([id, ask.orderId, ask.itemId, ask.organization, ask.warehouse])
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    const read = async (): Promise<ProductionStart> => {
      if (id) {
        const { document, frame, mayWrite, sums } = await warehouseRequest<{ document: SeenProduction; frame: ProductionFrame; mayWrite: boolean; sums: boolean }>(`/production/${encodeURIComponent(id)}`)
        return { saved: document, frame, mayWrite, sums, legalEntityId: document.legalEntityId, warehouseId: document.warehouseId || null, date: document.date, costAccount: document.costAccount }
      }
      const [, orderId, itemId, organization, warehouse] = JSON.parse(of) as string[]
      const query = new URLSearchParams(Object.entries({ order: orderId, item: itemId, organization, warehouse }).filter(([, value]) => value))
      return { saved: null, ...(await warehouseRequest<NewProduction & { mayWrite: boolean; sums: boolean }>(`/production/new?${query}`)) }
    }
    read().then((next) => { if (live) { setData({ of, ...next }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, of, problemText, version])
  return { data: data?.of === of ? data : null, failed, again: useCallback(() => setVersion((before) => before + 1), []) }
}

export interface MadeRow { key: string; itemId: string | null; itemName: string; unit: string; quantity: string; price: string; amount: string; /** Which of the two the person wrote. */ said: "price" | "amount"; itemGroupId?: string; specId: string | null; specVersion: number | null }
export interface MaterialRow {
  key: string; itemId: string | null; itemName: string; unit: string; quantity: string
  /** The person wrote the quantity: the composition does not change it any more. */
  byHand: boolean
  /** The line of the composition it stands for; null — added by the person. */
  line: CompositionLine | null; madeItemId: string; itemGroupId?: string; costItemId?: string
}
export interface WasteRow { key: string; itemId: string | null; itemName: string; unit: string; quantity: string; price: string; amount: string; said: "price" | "amount"; madeItemId: string; itemGroupId?: string; costItemId?: string }
export interface ProductionForm { legalEntityId: string; warehouseId: string | null; date: string; costAccount: string; comment: string; products: MadeRow[]; materials: MaterialRow[]; waste: WasteRow[]; /** More than was ordered, and the person said so. */ over: boolean }

const comma = (text: string) => text.replace(".", ",")
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const sumUnits = (text: string) => toUnits(text, SCALE.money)
/** «85.000000» → «85,00»: a price as it is typed. */
const typedPrice = (price: string) => comma(fromUnits(toUnits(price, SCALE.price), SCALE.price))
const some = (text: string | null | undefined) => Boolean(text && /[1-9]/.test(text))
const typedQuantity = (text: string) => quantityOf(text.trim() || "0")

const materialOf = (line: CompositionLine, pieces: string, items: ProductionFrame["items"], madeItemId = ""): MaterialRow => {
  const item = items[line.itemId ?? line.offeredId ?? ""]
  return { key: pressKey(), itemId: item?.id ?? null, itemName: item?.name ?? "", unit: item?.unit || line.unit, quantity: plainQuantity(normOf(line, pieces)), byHand: false, line, madeItemId }
}

function formOf({ saved, frame, legalEntityId, warehouseId, date, costAccount }: ProductionStart): ProductionForm {
  const { source } = frame
  const head = { legalEntityId: legalEntityId ?? "", warehouseId, date, costAccount, comment: saved?.comment ?? "", over: false }
  if (saved) {
    const products = saved.lines.filter((line) => line.part === "product"), pieces = products[0]?.quantity ?? "0"
    const about = (line: (typeof saved.lines)[number]) => ({ key: pressKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit, quantity: plainQuantity(line.quantity) })
    const priced = (line: (typeof saved.lines)[number]) => ({ price: some(line.price) ? typedPrice(line.price) : "", amount: some(line.amount) ? comma(line.amount) : "", said: (line.price.split(".")[1] ?? "").length > 2 ? "amount" as const : "price" as const })
    return {
      ...head,
      products: products.map((line) => ({ ...about(line), ...priced(line), itemGroupId: line.itemGroupId, specId: line.specId, specVersion: line.specVersion })),
      waste: saved.lines.filter((line) => line.part === "waste").map((line) => ({ ...about(line), ...priced(line), madeItemId: line.madeItemId, itemGroupId: line.itemGroupId, costItemId: line.costItemId })),
      materials: saved.lines.filter((line) => line.part === "material").map((line) => ({
        ...about(line), byHand: line.norm === null || line.norm !== line.quantity, madeItemId: line.madeItemId, itemGroupId: line.itemGroupId, costItemId: line.costItemId,
        line: line.norm === null ? null : source?.composition.find((one) => one.itemId === line.itemId) ?? (some(pieces) ? { materialId: null, name: line.itemName, unit: line.unit, itemId: line.itemId, offeredId: null, total: `${line.norm}0`, of: pieces } : null),
      })),
    }
  }
  if (!source) return { ...head, products: [], materials: [], waste: [] }
  const item = frame.items[source.itemId ?? source.offeredId ?? ""], pieces = source.order ? source.order.left : "1.000"
  return {
    ...head, waste: [],
    products: [{ key: pressKey(), itemId: item?.id ?? null, itemName: item?.name ?? "", unit: item?.unit || source.unit, quantity: plainQuantity(pieces), price: source.planned.price ? typedPrice(source.planned.price) : "", amount: "", said: "price", specId: source.specId, specVersion: source.specVersion }],
    materials: source.composition.map((line) => materialOf(line, pieces, frame.items)),
  }
}

export type LineProblem = "quantity" | "itemId" | "amount" | "tooBig"
export interface ProductionProblem { field: "products" | "legalEntityId" | "warehouseId" | "over" | "short" | "line"; key?: string; problem?: LineProblem }

export type ProductionWork = ReturnType<typeof useProduction>
export function useProduction({ start, onSaved }: { start: ProductionStart; onSaved: (card: SeenProduction) => void }) {
  const problemText = useErpProblem()
  const { saved, frame, mayWrite, sums } = start
  const order = frame.source?.order ?? null
  const [form, setForm] = useState<ProductionForm>(() => formOf(start))
  /** Goods the person found while filling it in: the server's frame does not know them. */
  const [added, setAdded] = useState<ProductionStock>({ items: {}, stock: {}, costs: {}, batches: {}, elsewhere: {} })
  const [problems, setProblems] = useState<ProductionProblem[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  /** The material another one is being chosen for: one at a time. */
  const [naming, setNaming] = useState("")
  const key = useRef<string | null>(null)
  const posted = saved?.state === "posted", marked = saved?.state === "marked"
  const stock = useMemo(() => new Map(Object.entries({ ...frame.stock, ...added.stock })), [added.stock, frame.stock])
  const batches = useMemo(() => ({ ...frame.batches, ...added.batches }), [added.batches, frame.batches])
  const places = { ...frame.elsewhere, ...added.elsewhere }

  // The figures
  const products = form.products.map((row) => {
    const figures = plannedFigures({ quantity: row.quantity.trim() || "0", ...(row.said === "amount" ? { amount: row.amount } : { price: row.price }) })
    return { row, figures: "problem" in figures ? null : figures, problem: "problem" in figures ? figures.problem : null }
  })
  const waste = form.waste.map((row) => {
    const figures = plannedFigures({ quantity: row.quantity.trim() || "0", ...(row.said === "amount" ? { amount: row.amount } : { price: row.price }) })
    return { row, figures: "problem" in figures ? null : figures, problem: "problem" in figures ? figures.problem : null }
  })
  const pieces = products[0]?.figures?.quantity ?? "0.000"
  const materials = form.materials.map((row) => ({ row, quantity: typedQuantity(row.quantity), norm: row.line ? normOf(row.line, row.madeItemId ? products.find((one) => one.row.itemId === row.madeItemId)?.figures?.quantity ?? pieces : pieces) : null }))
  const needed = materials.flatMap((one) => (one.row.itemId && one.quantity ? [{ itemId: one.row.itemId, quantity: one.quantity }] : []))
  const short = shortOf(needed, stock)
  const enough = piecesEnough(pieces, materials.flatMap((one) => (one.row.itemId && one.norm ? [{ itemId: one.row.itemId, quantity: one.norm }] : [])), stock)
  /** What the materials will be written off for, batch by batch; null — the cost is not kept here, or not shown. */
  const spent = useMemo(() => {
    if (!sums || !frame.counts) return null
    const asked = new Map<string, bigint>()
    for (const row of form.materials) { const count = typedQuantity(row.quantity); if (row.itemId && count) asked.set(row.itemId, (asked.get(row.itemId) ?? 0n) + toUnits(count, SCALE.quantity)) }
    const byItem = new Map([...asked].map(([itemId, count]) => [itemId, takeFromLayers((batches[itemId] ?? []).map((one, index) => ({ layerId: String(index), quantity: toUnits(one.quantity, SCALE.quantity), amount: sumUnits(one.amount) })), count).reduce((sum, one) => sum + one.amount, 0n)]))
    return byItem
  }, [batches, form.materials, frame.counts, sums])
  const wasteSum = waste.reduce((sum, one) => sum + (one.figures ? sumUnits(one.figures.amount) : 0n), 0n)
  const spentSum = spent ? [...spent.values()].reduce((sum, one) => sum + one, 0n) - wasteSum : null
  const planSum = products.reduce((sum, one) => sum + (one.figures ? sumUnits(one.figures.amount) : 0n), 0n)
  const perPiece = spentSum !== null && some(pieces) && form.products.length === 1 ? money((spentSum * 2000n + toUnits(pieces, SCALE.quantity)) / (2n * toUnits(pieces, SCALE.quantity))) : null
  const over = Boolean(order && toUnits(pieces, SCALE.quantity) > toUnits(order.left, SCALE.quantity))

  // Changing
  const touched = () => { key.current = null; setDirty(true); setFailed(""); setProblems([]) }
  const change = (next: Partial<ProductionForm>) => { touched(); setForm((before) => ({ ...before, ...next })) }
  /** How many are ready: the composition follows, what the person wrote by hand stays. */
  const changeProduct = (rowKey: string, next: Partial<MadeRow>) => {
    touched()
    setForm((before) => {
      const list = before.products.map((row) => (row.key === rowKey ? { ...row, ...next } : row))
      const row = list.find((one) => one.key === rowKey), count = next.quantity === undefined || !row ? null : typedQuantity(row.quantity)
      const first = list[0]?.key === rowKey
      return {
        ...before, products: list, over: next.quantity === undefined ? before.over : false,
        materials: count === null ? before.materials : before.materials.map((one) => (one.line && !one.byHand && (one.madeItemId ? one.madeItemId === row?.itemId : first) ? { ...one, quantity: plainQuantity(normOf(one.line, count)) } : one)),
      }
    })
  }
  const changeMaterial = (rowKey: string, next: Partial<MaterialRow>) => { touched(); setForm((before) => ({ ...before, materials: before.materials.map((row) => (row.key === rowKey ? { ...row, ...next } : row)) })) }
  const changeWaste = (rowKey: string, next: Partial<WasteRow>) => { touched(); setForm((before) => ({ ...before, waste: before.waste.map((row) => (row.key === rowKey ? { ...row, ...next } : row)) })) }
  const remove = (part: "products" | "materials" | "waste", rowKey: string) => { touched(); setForm((before) => ({ ...before, [part]: before[part].filter((row) => row.key !== rowKey) })) }

  /** What the warehouse has of goods the person has just named. */
  const learn = async (item: { id: string; name: string; unit: string }) => {
    setAdded((before) => ({ ...before, items: { ...before.items, [item.id]: { id: item.id, name: item.name, unit: item.unit, kind: null, groupId: null } } }))
    if (stock.has(item.id) || !form.legalEntityId || !form.warehouseId) return
    try {
      const query = new URLSearchParams({ organization: form.legalEntityId, warehouse: form.warehouseId, date: form.date, items: item.id, ...(saved ? { document: saved.id } : {}) })
      const found = await warehouseRequest<ProductionStock>(`/production/stock?${query}`)
      setAdded((before) => ({ items: { ...before.items, ...found.items }, stock: { ...before.stock, ...found.stock, [item.id]: found.stock[item.id] ?? "0.000" }, costs: { ...before.costs, ...found.costs }, batches: { ...before.batches, ...found.batches }, elsewhere: { ...before.elsewhere, ...found.elsewhere } }))
    } catch { /* the stock stays unsaid; posting asks for it anyway */ }
  }
  /** «Məhsul budur»: what a material of the composition is on the warehouse, or another one instead of it. */
  const nameMaterial = (rowKey: string, item: { id: string; name: string; unit: string }) => { changeMaterial(rowKey, { itemId: item.id, itemName: item.name, unit: item.unit }); void learn(item) }
  const addMaterial = (item: { id: string; name: string; unit: string }) => { touched(); setForm((before) => ({ ...before, materials: [...before.materials, { key: pressKey(), itemId: item.id, itemName: item.name, unit: item.unit, quantity: "1", byHand: true, line: null, madeItemId: "" }] })); void learn(item) }
  const addWaste = (item: { id: string; name: string; unit: string }) => { touched(); setForm((before) => ({ ...before, waste: [...before.waste, { key: pressKey(), itemId: item.id, itemName: item.name, unit: item.unit, quantity: "1", price: frame.costs[item.id] ? comma(frame.costs[item.id]) : "", amount: "", said: "price", madeItemId: "" }] })); void learn(item) }
  const addProduct = (item: { id: string; name: string; unit: string }) => { touched(); setForm((before) => ({ ...before, products: [...before.products, { key: pressKey(), itemId: item.id, itemName: item.name, unit: item.unit, quantity: "1", price: "", amount: "", said: "price", specId: null, specVersion: null }] })); void learn(item) }

  /** Another warehouse or another day: what is there then is asked again. */
  const [moving, setMoving] = useState(0)
  const move = (next: Partial<Pick<ProductionForm, "warehouseId" | "date" | "legalEntityId">>) => { change(next); setMoving((before) => before + 1) }
  const askedItems = [...new Set([...form.products, ...form.materials, ...form.waste].flatMap((row) => row.itemId ?? []))].join(",")
  useEffect(() => {
    if (!moving || !form.legalEntityId || !form.warehouseId) return
    let live = true
    const read = async () => {
      const query = new URLSearchParams({ organization: form.legalEntityId, warehouse: form.warehouseId!, date: form.date, items: askedItems, ...(saved ? { document: saved.id } : {}) })
      const found = await warehouseRequest<ProductionStock>(`/production/stock?${query}`)
      if (live) setAdded({ ...found, stock: { ...Object.fromEntries(askedItems.split(",").filter(Boolean).map((id) => [id, "0.000"])), ...found.stock } })
    }
    read().catch(() => undefined)
    return () => { live = false }
  }, [askedItems, form.date, form.legalEntityId, form.warehouseId, moving, saved])

  const check = (how: "write" | "post"): ProductionProblem[] => {
    const found: ProductionProblem[] = []
    const line = (rowKey: string, problem: LineProblem) => found.push({ field: "line", key: rowKey, problem })
    for (const one of [...products, ...waste]) { if (!one.row.itemId) line(one.row.key, "itemId"); if (one.problem) line(one.row.key, one.problem === "price" ? "amount" : one.problem) }
    // A material nobody named, of which nothing went, is not asked about.
    for (const one of materials) { if (one.quantity === null) line(one.row.key, "quantity"); else if (!one.row.itemId && some(one.quantity)) line(one.row.key, "itemId") }
    if (!form.legalEntityId) found.push({ field: "legalEntityId" })
    if (how === "write" && !posted) return found
    if (!form.products.length) found.push({ field: "products" })
    for (const one of [...products, ...waste]) if (one.figures && !some(one.figures.quantity)) line(one.row.key, "quantity")
    if (sums) for (const one of products) if (one.figures && !some(one.figures.amount) && some(one.figures.quantity)) line(one.row.key, "amount")
    if (!form.warehouseId) found.push({ field: "warehouseId" })
    if (over && !form.over) found.push({ field: "over" })
    if (short.length) found.push({ field: "short" })
    return found
  }
  const has = (field: ProductionProblem["field"]) => problems.some((one) => one.field === field)
  const problemOf = (rowKey: string) => problems.find((one) => one.field === "line" && one.key === rowKey)?.problem ?? null

  const run = async <T,>(send: () => Promise<T>): Promise<T | null> => {
    setBusy(true)
    setFailed("")
    try { return await send() } catch (error) {
      const more = error instanceof ErpError ? (error.more as { part?: string; field?: string; line?: number }) : {}
      const rows = more.part === "product" ? form.products : more.part === "waste" ? form.waste : more.part === "material" ? sent.current : []
      const row = more.line ? rows[more.line - 1] : undefined
      if (error instanceof ErpError && error.code === "ORDER_OVER") setProblems([{ field: "over" }])
      else if (row && more.field && ["quantity", "itemId", "amount"].includes(more.field)) setProblems([{ field: "line", key: row.key, problem: more.field as LineProblem }])
      setFailed(problemText(error))
      return null
    } finally { setBusy(false) }
  }
  /** The materials as they were sent: a refusal names the line by its place among them. */
  const sent = useRef<MaterialRow[]>([])
  const write = async (how: "write" | "post"): Promise<SeenProduction | null> => {
    if (busy) return null
    const found = check(how)
    setProblems(found)
    if (found.length) return null
    key.current ??= pressKey()
    const going = materials.filter((one) => one.row.itemId)
    sent.current = going.map((one) => one.row)
    const priced = (row: { said: "price" | "amount"; price: string; amount: string }) => (!sums ? {} : row.said === "amount" ? (row.amount.trim() ? { amount: row.amount.trim() } : {}) : row.price.trim() ? { price: row.price.trim() } : {})
    const about = (row: { itemGroupId?: string; costItemId?: string; madeItemId?: string }) => ({ ...(row.itemGroupId === undefined ? {} : { itemGroupId: row.itemGroupId || null }), ...(row.costItemId === undefined ? {} : { costItemId: row.costItemId || null }), ...(row.madeItemId ? { madeItemId: row.madeItemId } : {}) })
    const body = {
      legalEntityId: form.legalEntityId, warehouseId: form.warehouseId, date: form.date, costAccount: form.costAccount, comment: form.comment, ...(!saved && order ? { orderId: order.id } : {}),
      products: products.map(({ row, figures }) => ({ itemId: row.itemId, quantity: figures!.quantity, ...priced(row), ...(row.itemGroupId === undefined ? {} : { itemGroupId: row.itemGroupId || null }), ...(row.specId ? { specId: row.specId, ...(row.specVersion ? { specVersion: row.specVersion } : {}) } : {}) })),
      materials: going.map(({ row, quantity, norm }) => ({ itemId: row.itemId, quantity, norm, ...about(row) })),
      waste: waste.map(({ row, figures }) => ({ itemId: row.itemId, quantity: figures!.quantity, ...priced(row), ...about(row) })),
      ...(order ? { named: going.flatMap(({ row }) => (row.line?.materialId && row.line.itemId !== row.itemId && !row.line.itemId ? [{ materialId: row.line.materialId, itemId: row.itemId }] : [])) } : {}),
      ...(form.over ? { over: true } : {}), ...(how === "post" ? { post: true } : {}), key: key.current,
    }
    const card = (await run(() => (saved
      ? warehouseRequest<{ document: SeenProduction }>(`/production/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } })
      : warehouseRequest<{ document: SeenProduction }>("/production", { method: "POST", body }))))?.document
    if (!card) return null
    key.current = null
    setDirty(false)
    onSaved(card)
    return card
  }
  const pressState = async (action: "post" | "unpost" | "mark" | "unmark") => {
    if (!saved || busy) return
    const card = (await run(() => warehouseRequest<{ document: SeenProduction }>(`/production/${encodeURIComponent(saved.id)}/state`, { method: "POST", body: { action, key: pressKey() } })))?.document
    if (card) { setDirty(false); onSaved(card) }
  }
  /** «Doldurmaq» of the table view: the materials by the compositions as they stand today, in place of what is there. */
  const fill = async () => {
    const asked = products.flatMap((one) => (one.row.itemId && one.figures && some(one.figures.quantity) ? [{ itemId: one.row.itemId, quantity: one.figures.quantity }] : []))
    if (!asked.length || !form.legalEntityId) return
    const found = await run(() => warehouseRequest<{ lines: { line: CompositionLine; norm: string; madeItemId: string }[]; items: ProductionFrame["items"] }>("/production/fill", { method: "POST", body: { legalEntityId: form.legalEntityId, date: form.date, products: asked, ...(saved ? { documentId: saved.id } : {}), ...(order ? { orderId: order.id } : {}) } }))
    if (!found) return
    setAdded((before) => ({ ...before, items: { ...before.items, ...found.items } }))
    change({ materials: found.lines.map(({ line, norm, madeItemId }) => ({ ...materialOf(line, "0", { ...frame.items, ...added.items, ...found.items }, asked.length > 1 ? madeItemId : ""), quantity: plainQuantity(norm) })) })
    setMoving((before) => before + 1)
  }
  return {
    start, frame, saved, order, form, products, materials, waste, pieces, stock, places, short, enough, spent, spentSum: spentSum === null ? null : money(spentSum), planSum: money(planSum), perPiece, over, sums, problems, failed, busy, dirty, posted, marked, mayWrite, editable: mayWrite && !marked,
    commands: mayWrite ? productionCommands(saved?.state ?? null) : [], has, problemOf, change, changeProduct, changeMaterial, changeWaste, remove, nameMaterial, addMaterial, addWaste, addProduct, move, write, pressState, fill, naming, setNaming, items: { ...frame.items, ...added.items },
  }
}

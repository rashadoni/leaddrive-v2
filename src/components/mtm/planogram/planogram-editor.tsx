"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, ArrowRight, ChevronLeft, LayoutGrid, Plus, Search, Undo2 } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { mtmChipClass } from "@/components/mtm/calm-classes"
import { cm, packImageUrl, planogramRequest, refusalKey, type PackProduct, type Planogram } from "@/components/mtm/planogram/planogram-client"
import { AutoLayoutDialog } from "@/components/mtm/planogram/auto-layout-dialog"
import { ProductDialog } from "@/components/mtm/planogram/product-dialog"
import { PublishDialog } from "@/components/mtm/planogram/publish-dialog"
import { PackPicture, ShelfRack } from "@/components/mtm/planogram/shelf-rack"
import { Stepper } from "@/components/mtm/planogram/stepper"
import { addPack, dropPlace, movePack, removePack, setDepth, setFacings, setShelfCount, setShelfHeight, setWidth, shiftPack, type Draft, type Place, type Step } from "@/lib/mtm/planogram/editor"
import { PLANOGRAM_LIMITS, RACK, freeWidthMm, fullShelf, packMisfit, packsDeep, placeAt, placeKey, productIds, rackLayout, sizesFrom } from "@/lib/mtm/planogram/shelf"
import { planogramLocale, shelfName } from "@/lib/mtm/planogram/words"

type Loaded = { planogram: Planogram; products: PackProduct[] }
type Drag = { from: Place | null; productId: string; x: number; y: number; moved: boolean }
type Unsaved = { draft: Draft; name: string; section: string }
type SaveState = "saved" | "saving" | "failed" | "stale"

const SAVE_AFTER_MS = 700
const FIRST_TILES = 9
const DRAG_FROM_PX = 6

export function PlanogramEditor({ id }: { id: string }) {
  const t = useTranslations("mtmPlanograms")
  const router = useRouter()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failure, setFailure] = useState("")
  const load = useCallback(async () => {
    const answer = await planogramRequest<Loaded>(`/${id}`)
    if (answer.ok) setLoaded(answer.data)
    else setFailure(refusalKey(answer))
  }, [id])
  useEffect(() => { void load() }, [load])

  if (failure) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm">
        <p>{t(failure)}</p>
        <Button variant="outline" className="mt-3" onClick={() => router.push("/mtm/planograms")}>{t("backToList")}</Button>
      </div>
    )
  }
  if (!loaded) return <div className="h-96 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" aria-busy="true" />
  return <Editor key={loaded.planogram.id} {...loaded} />
}

function Editor({ planogram, products: firstProducts }: Loaded) {
  const t = useTranslations("mtmPlanograms")
  const locale = useLocale()
  const router = useRouter()
  const [products, setProducts] = useState(firstProducts)
  const [draft, setDraft] = useState<Draft>({ widthMm: planogram.widthMm, depthMm: planogram.depthMm, shelves: planogram.shelves })
  const [name, setName] = useState(planogram.name)
  const [section, setSection] = useState(planogram.section ?? "")
  const [nameProblem, setNameProblem] = useState("")
  const [history, setHistory] = useState<Draft[]>([])
  const [selected, setSelected] = useState<Place | null>(null)
  const [problem, setProblem] = useState("")
  const [status, setStatus] = useState({ number: planogram.number, changed: planogram.changed, stores: planogram.stores })
  const [save, setSave] = useState<SaveState>("saved")
  const [publishing, setPublishing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [arranging, setArranging] = useState(false)
  const [productOpen, setProductOpen] = useState<PackProduct | "new" | null>(null)
  const [editingProducts, setEditingProducts] = useState(false)
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState("")
  const [more, setMore] = useState(false)
  const [drag, setDrag] = useState<Drag | null>(null)
  const rack = useRef<SVGSVGElement>(null)
  const mayEdit = planogram.mayEdit

  const byId = useMemo(() => Object.fromEntries(products.map((product) => [product.id, product])), [products])
  const sizes = useMemo(() => sizesFrom(products), [products])
  // A shelf may still hold a product that was taken out of the list: it is drawn, not offered.
  const allSizes = byId
  const placed = useMemo(() => new Set(productIds(draft.shelves)), [draft.shelves])
  const stock = useMemo(() => fullShelf(draft.shelves, allSizes, draft.depthMm ?? null), [draft, allSizes])
  const shelf = (index: number) => shelfName(planogramLocale(locale), index + 1)

  /* ---- saving: one request at a time, always the newest draft ---- */
  const revision = useRef(planogram.revision)
  const savedName = useRef(planogram.name)
  const pending = useRef<Unsaved | null>(null)
  const running = useRef<Promise<boolean> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current)
    while (running.current) await running.current
    const next = pending.current
    if (!next) return true
    pending.current = null
    setSave("saving")
    const run = (async () => {
      const answer = await planogramRequest<{ revision: number; changed: boolean; name: string }>(`/${planogram.id}`, "PUT", {
        revision: revision.current, name: next.name, section: next.section || null, widthMm: next.draft.widthMm, depthMm: next.draft.depthMm ?? null, shelves: next.draft.shelves,
      })
      if (answer.ok) {
        revision.current = answer.data.revision
        savedName.current = answer.data.name
        setStatus((previous) => ({ ...previous, changed: answer.data.changed }))
        setSave(pending.current ? "saving" : "saved")
        return true
      }
      if (answer.code === "MTM_PLANOGRAM_NAME_TAKEN") {
        // The name goes back to what it was; the shelf laid out beside it is still saved.
        setNameProblem(t("refusals.MTM_PLANOGRAM_NAME_TAKEN"))
        setName(savedName.current)
        pending.current = { ...(pending.current ?? next), name: savedName.current }
        return true
      }
      pending.current ??= next
      setSave(answer.code === "MTM_PLANOGRAM_STALE" ? "stale" : "failed")
      return false
    })()
    running.current = run
    const ok = await run
    running.current = null
    return ok && pending.current ? flush() : ok
  }, [planogram.id, t])

  const schedule = useCallback((next: Unsaved) => {
    pending.current = next
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS)
  }, [flush])

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (!pending.current && !running.current) return
      void flush()
      event.preventDefault()
    }
    window.addEventListener("beforeunload", leave)
    return () => {
      window.removeEventListener("beforeunload", leave)
      // Another page of the CRM: what was laid out a moment ago is saved, not lost.
      void flush()
    }
  }, [flush])

  function put(next: Draft) {
    setDraft(next)
    setSave((state) => (state === "stale" ? state : "saving"))
    schedule({ draft: next, name, section })
  }
  function apply(step: Step): boolean {
    if (!step.ok) {
      const { problem: why } = step
      const tall = "productId" in why ? { name: byId[why.productId]?.name ?? "", shelf: shelf(why.shelf), cm: cm(why.missingMm, locale) } : null
      setProblem(tall ? t(why.code === "TOO_TALL" ? "tooTall" : "tooDeep", tall) : why.code === "NO_ROOM" ? t("noRoom", { cm: cm(why.missingMm, locale) })
        : why.code === "SHELF_NOT_EMPTY" ? t("emptyShelfFirst", { shelf: shelf(why.shelf) })
          : why.code === "TOO_NARROW" ? t("tooNarrow") : t("limit"))
      return false
    }
    setProblem("")
    setSelected(step.selected)
    if (step.draft === draft) return true
    setHistory((past) => [...past.slice(-49), draft])
    put(step.draft)
    return true
  }
  function undo() {
    const before = history.at(-1)
    if (!before) return
    setHistory((past) => past.slice(0, -1))
    setSelected(null)
    setProblem("")
    put(before)
  }
  function rename(value: string) {
    setNameProblem("")
    const next = value.trim()
    if (!next) return setNameProblem(t("nameRequired"))
    if (next === name) return
    setName(next)
    setSave("saving")
    schedule({ draft, name: next, section })
  }
  function relabel(value: string) {
    const next = value.trim()
    if (next === section) return
    setSection(next)
    setSave("saving")
    schedule({ draft, name, section: next })
  }

  /* ---- dragging, with a mouse or a pen; a finger taps and uses the buttons ---- */
  function dropAt(clientX: number, clientY: number): { shelf: number; xMm: number } | null {
    const svg = rack.current
    const matrix = svg?.getScreenCTM?.()
    if (!svg || !matrix) return null
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse())
    const layout = rackLayout(draft.shelves, draft.widthMm, allSizes)
    const xMm = point.x - RACK.uprightMm
    const row = layout.rows.findIndex((item) => point.y >= item.top && point.y < item.top + item.height)
    return row < 0 || xMm < -RACK.uprightMm || xMm > draft.widthMm + RACK.uprightMm ? null : { shelf: row, xMm }
  }
  const target = drag?.moved ? dropAt(drag.x, drag.y) : null
  const lands = target ? dropPlace(draft.shelves[target.shelf], allSizes, target.xMm) : null
  const marker = target && lands !== null
    ? { shelf: target.shelf, xMm: draft.shelves[target.shelf].items.slice(0, lands).reduce((sum, item) => sum + (allSizes[item.productId]?.widthMm ?? 0) * item.facings, 0) }
    : null
  const dragEnd = useRef<(x: number, y: number) => void>(() => {})
  dragEnd.current = (x, y) => {
    const to = drag && drag.moved ? dropAt(x, y) : null
    if (drag && to) {
      const place: Place = [to.shelf, dropPlace(draft.shelves[to.shelf], allSizes, to.xMm)]
      apply(drag.from ? movePack(draft, sizes, drag.from, place) : addPack(draft, sizes, drag.productId, place))
    }
  }
  const justDragged = useRef(false)
  const dragging = Boolean(drag)
  useEffect(() => {
    if (!dragging) return
    let start: { x: number; y: number } | null = null
    const move = (event: PointerEvent) => {
      start ??= { x: event.clientX, y: event.clientY }
      const far = Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_FROM_PX
      setDrag((now) => now && { ...now, x: event.clientX, y: event.clientY, moved: now.moved || far })
    }
    const up = (event: PointerEvent) => {
      setDrag((now) => {
        justDragged.current = Boolean(now?.moved)
        return now
      })
      dragEnd.current(event.clientX, event.clientY)
      setDrag(null)
      setTimeout(() => { justDragged.current = false }, 0)
    }
    const cancel = (event: KeyboardEvent) => { if (event.key === "Escape") setDrag(null) }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("keydown", cancel)
    return () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("keydown", cancel)
    }
  }, [dragging])
  const grab = (productId: string, from: Place | null, event: ReactPointerEvent) => {
    if (!mayEdit || event.pointerType === "touch" || event.button !== 0) return
    event.preventDefault()
    setDrag({ from, productId, x: event.clientX, y: event.clientY, moved: false })
  }

  /* ---- products on the left ---- */
  // Those already on the shelf go last, as they were when the page opened: a tile never jumps under the hand.
  const [order] = useState(() => new Set(productIds(planogram.shelves)))
  // What was added a moment ago is what he came to put on the shelf: it stands first.
  const [made, setMade] = useState<ReadonlySet<string>>(() => new Set())
  const live = products.filter((product) => !product.archivedAt)
  const categories = [...new Set(live.map((product) => product.category).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b, locale))
  const brands = [...new Set(live.map((product) => product.brand).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b, locale))
  const needle = search.trim().toLocaleLowerCase(locale)
  const found = live
    .filter((product) => (!category || product.category === category) && (!needle || `${product.name} ${product.brand ?? ""} ${product.barcode ?? ""}`.toLocaleLowerCase(locale).includes(needle)))
    .sort((a, b) => Number(made.has(b.id)) - Number(made.has(a.id)) || Number(order.has(a.id)) - Number(order.has(b.id)))
  const tiles = more || needle ? found : found.slice(0, FIRST_TILES)

  const item = selected ? placeAt(draft.shelves, placeKey(...selected)) : null
  const product = item ? byId[item.productId] : null

  async function openPublish() {
    if (await flush()) setPublishing(true)
  }
  const published = status.number > 0 && !status.changed

  return (
    <div className="space-y-4">
      <Link href="/mtm/planograms" className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" aria-hidden="true" />{t("title")}</Link>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
          <span className="text-sm font-medium" role="status">
            {save === "stale" ? <span className="text-red-700 dark:text-red-400">{t("stale")}</span>
              : save === "failed" ? <span className="text-red-700 dark:text-red-400">{t("saveFailed")}</span>
                : published ? <span className="text-emerald-700 dark:text-emerald-400">{t("publishedTo", { count: status.stores })}</span>
                  : status.number ? <span className="text-amber-700 dark:text-amber-400">{t("changedUnpublished")}</span>
                    : <span className="text-amber-700 dark:text-amber-400">{t("draft")}</span>}
          </span>
        </div>
        {mayEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {save === "stale" ? <Button variant="outline" onClick={() => window.location.reload()}>{t("reload")}</Button> : null}
            {save === "failed" ? <Button variant="outline" onClick={() => void flush()}>{t("retry")}</Button> : null}
            <Button variant="outline" disabled={!live.length} onClick={() => setArranging(true)}><LayoutGrid aria-hidden="true" />{t("autoLayout")}</Button>
            <Button variant="outline" disabled={!history.length} onClick={undo}><Undo2 aria-hidden="true" />{t("undo")}</Button>
            {published
              ? <Button variant="outline" onClick={() => void openPublish()}>{t("stores")}</Button>
              : <Button disabled={save === "stale" || !placed.size} onClick={() => void openPublish()}>{t("publish")}</Button>}
          </div>
        ) : <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}
      </header>

      <div className="grid items-start gap-4 xl:grid-cols-[18rem_minmax(0,1fr)_16rem]">
        <section className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4 xl:order-2">
          <ShelfRack
            ref={rack}
            shelves={draft.shelves}
            widthMm={draft.widthMm}
            products={byId}
            counts
            label={t("rackLabel", { name })}
            emptyText={t("emptyShelf")}
            className="mx-auto max-h-[46rem] w-full"
            selected={selected ? placeKey(...selected) : null}
            placeLabel={(_key, pack, facings) => t("placeLabel", { name: pack.name, count: facings })}
            onPlace={(key) => {
              if (justDragged.current) return
              const place = key.split(":").map(Number) as unknown as Place
              setProblem("")
              setSelected(selected && placeKey(...selected) === key ? null : place)
            }}
            onGrab={mayEdit ? (key, event) => {
              const place = key.split(":").map(Number) as unknown as Place
              grab(placeAt(draft.shelves, key)!.productId, place, event)
            } : undefined}
            drop={marker}
          />
          {problem ? <p role="alert" className="mt-3 border-l-4 border-red-600 pl-3 text-sm font-medium">{problem}</p> : null}
        </section>

        <aside className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 xl:order-3">
          {product && item && selected ? (
            <>
              <div className="flex items-center gap-3">
                <PackPicture imageId={product.imageId} className="h-16 w-12 shrink-0" />
                <h2 className="min-w-0 text-base font-semibold">{product.name}</h2>
              </div>
              {mayEdit ? (
                <Stepper
                  label={t("facings")} value={item.facings} less={t("fewer")} more={t("more")} canLess={item.facings > 1}
                  onStep={(by) => apply(setFacings(draft, sizes, selected, item.facings + by))}
                  onType={(value) => apply(setFacings(draft, sizes, selected, Math.round(value)))}
                />
              ) : null}
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">{t("size")}</dt>
                <dd className="text-right tabular-nums">{cm(product.widthMm, locale)} × {cm(product.heightMm, locale)}{product.depthMm ? ` × ${cm(product.depthMm, locale)}` : ""} {t("cm")}</dd>
                <dt className="text-muted-foreground">{t("where")}</dt>
                <dd className="text-right">{shelf(selected[0])}</dd>
                {(() => {
                  const deep = packsDeep(product, draft.depthMm ?? null)
                  return deep === null ? null : <><dt className="text-muted-foreground">{t("onFullShelf")}</dt><dd className="text-right tabular-nums">{t("packCount", { count: deep * item.facings })}</dd></>
                })()}
              </dl>
              {mayEdit ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" disabled={selected[1] === 0} onClick={() => apply(shiftPack(draft, selected, -1))}><ArrowLeft aria-hidden="true" />{t("left")}</Button>
                    <Button variant="outline" disabled={selected[1] === draft.shelves[selected[0]].items.length - 1} onClick={() => apply(shiftPack(draft, selected, 1))}>{t("right")}<ArrowRight aria-hidden="true" /></Button>
                  </div>
                  <Button variant="outline" className="w-full" onClick={() => apply(removePack(draft, selected))}>{t("takeOff")}</Button>
                  <Button variant="ghost" className="w-full" onClick={() => setProductOpen(product)}>{t("editProduct")}</Button>
                </div>
              ) : null}
              <Button variant="ghost" className="w-full" onClick={() => setSelected(null)}>{t("backToShelf")}</Button>
            </>
          ) : (
            <>
              <h2 className="text-base font-semibold">{t("rackSize")}</h2>
              {mayEdit ? (
                <>
                  <div>
                    <label htmlFor="planogram-title" className="text-sm font-medium">{t("name")}</label>
                    <Input key={name} id="planogram-title" className="mt-1.5" defaultValue={name} maxLength={120} aria-invalid={Boolean(nameProblem)} onBlur={(event) => rename(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }} />
                    {nameProblem ? <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">{nameProblem}</p> : null}
                  </div>
                  <div>
                    <label htmlFor="planogram-section" className="text-sm font-medium">{t("section")}</label>
                    <Input key={section} id="planogram-section" className="mt-1.5" defaultValue={section} maxLength={60} list="planogram-sections" placeholder={t("sectionPlaceholder")} onBlur={(event) => relabel(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }} />
                    <datalist id="planogram-sections">{[...new Set([...categories, ...brands])].map((value) => <option key={value} value={value} />)}</datalist>
                  </div>
                  <Stepper
                    label={t("widthCm")} value={draft.widthMm} text={cm(draft.widthMm, locale)} less={t("narrower")} more={t("wider")}
                    onStep={(by) => apply(setWidth(draft, allSizes, draft.widthMm + by * PLANOGRAM_LIMITS.widthStepMm))}
                    onType={(value) => apply(setWidth(draft, allSizes, Math.round(value * 10)))}
                  />
                  <Stepper
                    label={t("depthCm")} value={draft.depthMm ?? 0} text={draft.depthMm ? cm(draft.depthMm, locale) : "—"} less={t("shallower")} more={t("deeper")} canLess={Boolean(draft.depthMm)}
                    onStep={(by) => apply(setDepth(draft, sizes, draft.depthMm ? draft.depthMm + by * PLANOGRAM_LIMITS.depthStepMm : 300))}
                    onType={(value) => apply(setDepth(draft, sizes, Math.round(value * 10)))}
                  />
                  <Stepper
                    label={t("shelfCount")} value={draft.shelves.length} less={t("shelfLess")} more={t("shelfMore")} canLess={draft.shelves.length > 1} canMore={draft.shelves.length < PLANOGRAM_LIMITS.maxShelves}
                    onStep={(by) => apply(setShelfCount(draft, draft.shelves.length + by))}
                  />
                </>
              ) : null}
              <div>
                <h3 className="text-sm font-medium">{t("shelves")}</h3>
                <ul className="mt-2 space-y-3 text-sm">
                  {draft.shelves.map((row, index) => {
                    const free = freeWidthMm(row, draft.widthMm, allSizes)
                    const tall = row.items.find((place) => packMisfit(allSizes[place.productId], row, draft.depthMm ?? null))
                    return (
                      <li key={index}>
                        <span className="flex justify-between gap-3">
                          <span>{shelf(index)}</span>
                          <span className={free < 0 ? "font-medium text-red-700 dark:text-red-400" : "text-muted-foreground"}>{free < 0 ? t("overBy", { cm: cm(-free, locale) }) : free < 10 ? t("full") : t("freeCm", { cm: cm(free, locale) })}</span>
                        </span>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                          <span className={`block h-full rounded-full ${free < 0 ? "bg-red-600" : "bg-slate-500"}`} style={{ width: `${Math.min(100, Math.max(0, 100 - (100 * free) / draft.widthMm))}%` }} />
                        </span>
                        {mayEdit ? (
                          <label className="mt-1.5 flex items-center justify-between gap-3 text-muted-foreground">
                            <span>{t("shelfHeight")}</span>
                            <span className="flex items-center gap-1.5">
                              <Input
                                key={row.heightMm ?? ""} inputMode="decimal" defaultValue={row.heightMm ? cm(row.heightMm, locale) : ""} placeholder={t("shelfHeightAny")} aria-label={t("shelfHeightOf", { shelf: shelf(index) })} className="h-9 w-20 text-right tabular-nums text-foreground"
                                onBlur={(event) => {
                                  const typed = event.target.value.trim().replace(",", ".")
                                  const next = typed ? Math.round(Number(typed) * 10) : null
                                  if (next === (row.heightMm ?? null)) return
                                  // What is refused goes back to what the shelf is.
                                  if (!apply(setShelfHeight(draft, sizes, index, next))) event.target.value = row.heightMm ? cm(row.heightMm, locale) : ""
                                }}
                                onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }}
                              />
                              {t("cm")}
                            </span>
                          </label>
                        ) : null}
                        {tall ? <span className="mt-1 block font-medium text-red-700 dark:text-red-400">{t("outgrew", { name: byId[tall.productId]?.name ?? "" })}</span> : null}
                      </li>
                    )
                  })}
                </ul>
              </div>
              {stock.packs ? (
                <div className="border-t border-border pt-3 text-sm">
                  <p className="flex justify-between gap-3"><span>{t("onFullShelf")}</span><span className="font-semibold tabular-nums">{t("packCount", { count: stock.packs })}</span></p>
                  {stock.unknown ? <p className="mt-1 text-muted-foreground">{t("depthUnknown", { count: stock.unknown })}</p> : null}
                </div>
              ) : null}
              {mayEdit ? <Button variant="ghost" className="w-full" onClick={() => setDeleting(true)}>{t("delete")}</Button> : null}
            </>
          )}
        </aside>

        <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 xl:order-1">
          <h2 className="text-base font-semibold">{t("products")}</h2>
          {live.length ? (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("searchProduct")} aria-label={t("searchProduct")} className="pl-9" />
            </div>
          ) : null}
          {categories.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              {["", ...categories].map((value) => (
                <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)} className={`min-h-8 rounded-full border px-3 text-sm ${mtmChipClass(category === value)}`}>{value || t("all")}</button>
              ))}
            </div>
          ) : null}
          {live.length ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 xl:grid-cols-3">
              {tiles.map((tile) => (
                <button
                  key={tile.id}
                  type="button"
                  disabled={!mayEdit}
                  aria-label={editingProducts ? t("editNamed", { name: tile.name }) : t("addNamed", { name: tile.name })}
                  onClick={() => {
                    if (justDragged.current) return
                    if (editingProducts) return setProductOpen(tile)
                    apply(addPack(draft, sizes, tile.id, null, selected?.[0] ?? null))
                  }}
                  onPointerDown={editingProducts ? undefined : (event) => grab(tile.id, null, event)}
                  className={`flex min-w-0 flex-col items-center gap-1 rounded-lg border px-1 py-2 text-center text-xs transition-colors hover:border-foreground/40 disabled:pointer-events-none ${editingProducts ? "border-dashed border-foreground/40" : "border-border"}`}
                >
                  <PackPicture imageId={tile.imageId} className="h-16 w-full" />
                  <span className="w-full break-words">{tile.name}</span>
                  {/* Width × height: what decides whether it fits. The depth is in the card of the pack. */}
                  <span className="mt-auto whitespace-nowrap text-muted-foreground">{cm(tile.widthMm, locale)}×{cm(tile.heightMm, locale)} {t("cm")}</span>
                </button>
              ))}
            </div>
          ) : <p className="text-sm text-muted-foreground">{t("noProducts")}</p>}
          {live.length && !found.length ? <p className="text-sm text-muted-foreground">{t("noSuchProduct")}</p> : null}
          {found.length > tiles.length ? <Button variant="outline" className="w-full" onClick={() => setMore(true)}>{t("moreProducts", { count: found.length - tiles.length })}</Button> : null}
          {mayEdit ? (
            <div className="grid gap-2">
              <Button variant="outline" onClick={() => setProductOpen("new")}><Plus aria-hidden="true" />{t("newProduct")}</Button>
              {live.length ? <Button variant={editingProducts ? "selected" : "ghost"} aria-pressed={editingProducts} onClick={() => setEditingProducts((on) => !on)}>{editingProducts ? t("editProductsDone") : t("editProducts")}</Button> : null}
            </div>
          ) : null}
        </section>
      </div>

      {drag?.moved ? (
        <div className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 opacity-80" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          {byId[drag.productId]?.imageId
            ? <img src={packImageUrl(byId[drag.productId].imageId!)} alt="" className="h-24 w-auto object-contain" />
            : <span className="rounded border border-border bg-card px-3 py-2 text-sm">{byId[drag.productId]?.name}</span>}
        </div>
      ) : null}

      <ProductDialog
        product={productOpen}
        categories={categories}
        brands={brands}
        onClose={() => setProductOpen(null)}
        onSaved={(saved) => {
          if (!byId[saved.id]) setMade((ids) => new Set([...ids, saved.id]))
          setProducts((list) => [...list.filter((row) => row.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name, locale)))
          if (placed.has(saved.id) && status.number) setStatus((previous) => ({ ...previous, changed: true }))
          setSearch("")
          setCategory("")
        }}
        onDeleted={(productId) => setProducts((list) => list.filter((row) => row.id !== productId))}
      />
      <AutoLayoutDialog
        open={arranging}
        draft={draft}
        products={live}
        onClose={() => setArranging(false)}
        onArranged={(shelves) => apply({ ok: true, draft: { ...draft, shelves }, selected: null })}
      />
      <PublishDialog
        open={publishing}
        planogramId={planogram.id}
        revision={() => revision.current}
        storesOnly={published}
        onClose={() => setPublishing(false)}
        onPublished={(result) => {
          setStatus({ number: result.number, changed: false, stores: result.stores })
          setPublishing(false)
          toast.success(t("publishedToast", { stores: result.stores, agents: result.agents }))
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("deleteTitle", { name })}
        description={status.number ? t("deletePublished") : t("deleteDraft")}
        confirmLabel={t("delete")}
        onConfirm={async () => {
          pending.current = null
          const answer = await planogramRequest(`/${planogram.id}`, "DELETE")
          if (!answer.ok) throw new Error(t(refusalKey(answer)))
          router.push("/mtm/planograms")
        }}
      />
    </div>
  )
}

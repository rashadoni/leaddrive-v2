"use client"

/**
 * One «Отчёт производства за смену» (ERP card 047a; rules B-491–B-499b; the owner's pictures docs/mockups/erp-production): what is ready, what went into it,
 * what will change on the warehouse — and, when a material is short, what can be done about it. «Cədvəl» is the program's form (production-sheet.tsx).
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, ChevronDown, Loader2, NotebookText, Pencil, Plus, Trash2, Undo2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { entriesAddress, EntriesInPlace } from "@/components/erp/document-entries"
import { Quantity } from "@/components/erp/document-steps"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { newProductionPage } from "@/components/erp/production-home"
import { Flow, GoodsSearch, some, StockBar, SumLine, withUnit, type Named } from "@/components/erp/production-parts"
import { ProductionSheet } from "@/components/erp/production-sheet"
import { useProduction, useProductionStart, type ProductionStart, type ProductionWork, type SeenProduction } from "@/components/erp/production-state"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { shortNumber } from "@/components/erp/vat-month-parts"
import { Badge, Block, BLOCK, LookSwitch, Picture, Tag, Tile, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES, PRODUCTION_PAGE } from "@/lib/erp/documents"
import { overNorm } from "@/lib/erp/production"
import type { WorkshopHome } from "@/lib/erp/production-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { cn } from "@/lib/utils"

const Back = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="production-back"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {children}</Link>
const Wait = () => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="production-failed">{text}</p> : null)
const Page = ({ children, testId = "production-page" }: { children: ReactNode; testId?: string }) => <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid={testId}>{children}</div>
const TWO = "grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(20rem,25rem)]"

export function ProductionPage() {
  const t = useTranslations("erpWork.production")
  const params = useParams<{ id: string }>()
  const query = useSearchParams()
  const [look] = useLook()
  const id = params?.id && params.id !== "new" ? params.id : null
  const ask = { orderId: query?.get("order") ?? "", itemId: query?.get("item") ?? "", organization: query?.get("organization") ?? "", warehouse: query?.get("warehouse") ?? "" }
  if (!look) return <Page><Back href={PRODUCTION_PAGE}>{t("title")}</Back><Wait /></Page>
  // A new one without an order begins with what was made; the table begins empty, as the program's does.
  if (!id && !ask.orderId && !ask.itemId && look === "simple") return <ChooseProduct ask={ask} />
  return <Read key={JSON.stringify([id, ask])} id={id} ask={ask} fresh={query?.get("posted") === "1"} />
}

/** «Что готово?» without an order: the products the workshop makes, or a new one. */
function ChooseProduct({ ask }: { ask: { organization: string; warehouse: string } }) {
  const t = useTranslations("erpWork.production")
  const router = useRouter()
  const problemText = useErpProblem()
  const [home, setHome] = useState<WorkshopHome | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    warehouseRequest<WorkshopHome>("/production").then((next) => { if (live) setHome(next) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText])
  return (
    <Page testId="production-choose">
      <Back href={PRODUCTION_PAGE}>{t("title")}</Back>
      <section className={cn(BLOCK, "space-y-5")}>
        <div className="flex flex-wrap items-center gap-4"><Picture name="production" size="lg" /><div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("make.title")}</h1><p className="text-muted-foreground">{t("choose.text")}</p></div></div>
        <Failed text={failed} />
        {!home ? !failed && <Wait /> : <GoodsSearch label={t("choose.find")} makes="product" testId="choose-product" first={home.products.map((one) => ({ ...one, note: one.composed ? t("choose.composed") : one.unit }))} onPick={(item) => router.replace(newProductionPage({ item: item.id, organization: ask.organization, warehouse: ask.warehouse }))} />}
      </section>
    </Page>
  )
}

function Read({ id, ask, fresh }: { id: string | null; ask: Parameters<typeof useProductionStart>[1]; fresh: boolean }) {
  const t = useTranslations("erpWork.production")
  const [look, setLook] = useLook()
  const { data, failed, again } = useProductionStart(id, ask)
  if (!data || !look) return <Page><Back href={PRODUCTION_PAGE}>{t("title")}</Back>{failed ? <Failed text={failed} /> : <Wait />}</Page>
  return <Opened key={data.saved?.updatedAt ?? "new"} start={data} look={look} setLook={setLook} fresh={fresh} again={again} />
}

function Opened({ start, look, setLook, fresh, again }: { start: ProductionStart; look: "simple" | "sheet"; setLook: (look: "simple" | "sheet") => void; fresh: boolean; again: () => void }) {
  const router = useRouter()
  const { saved } = start
  // The warehouse around a written report is read again with it: what it moved is part of the answer.
  const work = useProduction({ start, onSaved: () => { if (saved) again() } })
  const guard = useLeaveGuard(work.dirty)
  const [editing, setEditing] = useState(!saved || saved.state === "draft")
  const looks = <LookSwitch look={look} onChange={setLook} />
  const opened = (card: SeenProduction, posted: boolean) => router.replace(`${PRODUCTION_PAGE}/${card.id}${posted ? "?posted=1" : ""}`)
  return (
    <>
      {look === "sheet" ? <ProductionSheet work={work} looks={looks} onWrite={async (how, then) => {
        const card = await work.write(how)
        if (!card) return
        if (then === "close") router.push(PRODUCTION_PAGE)
        else if (!saved) opened(card, false)
      }} /> : editing && work.mayWrite && !work.marked
        ? <Make work={work} looks={looks} onStop={work.posted ? () => setEditing(false) : null} onDone={(card, how) => { if (how === "write") router.push(PRODUCTION_PAGE); else opened(card, true) }} />
        : <Text work={work} looks={looks} fresh={fresh} onEdit={() => setEditing(true)} />}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

// Being entered

function Make({ work, looks, onStop, onDone }: { work: ProductionWork; looks: ReactNode; onStop: (() => void) | null; onDone: (card: SeenProduction, how: "write" | "post") => void }) {
  const t = useTranslations("erpWork.production")
  const guide = useScreenGuide("production")
  const { order, products, busy, posted, saved } = work
  const { day } = useDays(work.frame.now.slice(0, 10), true)
  const page = useRef<HTMLDivElement>(null)
  const write = async (how: "write" | "post") => { const card = await work.write(how); if (card) onDone(card, how) }
  // What is missing may stand far above the button that was pressed.
  useEffect(() => { if (work.problems.length) page.current?.querySelector('[data-testid^="problem-"]')?.scrollIntoView?.({ block: "center" }) }, [work.problems])
  const about = order ? [t("make.order", { number: order.number }), order.customerName || t("orders.forStock")].join(" · ") : t("make.noOrder")
  return (
    <Page>
      <div ref={page} className="space-y-4">
        <Back href={PRODUCTION_PAGE}>{t("title")}</Back>
        <div className={TWO}>
          <div className="space-y-4">
            <section className={cn(BLOCK, "space-y-5")}>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-4"><Picture name="production" size="lg" /><div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="production-title">{saved ? t("make.titleOf", { number: shortNumber(saved.number), day: day(saved.date) }) : t("make.title")}</h1><p className="break-words text-muted-foreground">{about}</p><GuideButton guide={guide} /></div>{looks}</div>
                <When work={work} />
              </div>
              {guide.open && <GuidePanel guide={guide} />}
              <Failed text={work.failed} />
              {products.map((one) => <Made key={one.row.key} work={work} one={one} />)}
              {work.has("products") && <FieldProblem text={t("problems.products")} testId="problem-products" />}
            </section>
            <Materials work={work} />
            {work.short.length > 0 && <Shortage work={work} />}
          </div>
          <div className="space-y-4 @[62rem]:sticky @[62rem]:top-4">
            <WhatChanges work={work} />
            <PlanPrice work={work}>
              <Button className="min-h-13 w-full text-base" onClick={() => void write("post")} disabled={busy} data-testid="production-post">{busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Check className="size-5" aria-hidden />} {t(posted ? "make.again" : "make.accept")}</Button>
              {!posted && <Button variant="outline" className="min-h-12 w-full bg-card" onClick={() => void write("write")} disabled={busy} data-testid="production-draft">{t("make.draft")}</Button>}
              {onStop && <Button variant="ghost" className="min-h-12 w-full" onClick={onStop} disabled={busy} data-testid="production-stop">{t("make.stop")}</Button>}
            </PlanPrice>
          </div>
        </div>
      </div>
    </Page>
  )
}

/** The day, the warehouse and whose it is are the program's own until a person says otherwise. */
function When({ work }: { work: ProductionWork }) {
  const t = useTranslations("erpWork.production.when")
  const { moment } = useDays(work.frame.now.slice(0, 10))
  const { form, frame, saved } = work
  const wrong = work.has("warehouseId") || work.has("legalEntityId")
  const [asked, setAsked] = useState(!form.legalEntityId)
  const nameOf = (list: readonly { id: string; name: string }[], id: string | null) => list.find((one) => one.id === id)?.name ?? ""
  if (!asked && !wrong) return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground" data-testid="production-when">{[moment(form.date), nameOf(frame.warehouses, form.warehouseId), frame.legalEntities.length > 1 ? nameOf(frame.legalEntities, form.legalEntityId) : ""].filter(Boolean).join(" · ")}
      <button type="button" className={cn("min-h-8 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} onClick={() => setAsked(true)} data-testid="production-when-change">{t("change")}</button></p>
  )
  const SELECT = "mt-1.5 h-11 w-full rounded-lg border border-input bg-background px-3"
  return (
    <div className="grid gap-4 @[40rem]:grid-cols-2" data-testid="production-when-fields">
      <div><Label htmlFor="production-date">{t("day")}</Label><Input id="production-date" type="datetime-local" step={1} value={form.date} onChange={(event) => { const next = event.target.value; if (next) work.move({ date: next.length === 16 ? `${next}:00` : next }) }} className="mt-1.5 h-11" data-testid="production-date" /></div>
      <div><Label htmlFor="production-warehouse">{t("warehouse")}</Label><select id="production-warehouse" value={form.warehouseId ?? ""} onChange={(event) => work.move({ warehouseId: event.target.value || null })} className={SELECT} data-testid="production-warehouse"><option value="">{t("choose")}</option>{frame.warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{work.has("warehouseId") && <FieldProblem text={t("noWarehouse")} testId="problem-warehouseId" />}</div>
      {frame.legalEntities.length > 1 && <div><Label htmlFor="production-organization">{t("organization")}</Label><select id="production-organization" value={form.legalEntityId} disabled={Boolean(saved)} onChange={(event) => work.move({ legalEntityId: event.target.value })} className={SELECT} data-testid="production-organization"><option value="">{t("choose")}</option>{frame.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>{work.has("legalEntityId") && <FieldProblem text={t("noOrganization")} testId="problem-legalEntityId" />}</div>}
    </div>
  )
}

/** What is ready, and how many. */
function Made({ work, one }: { work: ProductionWork; one: ProductionWork["products"][number] }) {
  const t = useTranslations("erpWork.production.make")
  const problems = useTranslations("erpWork.production.problems")
  const { order } = work
  const { row } = one
  const [naming, setNaming] = useState(!row.itemId)
  const problem = work.problemOf(row.key) ?? (one.problem ? "quantity" : null)
  const first = work.products[0]?.row.key === row.key
  const name = row.itemName || (first ? work.frame.source?.name ?? "" : "")
  const take = (item: Named) => { setNaming(false); work.changeProduct(row.key, { itemId: item.id, itemName: item.name, unit: item.unit || row.unit }) }
  const left = order ? withUnit(order.left, order.unit || row.unit) : ""
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-muted/60 p-4" data-testid="production-made">
        <Badge name={name || "?"} />
        <div className="min-w-0 flex-1 basis-56"><h2 className="break-words text-xl font-extrabold leading-tight">{name}</h2><p className="text-sm leading-snug text-muted-foreground">{order && first ? t(some(order.handed) ? "leftText" : "orderText", { left, ordered: withUnit(order.ordered, order.unit || row.unit) }) : t("freeText")}</p>
          {!naming && row.itemId && !(order && some(order.handed)) && <button type="button" onClick={() => setNaming(true)} className={cn("min-h-8 text-left text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} data-testid="made-rename">{t("another")}</button>}</div>
        <span className="ml-auto flex items-center gap-2 max-sm:w-full max-sm:justify-end"><Quantity value={row.quantity} label={`${t("howMany")}: ${name}`} invalid={problem === "quantity"} onChange={(quantity) => work.changeProduct(row.key, { quantity })} testId="production-quantity" /><span className="min-w-8 text-muted-foreground">{row.unit}</span></span>
      </div>
      {(naming || !row.itemId) && <div className="space-y-2" data-testid="made-name"><p className="font-semibold">{t("whatIsIt", { name: work.frame.source?.name ?? "" })}</p><GoodsSearch label={t("find")} makes="product" testId="made-find" onPick={take} onClose={row.itemId ? () => setNaming(false) : undefined} /></div>}
      {problem === "itemId" && <FieldProblem text={problems("product")} testId="problem-product" />}
      {problem === "quantity" && <FieldProblem text={problems("quantity")} testId="problem-quantity" />}
      {first && work.over && order && (
        <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl border-2 p-3.5", work.has("over") ? "border-destructive" : "border-primary/50")} data-testid={work.has("over") ? "problem-over" : "production-over"}>
          <span className="min-w-0 flex-1 basis-60"><b className="block">{t("overTitle", { left, now: withUnit(work.pieces, row.unit) })}</b><span className="block text-sm text-muted-foreground">{t("overText")}</span></span>
          <Button type="button" variant={work.form.over ? "outline" : "default"} className={cn("min-h-11", work.form.over && "bg-card")} aria-pressed={work.form.over} onClick={() => work.change({ over: !work.form.over })} data-testid="production-over-yes">{work.form.over && <Check className="size-4" aria-hidden />} {t("overYes")}</Button>
        </div>
      )}
    </div>
  )
}

function Materials({ work }: { work: ProductionWork }) {
  const t = useTranslations("erpWork.production.materials")
  const modules = useOrgModules()
  const [adding, setAdding] = useState<"material" | "waste" | null>(null)
  const { materials, waste, frame } = work
  const composed = materials.some((one) => one.row.line)
  return (
    <section className={cn(BLOCK, "@container space-y-3")} data-testid="production-materials">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h2 className="text-xl font-extrabold leading-tight">{t("title")}</h2><p className="text-sm text-muted-foreground">{t(composed ? "filled" : "empty")}</p></div>
      {!materials.length && !frame.source?.composition.length && modules.has("manufacturing") && <p className="rounded-xl bg-muted/60 p-3.5 text-sm" data-testid="no-composition">{t("noComposition")} <Link href="/manufacturing/specs" className={cn("font-semibold hover:underline", GO)}>{t("writeComposition")}</Link></p>}
      {materials.length > 0 && <ul className="divide-y border-y">{materials.map((one) => <li key={one.row.key}><Material work={work} one={one} /></li>)}</ul>}
      {waste.length > 0 && <div className="space-y-2" data-testid="production-waste"><h3 className="font-bold">{t("wasteTitle")}</h3><ul className="divide-y border-y">{waste.map((one) => <li key={one.row.key}><Waste work={work} one={one} /></li>)}</ul></div>}
      {adding ? <GoodsSearch label={t(adding === "material" ? "findMaterial" : "findWaste")} makes="goods" testId={`add-${adding}`} onClose={() => setAdding(null)} onPick={(item) => { if (adding === "material") work.addMaterial(item); else work.addWaste(item); setAdding(null) }} /> : (
        <div className="flex flex-wrap gap-2.5"><Button type="button" variant="outline" className="min-h-11" onClick={() => setAdding("material")} data-testid="add-material-open"><Plus className="size-4" aria-hidden /> {t("another")}</Button><Button type="button" variant="outline" className="min-h-11" onClick={() => setAdding("waste")} data-testid="add-waste-open"><Plus className="size-4" aria-hidden /> {t("waste")}</Button></div>
      )}
    </section>
  )
}

/** One material: what the composition asks for, what the warehouse has, how much went. */
function Material({ work, one }: { work: ProductionWork; one: ProductionWork["materials"][number] }) {
  const t = useTranslations("erpWork.production.materials")
  const problems = useTranslations("erpWork.production.problems")
  const { row, norm, quantity } = one
  const naming = work.naming === row.key
  const setNaming = (on: boolean) => work.setNaming(on ? row.key : "")
  const problem = work.problemOf(row.key) ?? (quantity === null ? "quantity" : null)
  const held = row.itemId ? work.stock.get(row.itemId) ?? "0.000" : null
  const lack = row.itemId ? work.short.find((each) => each.itemId === row.itemId) : undefined
  const other = norm !== null && quantity !== null ? overNorm(quantity, norm) : null
  const differs = some(other)
  const name = row.itemName || row.line?.name || ""
  const open = naming || (!row.itemId && problem === "itemId")
  const swapped = row.line && row.itemName && row.line.itemId && row.line.itemId !== row.itemId
  return (
    <div className="space-y-2.5 py-3.5" data-testid={`material-${row.itemId ?? row.line?.name ?? row.key}`}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 @[30rem]:grid-cols-[auto_minmax(0,1fr)_auto] @[44rem]:grid-cols-[auto_minmax(0,1fr)_minmax(9rem,12rem)_auto]">
        <Badge name={name || "?"} size="sm" />
        <span className="min-w-0"><b className="block break-words leading-snug">{name}</b><span className="block text-sm text-muted-foreground">{swapped ? t("instead", { name: row.line!.name }) : norm !== null ? t("norm", { quantity: withUnit(norm, row.unit) }) : t("own")}</span>
          {row.line ? row.itemId && <button type="button" className={cn("min-h-8 text-left text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} aria-expanded={naming} onClick={() => setNaming(!naming)} data-testid={`material-replace-${row.itemId}`}>{t("replace")}<span className="sr-only">: {name}</span></button>
            : <button type="button" className={cn("min-h-8 text-left text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} onClick={() => work.remove("materials", row.key)} data-testid={`material-remove-${row.itemId ?? row.key}`}>{t("remove")}<span className="sr-only">: {name}</span></button>}</span>
        {held !== null ? <span className="space-y-1 @max-[44rem]:order-last @max-[44rem]:col-span-full"><span className="flex justify-between gap-2 text-sm text-muted-foreground"><span>{t("onStock")}</span><b className={cn("tabular-nums", lack ? "text-red-700 dark:text-red-300" : "text-foreground")}>{withUnit(held, row.unit)}</b></span><StockBar needed={quantity ?? "0"} stock={held} /></span>
          : <Button type="button" variant="outline" className="min-h-11 border-primary/60 @max-[44rem]:order-last @max-[44rem]:col-span-full" onClick={() => setNaming(true)} data-testid={`material-name-${row.line?.name ?? row.key}`}>{t("name")}</Button>}
        <span className="flex items-center justify-end gap-2 @max-[30rem]:col-span-full"><Quantity value={row.quantity} label={`${t("went")}: ${name}`} invalid={problem === "quantity"} onChange={(value) => work.changeMaterial(row.key, { quantity: value, byHand: true })} testId={`material-quantity-${row.itemId ?? row.key}`} /><span className="min-w-8 text-sm text-muted-foreground">{row.unit}</span>
        </span>
      </div>
      {open && <GoodsSearch label={t(row.itemId ? "findInstead" : "findName", { name: row.line?.name ?? name })} makes="goods" testId="name-material" onClose={() => setNaming(false)} onPick={(item) => { setNaming(false); work.nameMaterial(row.key, item) }} />}
      {lack ? <p className="flex flex-wrap items-baseline gap-x-3 text-sm" data-testid={`material-short-${row.itemId}`}><b className="text-red-700 dark:text-red-300">{t("lacks", { quantity: withUnit(lack.missing, row.unit) })}</b><span className="text-muted-foreground">{t("lacksText")}</span></p>
        : differs && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid={`material-differs-${row.itemId}`}><Tag tone="hot">{t(other!.startsWith("-") ? "less" : "more", { quantity: withUnit(other!.replace("-", ""), row.unit) })}</Tag><span className="text-muted-foreground">{t(other!.startsWith("-") ? "lessText" : "moreText")}</span>
          <button type="button" className={cn("min-h-8 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} onClick={() => work.changeMaterial(row.key, { quantity: plainQuantity(norm!), byHand: false })} data-testid={`material-norm-${row.itemId}`}>{t("asNorm")}</button></p>}
      {problem === "itemId" && <FieldProblem text={problems("material")} testId={`problem-material-${row.line?.name ?? row.key}`} />}
      {problem === "quantity" && <FieldProblem text={problems("quantity")} testId={`problem-material-${row.itemId ?? row.key}`} />}
    </div>
  )
}

function Waste({ work, one }: { work: ProductionWork; one: ProductionWork["waste"][number] }) {
  const t = useTranslations("erpWork.production.materials")
  const problems = useTranslations("erpWork.production.problems")
  const { row, figures } = one
  const problem = work.problemOf(row.key) ?? (one.problem ? (one.problem === "quantity" ? "quantity" : "amount") : null)
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 py-3.5" data-testid={`waste-${row.itemId}`}>
      <Badge name={row.itemName || "?"} size="sm" />
      <span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{row.itemName}</b><span className="block text-sm text-muted-foreground">{t("wasteText")}</span></span>
      <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <span className="flex items-center gap-2"><Quantity value={row.quantity} label={`${t("came")}: ${row.itemName}`} invalid={problem === "quantity"} onChange={(quantity) => work.changeWaste(row.key, { quantity })} testId={`waste-quantity-${row.itemId}`} /><span className="min-w-8 text-sm text-muted-foreground">{row.unit}</span></span>
        {work.sums && <label className="flex items-center gap-2 text-sm text-muted-foreground">{t("wastePrice")}<Input value={row.said === "price" ? row.price : figures ? plainQuantity(figures.price) : ""} inputMode="decimal" autoComplete="off" onFocus={(event) => event.currentTarget.select()} onChange={(event) => work.changeWaste(row.key, { price: event.target.value, said: "price" })} className="h-11 w-24 text-right text-base font-bold tabular-nums text-foreground" data-testid={`waste-price-${row.itemId}`} /></label>}
        <Button type="button" variant="ghost" className="size-11 p-0 text-muted-foreground" title={t("remove")} aria-label={`${t("remove")}: ${row.itemName}`} onClick={() => work.remove("waste", row.key)} data-testid={`waste-remove-${row.itemId}`}><Trash2 className="size-4" aria-hidden /></Button>
      </span>
      {problem && <div className="basis-full"><FieldProblem text={problems(problem === "quantity" ? "quantity" : "amount")} testId={`problem-waste-${row.itemId}`} /></div>}
    </div>
  )
}

/** «Чего не хватает и что сделать» (rule B-499b): nothing of it is done by the program itself. */
function Shortage({ work }: { work: ProductionWork }) {
  const t = useTranslations("erpWork.production.short")
  const problemText = useErpProblem()
  const router = useRouter()
  const { short, form, places, enough, order } = work
  const { day } = useDays(work.frame.now.slice(0, 10), true)
  const modules = useOrgModules()
  const [busy, setBusy] = useState("")
  const [failed, setFailed] = useState("")
  const [asked, setAsked] = useState<{ id: string; number: string } | null>(null)
  const made = work.products[0]?.row
  const nameOf = (itemId: string) => work.items[itemId]?.name ?? work.materials.find((one) => one.row.itemId === itemId)?.row.itemName ?? ""
  const unitOf = (itemId: string) => work.materials.find((one) => one.row.itemId === itemId)?.row.unit ?? ""
  // Another warehouse is offered when one of them holds something of everything that is short.
  const from = work.frame.warehouses.filter((one) => one.id !== form.warehouseId).map((one) => ({ ...one, lines: short.flatMap((each) => { const held = places[each.itemId]?.warehouses.find((place) => place.id === one.id)?.quantity; return held && some(held) ? [{ itemId: each.itemId, quantity: toUnits(held, SCALE.quantity) < toUnits(each.missing, SCALE.quantity) ? held : each.missing }] : [] }) })).filter((one) => one.lines.length > 0).sort((a, b) => b.lines.length - a.lines.length)[0]
  const coming = short.flatMap((one) => (places[one.itemId]?.coming ?? []).map((each) => ({ ...each, itemId: one.itemId })))
  const swap = work.materials.find((one) => one.row.line && short.some((each) => each.itemId === one.row.itemId))
  const partly = Boolean(some(enough) && made), choices = [partly, from, modules.has("procurement"), swap].filter(Boolean).length
  const act = async (name: string, run: () => Promise<void>) => { setBusy(name); setFailed(""); try { await run() } catch (error) { setFailed(problemText(error)) } finally { setBusy("") } }
  const lines = short.map((one) => ({ itemId: one.itemId, quantity: one.missing }))
  const ask = () => act("ask", async () => { setAsked((await warehouseRequest<{ request: { id: string; number: string } }>("/production/ask", { method: "POST", body: { ...(order ? { orderId: order.id } : {}), title: made?.itemName || work.frame.source?.name || t("title"), lines } })).request) })
  const bring = () => act("bring", async () => {
    const draft = await work.write("write")
    if (!draft) return
    const { document } = await warehouseRequest<{ document: { id: string } }>("/documents/transfer", { method: "POST", body: { legalEntityId: form.legalEntityId, warehouseId: from.id, toWarehouseId: form.warehouseId, comment: "", lines: from.lines } })
    router.push(`${BOOK_PAGES.transfer}/${document.id}`)
  })
  return (
    <section className={cn(BLOCK, "@container space-y-4 border-2", work.has("short") ? "border-destructive" : "border-primary/60")} data-testid={work.has("short") ? "problem-short" : "production-short"}>
      <div><h2 className="text-xl font-extrabold leading-tight">{t("title")}</h2><p className="text-muted-foreground">{short.map((one) => t("lacks", { name: nameOf(one.itemId), quantity: withUnit(one.missing, unitOf(one.itemId)) })).join(" · ")}</p></div>
      <div className={cn("grid gap-2.5 @[32rem]:grid-cols-2", choices === 3 && "@[48rem]:grid-cols-3")}>
        {partly && made && <Tile picture="count" name={t("part", { count: withUnit(enough, made.unit) })} text={t(order ? "partOrder" : "partText")} onPress={() => { work.changeProduct(made.key, { quantity: plainQuantity(enough) }); for (const one of work.materials) if (one.row.byHand && one.row.line) work.changeMaterial(one.row.key, { byHand: false, quantity: plainQuantity(fromUnits((toUnits(one.quantity ?? "0", SCALE.quantity) * toUnits(enough, SCALE.quantity)) / (toUnits(work.pieces, SCALE.quantity) || 1n), SCALE.quantity)) }) }} testId="short-part" />}
        {from && <Tile picture="transfer" name={busy === "bring" ? t("wait") : t("bring", { name: from.name })} text={t("bringText", { list: from.lines.map((one) => withUnit(one.quantity, unitOf(one.itemId))).join(", ") })} onPress={() => void bring()} testId="short-bring" />}
        {modules.has("procurement") && (asked ? <Tile picture="draft" name={t("askedName", { number: asked.number })} text={t("askedText")} href={`/procurement/requests/${asked.id}`} testId="short-asked" /> : <Tile picture="draft" name={busy === "ask" ? t("wait") : t("ask")} text={t("askText", { list: short.map((one) => withUnit(one.missing, unitOf(one.itemId))).join(", ") })} onPress={() => void ask()} testId="short-ask" />)}
        {swap && <Tile picture="own" name={t("swap")} text={t("swapText")} onPress={() => work.setNaming(swap.row.key)} testId="short-swap" />}
      </div>
      {failed && <Failed text={failed} />}
      {(coming.length > 0 || short.some((one) => places[one.itemId]?.warehouses.length)) && (
        <div className="space-y-2" data-testid="short-where"><h3 className="font-bold">{t("where")}</h3><ul className="grid gap-2 @[44rem]:grid-cols-2">
          {short.flatMap((one) => (places[one.itemId]?.warehouses ?? []).map((place) => <li key={`${one.itemId}-${place.id}`} className="flex items-center gap-3 rounded-xl bg-muted/60 p-2.5"><Picture name="stock" size="sm" /><span className="min-w-0 flex-1 break-words text-sm">{place.name}<span className="block text-muted-foreground">{nameOf(one.itemId)}</span></span><b className="whitespace-nowrap tabular-nums">{withUnit(place.quantity, unitOf(one.itemId))}</b></li>))}
          {coming.map((one, index) => <li key={index} className="flex items-center gap-3 rounded-xl bg-muted/60 p-2.5"><Picture name="receive" size="sm" /><span className="min-w-0 flex-1 break-words text-sm">{one.day ? t("coming", { day: day(one.day) }) : t("comingSoon")}<span className="block text-muted-foreground">{nameOf(one.itemId)}</span></span><b className="whitespace-nowrap tabular-nums">{withUnit(one.quantity, unitOf(one.itemId))}</b></li>)}
        </ul></div>
      )}
    </section>
  )
}

/** «Что изменится на складе?»: every material and what is made, before and after. */
function WhatChanges({ work, done = false }: { work: ProductionWork; done?: boolean }) {
  const t = useTranslations("erpWork.production.changes")
  const { stock, form } = work
  const moved = new Map<string, { name: string; unit: string; units: bigint }>()
  const add = (itemId: string | null, name: string, unit: string, quantity: string | null, sign: bigint) => { if (!itemId || !quantity || !some(quantity)) return; const before = moved.get(itemId); moved.set(itemId, { name, unit, units: (before?.units ?? 0n) + sign * toUnits(quantity, SCALE.quantity) }) }
  for (const one of work.materials) add(one.row.itemId, one.row.itemName, one.row.unit, one.quantity, -1n)
  for (const one of work.waste) add(one.row.itemId, one.row.itemName, one.row.unit, one.figures?.quantity ?? null, 1n)
  for (const one of work.products) add(one.row.itemId, one.row.itemName, one.row.unit, one.figures?.quantity ?? null, 1n)
  const rows = [...moved].filter(([, one]) => one.units !== 0n).map(([itemId, one]) => { const was = toUnits(stock.get(itemId) ?? "0", SCALE.quantity), text = (units: bigint) => fromUnits(units, SCALE.quantity); return { itemId, name: one.name, up: one.units > 0n, was: withUnit(text(was), ""), now: withUnit(text(was + one.units), one.unit), by: `${one.units > 0n ? "+" : "−"} ${withUnit(text(one.units < 0n ? -one.units : one.units), "")}`, bad: was + one.units < 0n } })
  return (
    <Block title={t(done ? "done" : "title")} testId="production-changes">
      {!rows.length || !form.warehouseId ? <p className="text-muted-foreground">{t("nothing")}</p> : <ul className="space-y-2">{[...rows.filter((one) => one.up), ...rows.filter((one) => !one.up)].map((one) => <Flow key={one.itemId} {...one} testId={`change-${one.itemId}`} />)}</ul>}
      {work.spentSum !== null && some(work.spentSum) && <div className="mt-4 space-y-1.5 border-t pt-3.5" data-testid="production-spent">
        <SumLine name={t("materials")}>{manat(work.spentSum)}</SumLine>
        {work.perPiece && <SumLine name={t("perPiece")} strong testId="production-per-piece">{manat(work.perPiece)}</SumLine>}
      </div>}
    </Block>
  )
}

/** The price what was made comes at until the month is closed (rules B-497, B-498). */
function PlanPrice({ work, children }: { work: ProductionWork; children: ReactNode }) {
  const t = useTranslations("erpWork.production.plan")
  const problems = useTranslations("erpWork.production.problems")
  const { products, sums, frame } = work
  const one = products[0]
  const wrong = one && (work.problemOf(one.row.key) === "amount" || one.problem === "price" || one.problem === "tooBig")
  const price = one?.figures ? fromUnits(toUnits(one.figures.price, SCALE.price), SCALE.price) : null
  const [asked, setAsked] = useState(false)
  const open = asked || wrong || !some(price)
  const planned = frame.source?.planned
  return (
    <section className={cn(BLOCK, "space-y-3.5", wrong && "border-2 border-destructive")} data-testid="production-plan">
      {sums && one && <>
        <div><h2 className="text-xl font-extrabold leading-tight">{some(price) && !open ? t("title", { price: manat(price!).replace(/ /g, "\u00a0"), unit: one.row.unit }) : t("ask", { unit: one.row.unit })}</h2><p className="mt-1 text-sm leading-snug text-muted-foreground">{t("text")}</p></div>
        {open ? <label className="block text-sm text-muted-foreground">{t("price")}<Input value={one.row.said === "price" ? one.row.price : price ? figure(price) : ""} inputMode="decimal" autoComplete="off" autoFocus={asked} onFocus={(event) => event.currentTarget.select()} onChange={(event) => work.changeProduct(one.row.key, { price: event.target.value, amount: "", said: "price" })} className="mt-1.5 h-12 text-right text-xl font-extrabold tabular-nums text-foreground" data-testid="production-price" /></label>
          : <p className="text-sm text-muted-foreground">{t(planned?.from === "last" ? "last" : planned?.from === "composition" ? "composition" : "own")} <button type="button" onClick={() => setAsked(true)} className={cn("min-h-8 font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} data-testid="production-price-change">{t("change")}</button></p>}
        {wrong && <FieldProblem text={problems("plan")} testId="problem-price" />}
        {some(work.planSum) && <SumLine name={t("whole")}>{manat(work.planSum)}</SumLine>}
      </>}
      <div className="space-y-2">{children}</div>
    </section>
  )
}

// As it is written

function Text({ work, looks, fresh, onEdit }: { work: ProductionWork; looks: ReactNode; fresh: boolean; onEdit: () => void }) {
  const t = useTranslations("erpWork.production")
  const words = useTranslations("erpDocuments")
  const modules = useOrgModules()
  const { frame, posted, marked, busy, commands, order } = work
  const saved = work.saved!
  const { day } = useDays(frame.now.slice(0, 10), true)
  const [more, setMore] = useState(false)
  const quiet = commands.filter((one): one is "unpost" | "mark" | "unmark" => one === "unpost" || one === "mark" || one === "unmark")
  const books = posted && modules.has("accounting")
  const first = saved.products[0]
  const spent = saved.lines.filter((line) => line.part === "material")
  return (
    <Page testId="production-text">
      <Back href={PRODUCTION_PAGE}>{t("title")}</Back>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-center gap-4">
          {posted ? <span className="grid size-16 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-8" aria-hidden /></span> : <Picture name="production" size="lg" />}
          <div className="min-w-0 flex-1 basis-60"><h1 className={cn("break-words text-2xl font-extrabold leading-tight sm:text-3xl", marked && "text-muted-foreground line-through")} role={fresh ? "status" : undefined} data-testid="production-title">{first ? t(posted ? "done.title" : "done.draft", { name: first.name, quantity: withUnit(first.quantity, first.unit) }) : t("last.empty")}</h1><p className="break-words text-muted-foreground">{[t("done.number", { number: shortNumber(saved.number) }), day(saved.date), saved.warehouseName, saved.order ? t("make.order", { number: saved.order.number }) : ""].filter(Boolean).join(" · ")}</p></div>
          {looks}
        </div>
        {marked && <p className="rounded-xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="production-marked">{words("markedHint")}</p>}
        <Failed text={work.failed} />
        {order && posted && some(order.left) && toUnits(order.left, SCALE.quantity) > toUnits(first?.quantity ?? "0", SCALE.quantity) && <p className="rounded-xl bg-primary/8 px-4 py-3" data-testid="order-rest">{t("done.rest", { left: withUnit(fromUnits(toUnits(order.left, SCALE.quantity) - toUnits(first?.quantity ?? "0", SCALE.quantity), SCALE.quantity), order.unit || first?.unit || "") })}</p>}
        {saved.comment && <p className="text-muted-foreground">{saved.comment}</p>}
      </section>
      <div className={TWO}>
        <div className="space-y-4">
          {posted && <WhatNext work={work} />}
          <Block title={t("done.materials")} testId="production-went" side={saved.spent !== null && <b className="whitespace-nowrap text-xl font-extrabold tabular-nums">{manat(saved.spent)}</b>}>
            {!spent.length ? <p className="text-muted-foreground">{t("done.noMaterials")}</p> : <ul className="divide-y">{saved.lines.filter((line) => line.part !== "product").map((line, index) => {
              const other = line.norm !== null ? overNorm(line.quantity, line.norm) : null
              return <li key={index} className="flex flex-wrap items-center gap-x-3.5 gap-y-1 py-3"><Badge name={line.itemName || "?"} size="sm" /><span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{line.itemName}</b><span className="block text-sm text-muted-foreground">{line.part === "waste" ? t("materials.wasteText") : line.norm === null ? t("materials.own") : some(other) ? t(other!.startsWith("-") ? "materials.less" : "materials.more", { quantity: withUnit(other!.replace("-", ""), line.unit) }) : t("done.asNorm")}</span></span><span className="ml-auto text-right"><b className="block whitespace-nowrap text-lg tabular-nums">{line.part === "waste" ? "+ " : ""}{withUnit(line.quantity, line.unit)}</b>{work.sums && (line.part === "waste" ? <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manat(line.amount)}</span> : saved.costs[line.itemId] && saved.lines.filter((each) => each.part === "material" && each.itemId === line.itemId).length === 1 && <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{manat(saved.costs[line.itemId])}</span>)}</span></li>
            })}</ul>}
            {posted && work.sums && saved.spent !== null && <p className="mt-3 rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground" data-testid="production-later">{t("done.later")}</p>}
          </Block>
          {books && <EntriesInPlace id={saved.id} version={saved.updatedAt} title={t("done.entries")} side={<Tag tone="good">{words("states.posted")}</Tag>} />}
        </div>
        <div className="space-y-4">
          <WhatChanges work={work} done={posted} />
          {work.editable && <Block title={t("done.wrong")} testId="production-wrong"><p className="mb-3.5 text-sm leading-snug text-muted-foreground">{t("done.wrongText")}</p><Button variant="outline" className="min-h-12 w-full text-base" onClick={onEdit} disabled={busy} data-testid="production-edit"><Pencil className="size-4" aria-hidden /> {t("done.edit")}</Button></Block>}
          {(quiet.length > 0 || books) && <div className="space-y-2">
            <Button variant="outline" className="min-h-11 w-full bg-card" aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="production-more">{t("done.more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></Button>
            {more && <div className="space-y-2" data-testid="production-quiet">
              {books && <Button asChild variant="outline" className="min-h-11 w-full bg-card"><Link href={entriesAddress(saved.id)} data-testid="production-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>}
              {quiet.map((one) => <Button key={one} variant="outline" className="min-h-11 w-full bg-card" disabled={busy} onClick={() => void work.pressState(one)} data-testid={`command-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
            </div>}
          </div>}
        </div>
      </div>
    </Page>
  )
}

/** What usually follows: a sale to the one who ordered, a transfer to the shop, the next report. */
function WhatNext({ work }: { work: ProductionWork }) {
  const t = useTranslations("erpWork.production.next")
  const router = useRouter()
  const problemText = useErpProblem()
  const [busy, setBusy] = useState("")
  const [failed, setFailed] = useState("")
  const saved = work.saved!, { order, frame } = work
  const made = saved.lines.filter((line) => line.part === "product")
  if (!made.length) return null
  const list = made.map((line) => withUnit(line.quantity, line.unit)).join(", ")
  const draft = async (kind: "sale" | "transfer") => {
    setBusy(kind)
    setFailed("")
    const lines = made.map((line, index) => ({ itemId: line.itemId, quantity: line.quantity, ...(kind === "sale" && index === 0 && order?.unitPrice ? { price: order.unitPrice } : {}) }))
    const body = { legalEntityId: saved.legalEntityId, warehouseId: saved.warehouseId, comment: "", lines }
    const send = (more: object) => warehouseRequest<{ document: { id: string } }>(`/documents/${kind}`, { method: "POST", body: { ...body, ...more } })
    try {
      // The customer of the deal may not be a counterparty of the books yet: the sale then asks who it is for.
      const { document } = kind === "sale" && order?.companyId ? await send({ operation: "goods", counterpartyId: order.companyId }).catch(() => send({ operation: "goods" })) : await send(kind === "sale" ? { operation: "goods" } : {})
      router.push(`${BOOK_PAGES[kind]}/${document.id}`)
    } catch (error) { setFailed(problemText(error)); setBusy("") }
  }
  return (
    <Block title={t("title")} testId="production-next">
      <div className={cn("grid gap-2.5", frame.warehouses.length > 1 ? "@[44rem]:grid-cols-3" : "@[44rem]:grid-cols-2")}>
        <Tile picture="sale" name={busy === "sale" ? t("wait") : t("sell")} text={order?.customerName ? t("sellTo", { name: order.customerName, list }) : t("sellText", { list })} onPress={() => void draft("sale")} testId="next-sale" />
        {frame.warehouses.length > 1 && <Tile picture="transfer" name={busy === "transfer" ? t("wait") : t("send")} text={t("sendText", { list })} onPress={() => void draft("transfer")} testId="next-transfer" />}
        <Tile picture="production" name={t("again")} text={t("againText")} href={PRODUCTION_PAGE} testId="next-production" />
      </div>
      {failed && <div className="mt-3"><Failed text={failed} /></div>}
    </Block>
  )
}

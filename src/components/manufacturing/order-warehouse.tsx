"use client"

/** An order of the workshop beside the warehouse (ERP card 047a, rule B-499a): what is left to hand over, its materials there, what a piece comes to. Only for a company with «Склад» and a person who opens it; everybody else sees the order as before. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Warehouse } from "lucide-react"
import { some, StockBar, withUnit } from "@/components/erp/production-parts"
import { warehouseRequest } from "@/components/erp/request"
import { Picture, useDays } from "@/components/erp/work-parts"
import { Chip, useWorkshopText } from "@/components/manufacturing/workshop"
import type { WorkshopOrder } from "@/components/manufacturing/types"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { SCALE, toUnits } from "@/lib/erp/document-math"
import { PRODUCTION_PAGE } from "@/lib/erp/documents"
import type { NeedGlance } from "@/lib/erp/production-source"
import type { OrderStand, ProductionGlance } from "@/lib/erp/production-store"

export interface Stand extends OrderStand { reports: ProductionGlance[]; mayWrite: boolean; sums: boolean }

/** `null` — no warehouse, no right to it, or it is not read yet. `version` changes — it is asked again. */
export function useOrderStand(orderId: string, version: unknown): Stand | null {
  const on = useOrgModules().has("warehouse")
  const [stand, setStand] = useState<Stand | null>(null)
  useEffect(() => {
    if (!on || !version) return
    let live = true
    warehouseRequest<{ documents: ProductionGlance[]; stand: OrderStand; mayWrite: boolean; sums: boolean }>(`/production?order=${encodeURIComponent(orderId)}`)
      .then(({ documents, stand: read, mayWrite, sums }) => { if (live) setStand({ ...read, reports: documents.filter((one) => one.state !== "marked"), mayWrite, sums }) })
      .catch(() => { if (live) setStand(null) })
    return () => { live = false }
  }, [on, orderId, version])
  return on && stand?.order ? stand : null
}

export const leftToHand = (stand: Stand | null) => (stand?.order && some(stand.order.left) ? withUnit(stand.order.left, stand.order.unit) : "")

/** «Сдать на склад»: a report that waits as a draft is opened, not written a second time. */
export function HandOver({ stand, early = false }: { stand: Stand; early?: boolean }) {
  const t = useTranslations("manufacturing.warehouse")
  const draft = stand.reports.find((one) => one.state === "draft")
  return <Button asChild variant={early ? "outline" : "default"} size={early ? "sm" : undefined}><Link href={draft ? `${PRODUCTION_PAGE}/${draft.id}` : `${PRODUCTION_PAGE}/new?order=${encodeURIComponent(stand.order!.id)}`} data-testid="hand-over"><Warehouse aria-hidden />{t(draft ? "openDraft" : early ? "handEarly" : "hand")}</Link></Button>
}

/** What was handed over already, and the way to hand over a part of it. */
export function HandedOver({ stand, open }: { stand: Stand; open: boolean }) {
  const t = useTranslations("manufacturing.warehouse")
  const { day } = useDays(undefined, true)
  const posted = stand.reports.filter((one) => one.state === "posted")
  const partly = open && stand.mayWrite && Boolean(leftToHand(stand)) && stand.order!.status === "in_work"
  if (!posted.length && !partly) return null
  return (
    <div className="space-y-2.5 border-t p-4 text-sm" data-testid="handed-over">
      {posted.length > 0 && <><p className="text-muted-foreground">{t("handed")}</p><ul className="space-y-1.5">{posted.map((one) => <li key={one.id}><Link href={`${PRODUCTION_PAGE}/${one.id}`} className="flex items-baseline justify-between gap-3 font-semibold text-primary underline-offset-4 hover:underline"><span>{day(one.date.slice(0, 10))}</span><span className="tabular-nums">{one.products[0] ? withUnit(one.products[0].quantity, one.products[0].unit) : ""}</span></Link></li>)}</ul></>}
      {partly && <HandOver stand={stand} early />}
    </div>
  )
}

/** The stages behind an order that is ready, in a row. */
export function StagesDone({ order }: { order: WorkshopOrder }) {
  const say = useWorkshopText()
  return (
    <ol className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2" data-testid="stages-done">
      {order.stages.map((stage) => <li key={stage.id} className="rounded-xl bg-emerald-600/12 px-3.5 py-2.5"><b className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300"><Check className="size-4 shrink-0" aria-hidden /><span className="min-w-0 break-words">{stage.name}</span></b><span className="block text-sm text-muted-foreground">{say.time(stage.actualMinutes ?? stage.plannedMinutes)}</span></li>)}
    </ol>
  )
}

/** How much of a material the warehouse has, how much of it the rest of the order takes. */
export function MaterialOnStock({ need }: { need: NeedGlance }) {
  const t = useTranslations("manufacturing.warehouse")
  if (!need.itemId) return <span className="text-[13px] text-muted-foreground">{t("unnamed")}</span>
  const lacks = toUnits(need.needed, SCALE.quantity) > toUnits(need.stock, SCALE.quantity)
  return <span className="block space-y-1"><span className="flex justify-between gap-2 text-[13px] text-muted-foreground"><span>{t("onStock")}</span><b className={lacks ? "tabular-nums text-red-700 dark:text-red-300" : "tabular-nums text-foreground"}>{withUnit(need.stock, need.unit)}</b></span><StockBar needed={need.needed} stock={need.stock} /></span>
}

/** «Во что обходится одна штука?»: the materials by what the warehouse paid for them, the work by the plan. A material without a price there — nothing is said rather than a part of it. */
export function PieceCost({ order, stand }: { order: WorkshopOrder; stand: Stand }) {
  const t = useTranslations("manufacturing.warehouse")
  const say = useWorkshopText()
  const { cost, quantity } = order
  if (!cost || !stand.sums || cost.currency !== "AZN" || !order.materials.length || !(quantity > 0)) return null
  const prices = order.materials.map((material) => stand.costs[stand.order!.needs.find((one) => one.materialId === material.id)?.itemId ?? ""])
  if (prices.some((price) => !price)) return null
  const round = (value: number) => Math.round(value * 100) / 100
  const materials = round(order.materials.reduce((sum, material, index) => sum + material.needed * Number(prices[index]), 0) / quantity)
  const work = cost.plan.work === null ? null : round(cost.plan.work / quantity), whole = round(materials + (work ?? 0))
  const price = cost.revenue === null ? null : round(cost.revenue / quantity), stays = price === null ? null : round(price - whole)
  const row = (picture: string, name: string, value: string) => <li className="flex items-center gap-3 py-2.5"><Picture name={picture} size="sm" /><span className="min-w-0 flex-1 text-sm leading-snug">{name}</span><b className="whitespace-nowrap tabular-nums">{value}</b></li>
  return (
    <section className="rounded-xl border bg-card p-4" data-testid="piece-cost">
      <h2 className="text-base font-bold leading-snug">{t("piece", { unit: order.unit || t("pieceUnit") })}</h2>
      <ul className="mt-1.5 divide-y">{row("stock", t("materials"), say.money(materials, cost.currency))}{work !== null && row("cost", t("work", { time: say.time(Math.round(cost.plan.minutes / quantity)) }), say.money(work, cost.currency))}</ul>
      <p className="flex items-baseline justify-between gap-3 border-t pt-3"><b>{t(work === null ? "onlyMaterials" : "plan")}</b><b className="text-2xl tabular-nums tracking-tight">{say.money(whole, cost.currency)}</b></p>
      {price !== null && stays !== null && <p className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{t("price", { sum: say.money(price, cost.currency) })}</span><Chip tint={stays < 0 ? "bad" : "ok"}>{stays < 0 ? "−" : "+"} {say.money(Math.abs(stays), cost.currency)}</Chip></p>}
    </section>
  )
}

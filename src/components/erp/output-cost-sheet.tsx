"use client"

/** «Себестоимость выпущенной продукции» and «Калькуляция себестоимости» (ERP card 047b, rule B-516): the two sheets of the program, in its columns and words. */
import { Fragment } from "react"
import { useTranslations } from "next-intl"
import { figure } from "@/components/erp/payment-parts"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { COST_SORTS } from "@/lib/erp/output-cost"
import type { OutputView } from "@/lib/erp/output-view-store"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

const HEAD = "border-b px-3 py-2 text-left align-bottom font-semibold", CELL = "px-3 py-2 align-top", SUM = "whitespace-nowrap text-right tabular-nums"
const units = (sum: string) => toUnits(sum, SCALE.money)
const less = (a: string, b: string) => fromUnits(units(a) - units(b), SCALE.money)

export function OutputCostSheet({ view }: { view: OutputView }) {
  const t = useTranslations("erpWork.outputCost")
  const s = useTranslations("erpWork.outputCost.sheet")
  const nameOf = (group: string) => group || s("noGroup")
  return (
    <div className="space-y-4">
      <section className="overflow-x-auto rounded-xl border bg-card" data-testid="output-sheet">
        <h2 className="border-b px-4 py-3 font-semibold">{s("output")}</h2>
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="bg-muted/50"><tr>{(["account", "group", "gathered", "unfinished", "included"] as const).map((key, index) => <th key={key} className={cn(HEAD, index > 1 && "text-right")}>{s(key)}</th>)}<th className={HEAD}>{s("product")}</th>{(["plan", "coefficient", "actual", "difference"] as const).map((key) => <th key={key} className={cn(HEAD, "text-right")}>{s(key)}</th>)}</tr></thead>
          <tbody>
            {view.groups.length === 0 && <tr><td colSpan={10} className="px-4 py-6 text-center text-muted-foreground">{s("nothing")}</td></tr>}
            {view.groups.map((group) => {
              const rows = group.itemGroupId ? view.rows.filter((row) => row.account === group.account && row.group === group.name) : []
              return (
                <Fragment key={`${group.account}|${group.itemGroupId}`}>
                  <tr className="border-t bg-muted/30 font-semibold"><td className={CELL}>{group.account}</td><td className={CELL}>{nameOf(group.name)}</td><td className={cn(CELL, SUM)}>{figure(group.cost)}</td><td className={cn(CELL, SUM)}>{figure(group.stays)}</td><td className={cn(CELL, SUM)}>{figure(less(group.cost, group.stays))}</td><td className={CELL} colSpan={5} /></tr>
                  {rows.map((row) => <tr key={row.itemId} className="border-t"><td colSpan={5} /><td className={CELL}>{row.name}</td><td className={cn(CELL, SUM)}>{figure(row.plan)}</td><td className={cn(CELL, SUM)}>{row.coefficient.replace(".", ",")}</td><td className={cn(CELL, SUM)} data-testid={`sheet-actual-${row.itemId}`}>{figure(row.actual)}</td><td className={cn(CELL, SUM)}>{figure(row.difference)}</td></tr>)}
                </Fragment>
              )
            })}
          </tbody>
          <tfoot><tr className="border-t-2 font-bold"><td className={CELL} colSpan={2}>{t("total")}</td><td className={cn(CELL, SUM)}>{figure(view.spent)}</td><td className={cn(CELL, SUM)}>{figure(view.stays)}</td><td className={cn(CELL, SUM)}>{figure(view.included)}</td><td colSpan={5} /></tr></tfoot>
        </table>
      </section>
      <section className="overflow-x-auto rounded-xl border bg-card" data-testid="output-calculation">
        <h2 className="border-b px-4 py-3 font-semibold">{s("calculation")}</h2>
        <table className="w-full min-w-[48rem] text-sm">
          <thead className="bg-muted/50"><tr><th className={HEAD}>{s("productOrArticle")}</th><th className={HEAD}>{s("material")}</th>{(["quantity", "price", "sum"] as const).map((key) => <th key={key} className={cn(HEAD, "text-right")}>{s(key)}</th>)}</tr></thead>
          <tbody>
            {view.products.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">{s("nothing")}</td></tr>}
            {view.products.map((one) => (
              <Fragment key={one.itemId}>
                <tr className="border-t bg-muted/30 font-semibold"><td className={CELL} colSpan={2}>{one.name}</td><td className={cn(CELL, SUM)}>{plainQuantity(one.quantity)} {one.unit}</td><td className={cn(CELL, SUM)}>{figure(one.price)}</td><td className={cn(CELL, SUM)}>{figure(one.actual)}</td></tr>
                {[...one.pieces].sort((a, b) => COST_SORTS.indexOf(a.sort) - COST_SORTS.indexOf(b.sort)).map((piece) => (
                  <tr key={piece.key} className="border-t"><td className={CELL}>{piece.sort === "before" ? t("sorts.before") : piece.article || t(`sorts.${piece.sort}`)}</td><td className={CELL}>{piece.waste ? t("waste", { name: piece.name }) : piece.name}</td><td className={cn(CELL, SUM)}>{piece.quantity ? `${plainQuantity(piece.quantity).replace(/^-/, "−")} ${piece.unit}` : ""}</td><td className={cn(CELL, SUM)}>{piece.price ? figure(piece.price) : ""}</td><td className={cn(CELL, SUM)}>{figure(piece.amount)}</td></tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
        {view.groups.some((one) => /[1-9]/.test(one.stays)) && <p className="border-t px-4 py-3 text-sm" data-testid="sheet-unfinished">{s("inWork", { sum: figure(view.stays) })}</p>}
      </section>
    </div>
  )
}

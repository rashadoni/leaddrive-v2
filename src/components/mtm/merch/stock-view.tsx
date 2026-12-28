"use client"

import { useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Chips, ExcelButton, Panel, StoreSearch, useMore } from "@/components/mtm/merch/merch-bits"
import { matches, type MerchBoard } from "@/components/mtm/merch/merch-client"
import { useDayTime } from "@/components/mtm/planogram/use-day-time"
import { brandsOf, runOut } from "@/lib/mtm/merch/model"
import { cn } from "@/lib/utils"

const LOW = 3

/** Pharmacies down, the brand's products across: what was there on the last visit and how it moved. */
export function StockView({ board }: { board: MerchBoard }) {
  const t = useTranslations("mtmMerch")
  const dayTime = useDayTime()
  const brands = useMemo(() => brandsOf(board.products), [board.products])
  const [chosen, setChosen] = useState("")
  const [query, setQuery] = useState("")
  const [onlyOut, setOnlyOut] = useState(false)
  const brand = brands.includes(chosen) ? chosen : brands[0] ?? ""
  const products = board.products.filter((product) => product.brand === brand)
  const out = runOut(products, board.stock)
  const found = board.stock.filter((row) => products.some((product) => row.cells[product.id])
    && (!onlyOut || products.some((product) => row.cells[product.id]?.quantity === 0)) && matches(query, row.customerName, row.address))
  const { rows, more } = useMore(found)
  return (
    <Panel title={t("stock.title")} note={t("stock.note")} actions={<ExcelButton part="stock" />}>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Chips label={t("col.brand")} value={brand} options={brands.map((value) => ({ value, text: value }))} onChange={setChosen} />
        <Chips label={t("stock.show")} value={onlyOut ? "out" : "all"} options={[{ value: "all", text: t("all") }, { value: "out", text: t("stock.onlyOut") }]} onChange={(value) => setOnlyOut(value === "out")} />
        <div className="ml-auto max-sm:w-full"><StoreSearch value={query} onChange={setQuery} /></div>
      </div>
      {out.length ? (
        <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-200">
          <span className="font-semibold">{t("stock.runOut")}</span> {out.slice(0, 5).map((product) => t("stock.runOutIn", { name: product.name, count: product.stores })).join(", ")}
        </p>
      ) : null}
      {rows.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left align-bottom text-muted-foreground">
                <th scope="col" className="sticky left-0 z-10 bg-card py-2 pr-3 font-medium">{t("col.store")}</th>
                {products.map((product) => <th key={product.id} scope="col" className="min-w-24 px-2 py-2 text-center font-medium">{product.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.customerId} className="border-b border-border last:border-0">
                  <th scope="row" className="sticky left-0 z-10 min-w-40 max-w-64 bg-card py-2.5 pr-3 text-left font-normal">
                    <span className="block font-semibold">{row.customerName}</span>
                    <span className="block text-xs text-muted-foreground">{row.agentName}, {dayTime(row.at)}</span>
                  </th>
                  {products.map((product) => {
                    const cell = row.cells[product.id]
                    const moved = cell && cell.previous !== null ? cell.quantity - cell.previous : null
                    return (
                      <td key={product.id} className="px-2 py-2.5 text-center tabular-nums">
                        {cell ? (
                          <>
                            <span className={cn("inline-block min-w-11 rounded-lg px-2 py-1 font-bold", cell.quantity === 0 ? "bg-red-700 text-white" : cell.quantity <= LOW ? "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100" : "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100")}>
                              {cell.quantity === 0 ? t("stock.none") : cell.quantity}
                            </span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">{moved === null ? t("stock.first") : moved === 0 ? t("stock.same") : `${moved > 0 ? "+" : "−"}${Math.abs(moved)}`}</span>
                          </>
                        ) : <span className="text-xs text-muted-foreground">{t("notChecked")}</span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="mt-6 pb-4 text-center text-sm text-muted-foreground">{board.stock.length ? t("nothingFound") : t("stock.empty")}</p>}
      {more}
    </Panel>
  )
}

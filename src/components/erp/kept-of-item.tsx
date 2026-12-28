"use client"

/** Who an item is kept for, in its story on «Остатки» (ERP card 047f, rule B-621): nothing is drawn while it is kept for nobody. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { withUnit } from "@/components/erp/production-parts"
import { warehouseRequest } from "@/components/erp/request"
import { useDays } from "@/components/erp/work-parts"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { ReservedShelf } from "@/lib/erp/reserve-store"

export function KeptOfItem({ itemId, places, unit }: { itemId: string; places: readonly { quantity: string }[]; unit: string }) {
  const t = useTranslations("erpWork.reserve")
  const { day } = useDays()
  const [shelf, setShelf] = useState<{ of: string; rows: ReservedShelf["rows"] } | null>(null)
  useEffect(() => {
    let live = true
    warehouseRequest<ReservedShelf>(`/reserved?${new URLSearchParams({ item: itemId })}`).then(({ rows }) => { if (live) setShelf({ of: itemId, rows }) }).catch(() => { if (live) setShelf(null) })
    return () => { live = false }
  }, [itemId])
  const rows = shelf?.of === itemId ? shelf.rows.map((row) => ({ ...row, line: row.lines.find((line) => line.itemId === itemId)! })) : []
  if (!rows.length) return null
  const free = places.reduce((sum, one) => sum + toUnits(one.quantity, SCALE.quantity), 0n) - rows.reduce((sum, row) => sum + toUnits(row.line.kept, SCALE.quantity), 0n)
  return (
    <div data-testid="kept-of-item">
      <h3 className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2 font-bold"><Link href="/warehouse/reserved" className="hover:underline">{t("item.title")}</Link><span className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">{t("item.free", { free: withUnit(fromUnits(free > 0n ? free : 0n, SCALE.quantity), unit) })}</span></h3>
      <ul className="space-y-1.5 text-sm">{rows.map((row) => <li key={row.id} className="flex items-baseline justify-between gap-3"><span className="min-w-0 break-words">{t("refused.row", { customer: row.counterparty, day: day(row.until) })}</span><b className="whitespace-nowrap tabular-nums">{withUnit(row.line.kept, unit)}</b></li>)}</ul>
    </div>
  )
}

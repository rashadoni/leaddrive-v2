"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { VinylArt } from "@/components/mtm/merch/merch-art"
import { CheckPhoto, Chips, ExcelButton, Panel, Status, StoreSearch, useMore, type Tone } from "@/components/mtm/merch/merch-bits"
import { matches, type MerchBoard } from "@/components/mtm/merch/merch-client"
import { useDayTime } from "@/components/mtm/planogram/use-day-time"
import { VINYL_CONDITIONS, vinylTotals, type VinylCondition } from "@/lib/mtm/merch/model"

const TONE: Record<VinylCondition, Tone> = { GOOD: "good", WORN: "warn", REPLACE: "bad" }
const FILL: Record<VinylCondition, string> = { GOOD: "bg-emerald-600", WORN: "bg-amber-500", REPLACE: "bg-red-600" }

export function VinylView({ board }: { board: MerchBoard }) {
  const t = useTranslations("mtmMerch")
  const dayTime = useDayTime()
  const [condition, setCondition] = useState<VinylCondition | "all">("all")
  const [query, setQuery] = useState("")
  const totals = vinylTotals(board.vinyls)
  const found = board.vinyls.filter((row) => (condition === "all" || row.condition === condition) && matches(query, row.customerName, row.address, row.comment))
  const { rows, more } = useMore(found)
  return (
    <Panel title={t("vinyl.title")} note={t("vinyl.note")} actions={<ExcelButton part="vinyl" />}>
      {totals.total ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
          <p className="flex items-center gap-3"><strong className="text-5xl font-extrabold leading-none tabular-nums tracking-tight">{totals.total}</strong><span className="text-sm">{t("vinyl.inStores", { count: board.vinyls.filter((row) => row.quantity > 0).length })}</span></p>
          <div className="min-w-60 flex-1">
            <div className="flex h-6 overflow-hidden rounded-lg" aria-hidden="true">{VINYL_CONDITIONS.map((value) => <i key={value} className={FILL[value]} style={{ width: `${(100 * totals[value]) / totals.total}%` }} />)}</div>
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">{VINYL_CONDITIONS.map((value) => <Status key={value} tone={TONE[value]}>{t(`vinyl.${value}`)}: {totals[value]}</Status>)}</p>
          </div>
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Chips label={t("col.condition")} value={condition} options={[{ value: "all" as const, text: t("all") }, ...VINYL_CONDITIONS.map((value) => ({ value, text: t(`vinyl.${value}`) }))]} onChange={setCondition} />
        <div className="ml-auto max-sm:w-full"><StoreSearch value={query} onChange={setQuery} /></div>
      </div>
      {rows.length ? (
        <ul className="mt-4 grid gap-3 md:grid-cols-2">
          {rows.map((row) => (
            <li key={row.customerId} className="flex overflow-hidden rounded-xl border border-border">
              <CheckPhoto url={row.photoUrl} onWay={row.photoOnWay} alt={t("vinyl.photoOf", { name: row.customerName })} className="w-32 shrink-0 self-stretch" fallback={<VinylArt condition={row.condition} count={row.quantity} className="h-full min-h-28 w-full" />} />
              <div className="min-w-0 flex-1 space-y-1 p-3 text-sm">
                <p className="font-semibold">{row.customerName}</p>
                <p className="flex flex-wrap items-center gap-x-3"><span className="font-bold tabular-nums">{t("vinyl.count", { count: row.quantity })}</span>{row.condition ? <Status tone={TONE[row.condition]}>{t(`vinyl.${row.condition}`)}</Status> : null}</p>
                {row.comment ? <p className="whitespace-pre-line break-words">{row.comment}</p> : null}
                <p className="text-xs text-muted-foreground">{row.agentName}, {dayTime(row.at)}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-6 pb-4 text-center text-sm text-muted-foreground">{board.vinyls.length ? t("nothingFound") : t("vinyl.empty")}</p>}
      {more}
    </Panel>
  )
}

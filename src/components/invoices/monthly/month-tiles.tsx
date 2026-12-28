"use client"

/** The months of an invoice that writes itself: a tile each, and under them what the pressed one says and what to do about it. */
import { useState } from "react"
import Link from "next/link"
import { Bell } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/format-date"
import { byMonth, type MonthlyCard, type MonthTile } from "@/lib/invoices/monthly"
import { cn } from "@/lib/utils"
import { PANEL } from "../board/kit"
import type { MonthlyWords } from "./words"

const LOOK: Record<MonthTile["state"], { box: string; word: string }> = {
  paid: { box: "border-transparent bg-[#dff4e8] dark:bg-emerald-500/15", word: "text-[#0e6a40] dark:text-emerald-300" },
  late: { box: "border-transparent bg-[#fdeae8] dark:bg-red-500/15", word: "text-red-700 dark:text-red-300" },
  wait: { box: "border-transparent bg-[#fff1d6] dark:bg-amber-500/15", word: "text-[#7a4a00] dark:text-amber-300" },
  draft: { box: "border-transparent bg-[#fff1d6] dark:bg-amber-500/15", word: "text-[#7a4a00] dark:text-amber-300" },
  off: { box: "bg-muted/50", word: "text-muted-foreground" },
  skipped: { box: "bg-card", word: "text-muted-foreground" },
  none: { box: "bg-card", word: "text-muted-foreground" },
  coming: { box: "border-dashed border-foreground/35 bg-card", word: "text-muted-foreground" },
  passes: { box: "border-dashed border-foreground/35 bg-card", word: "text-muted-foreground" },
}

export function MonthTiles({ card, words, canWrite, onGiveBack }: { card: MonthlyCard; words: MonthlyWords; canWrite: boolean; onGiveBack: (day: string) => void }) {
  const { t, locale, round, day, inDay, monthName, up } = words
  // What needs somebody first: the last late one, else the one that comes next.
  const asked = [...card.tiles].reverse().find((tile) => tile.state === "late") ?? card.tiles.find((tile) => tile.state === "coming" || tile.state === "passes") ?? card.tiles.at(-1)
  const [pressed, setPressed] = useState<string | null>(null)
  const picked = card.tiles.find((tile) => tile.day === pressed) ?? asked
  if (card.tiles.length === 0 || !picked) return null
  const months = byMonth(card)
  const years = [...new Set(card.tiles.map((tile) => tile.day.slice(0, 4)))]
  const name = (at: string) => (months ? monthName(at) : formatDate(new Date(`${at}T00:00:00.000Z`), locale, { day: "numeric", month: "short", timeZone: "UTC" }))
  const word = (tile: MonthTile) => (tile.state === "coming" ? round(tile.amount, card.currency) : tile.state === "late" ? t("tiles.late", { days: tile.late }) : t(`tiles.${tile.state}`))
  const { invoice } = picked
  const facts = { number: invoice?.number ?? "", day: day(picked.day), due: invoice?.dueDate ? day(invoice.dueDate) : "—", days: picked.late }
  const text = picked.state === "paid" ? invoice?.paidAt ? t("tiles.paidText", { ...facts, paid: day(invoice.paidAt) }) : t("tiles.paidPlain", facts)
    : picked.state === "coming" ? t(card.sends ? "tiles.comingGoes" : "tiles.comingWaits", { day: inDay(picked.day) })
    : picked.state === "passes" ? t("tiles.passesText", { day: inDay(picked.day) })
    : picked.state === "skipped" || picked.state === "none" ? t(`tiles.${picked.state}Text`, { day: day(picked.day) })
    : t(`tiles.${picked.state}Text`, facts)
  return (
    <section className={cn(PANEL, "grid gap-4 p-4 @[760px]:p-5")} data-testid="monthly-tiles">
      <h2 className="text-[19px] font-bold leading-tight tracking-tight">{t(months ? "tiles.months" : "tiles.bills")}</h2>
      {years.map((year) => (
        <div key={year} className="grid gap-1.5 @[640px]:grid-cols-[52px_minmax(0,1fr)] @[640px]:gap-3">
          <b className="font-semibold text-muted-foreground tabular-nums @[640px]:pt-5">{year}</b>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2">
            {card.tiles.filter((tile) => tile.day.startsWith(year)).map((tile) => (
              <button key={tile.day} type="button" data-testid={`tile-${tile.day}`} data-state={tile.state} aria-pressed={tile === picked} onClick={() => setPressed(tile.day)}
                className={cn("grid min-h-[62px] content-center justify-items-center gap-0.5 rounded-[15px] border px-2 py-2 text-center transition-shadow hover:border-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:shadow-[0_0_0_2px_hsl(var(--foreground))]", LOOK[tile.state].box)}>
                <span className="text-[14.5px] font-semibold leading-tight">{name(tile.day)}</span>
                <span className={cn("text-[13px] font-medium leading-tight tabular-nums", LOOK[tile.state].word)}>{word(tile)}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-t pt-3" aria-live="polite">
        <p className="min-w-0 text-[15px] text-muted-foreground" data-testid="tile-text">{up(text)}</p>
        {picked.state === "passes" ? canWrite && <Button variant="outline" className="h-11 !rounded-xl" onClick={() => onGiveBack(picked.day)}>{t("tiles.giveBack")}</Button>
          : invoice && (picked.state === "late" && canWrite ? <Button asChild variant="outline" className="h-11 !rounded-xl border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-500/40 dark:bg-orange-500/10 dark:text-orange-300"><Link href={`/invoices/${invoice.id}?remind=1`} data-testid="tile-remind"><Bell aria-hidden />{t("tiles.remind")}</Link></Button>
          : <Button asChild variant="outline" className="h-11 !rounded-xl"><Link href={picked.state === "draft" && canWrite ? `/invoices/${invoice.id}?send=1` : `/invoices/${invoice.id}`} data-testid="tile-open">{t(picked.state === "draft" && canWrite ? "tiles.send" : "tiles.open")}</Link></Button>)}
      </div>
    </section>
  )
}

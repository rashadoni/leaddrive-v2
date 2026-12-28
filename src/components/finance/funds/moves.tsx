"use client"

/** «Nə olub?»: what came into the envelopes and what was taken, the newest first; what was taken back is not told of. */
import { useState } from "react"
import Link from "next/link"
import { ArrowDown, ArrowUp } from "lucide-react"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { EnvelopeMove } from "@/lib/finance/envelopes/types"
import { cn } from "@/lib/utils"
import { useEnvelopeWords } from "./kit"

const STEP = 6

export function Moves({ moves, names, currency, today }: { moves: readonly EnvelopeMove[]; /** On the common list: whose movement it is. */ names?: ReadonlyMap<string, { name: string; currency: string }>; currency: string; today: string }) {
  const { t, money, day, how } = useEnvelopeWords()
  const [shown, setShown] = useState(STEP)
  return (
    <section className={cn(PANEL, "p-4 @[760px]:p-5")} data-testid="envelope-moves">
      <h2 className="flex items-center gap-3 text-[18px] font-bold tracking-tight">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/kabinet/clock.svg" alt="" className="h-9 w-9" />{t("moves.title")}
      </h2>
      {moves.length === 0 ? <p className="pt-3 text-[15px] text-muted-foreground">{t("moves.none")}</p> : (
        <ul className="mt-1.5 divide-y">
          {moves.slice(0, shown).map((move) => {
            const [into, of] = [move.amount > 0, names?.get(move.envelopeId)?.currency ?? currency]
            const text = how(move.how, of)
            return (
              <li key={move.id} className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 py-2.5" data-testid="envelope-move">
                <span aria-hidden className={cn("grid h-10 w-10 place-items-center rounded-full [&_svg]:h-[18px] [&_svg]:w-[18px]", into ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300" : "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300")}>{into ? <ArrowDown /> : <ArrowUp />}</span>
                <div className="min-w-0">
                  <b className="block text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{names?.get(move.envelopeId)?.name ?? t(into ? "moves.in" : "moves.out")}</b>
                  {move.how.kind === "paid" ? <Link href={move.how.href} className="text-[14px] leading-snug text-muted-foreground underline underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground">{text}</Link> : <span className="block text-[14px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{text}</span>}
                </div>
                <div className="text-right">
                  <b className={cn("block whitespace-nowrap text-[15.5px] font-bold tabular-nums", into && "text-emerald-700 dark:text-emerald-400")}>{into ? "+" : "−"}{money(Math.abs(move.amount), of)}</b>
                  <time className="text-[13px] text-muted-foreground">{move.on === today ? t("today") : day(move.on)}</time>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {moves.length > shown && <Button variant="outline" className="mt-2 h-10 !rounded-xl" data-testid="moves-more" onClick={() => setShown(moves.length)}>{t("moves.more", { count: moves.length - shown })}</Button>}
    </section>
  )
}

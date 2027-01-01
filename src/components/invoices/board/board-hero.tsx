"use client"

/**
 * The dark band over the list: what the customers owe, how much of it is late and for how long, and one press that writes
 * to everybody late (docs/mockups/invoices). Each currency is its own figure: they are never added.
 */
import { useState } from "react"
import { Bell, Check } from "lucide-react"
import type { AgeBucket } from "@/lib/invoices/board"
import type { BoardAnswer } from "@/lib/invoices/board-store"
import { cn } from "@/lib/utils"
import { HERO, LIGHT, QUIET, useInvoiceWords } from "./kit"
import { PickLate } from "./pick-late"

const COLUMN = ["#ffe3cf", "#ffc05c", "#f58a3c", "#e8503c"]

export function BoardHero({ board, age, canWrite, picking: asked = false, onAge, onDone }: { board: BoardAnswer; /** Opened on «Kimə xatırladaq?»: the page of WhatsApp reminders sends here. */ picking?: boolean; age: AgeBucket | null; canWrite: boolean; onAge: (age: AgeBucket | null, currency: string) => void; onDone: () => void }) {
  const { t, money } = useInvoiceWords()
  const [picking, setPicking] = useState(asked && canWrite)
  const [main, ...others] = board.debts
  if (!main) {
    return (
      <section className={HERO} data-testid="board-hero">
        <div className="flex flex-col gap-1.5 p-5 @[760px]:p-7">
          <h2 className="text-[26px] font-bold leading-tight tracking-tight">{t("hero.nothing")}</h2>
          <p className="text-[#dcc9ba]">{t("hero.nothingWhy")}</p>
        </div>
      </section>
    )
  }
  const total = money(main.total, main.currency)
  const highest = Math.max(...main.ages, 0.01)
  return (
    <section className={HERO} data-testid="board-hero" data-tour-id="invoices-stats">
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,350px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,430px)] @[1010px]:p-7">
        {picking ? <PickLate onClose={() => setPicking(false)} onDone={() => { setPicking(false); onDone() }} /> : (
          <div className="flex flex-col items-start justify-center gap-2">
            <p className="text-[#dcc9ba]">{t("hero.owe")}</p>
            <strong className={cn("whitespace-nowrap text-[38px] font-bold leading-none tracking-[-0.035em] tabular-nums @[760px]:text-[46px]", total.length > 12 && "@max-[420px]:text-[28px]")} data-testid="hero-total">{total}</strong>
            <p className="max-w-[56ch] text-[#dcc9ba]">
              {main.lateCount > 0 ? t.rich("hero.late", { sum: money(main.late, main.currency), count: main.lateCount, b: (text) => <b className="whitespace-nowrap font-semibold text-[#fff8f2]">{text}</b> }) : t("hero.noLate")}
              {others.map((debt) => <span key={debt.currency} data-testid="hero-other"> {t("hero.other", { sum: money(debt.total, debt.currency), currency: debt.currency })}</span>)}
            </p>
            {canWrite && board.counts.late > 0 && (
              <div className="mt-2 flex w-full flex-wrap gap-2.5">
                {board.toRemind > 0
                  ? <button type="button" className={cn(LIGHT, "max-[480px]:w-full @max-[420px]:gap-2 @max-[420px]:px-3 @max-[420px]:text-[15px]")} data-testid="remind-late" onClick={() => setPicking(true)}><Bell aria-hidden />{t("hero.remind")}<span className="border-l border-current pl-3 text-sm @max-[420px]:pl-2">{board.toRemind}</span></button>
                  : <p className={cn(QUIET, "cursor-default hover:border-white/25 hover:bg-white/[0.08]")}><Check aria-hidden />{t("hero.allReminded")}</p>}
              </div>
            )}
          </div>
        )}
        <div role="group" aria-label={t("hero.ages")} className="grid grid-cols-4 items-end gap-1 border-t border-white/15 pt-4 @[760px]:content-center @[760px]:gap-2 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-6 @[760px]:pt-0">
          {main.ages.map((sum, index) => {
            // Four columns on a phone have no room for the coins of a five-digit sum: there the whole part is enough.
            const figure = money(sum, main.currency).replace(/[.,]00(?=\u00a0)/, "").replace(/\u00a0[^\u00a0]*$/, "")
            const [, whole, part] = /^(.*?)([.,]\d\d)?$/.exec(figure) ?? [null, figure, ""]
            return <button
              key={index} type="button" data-testid={`age-${index}`} aria-pressed={age === index} onClick={() => onAge(age === index ? null : (index as AgeBucket), main.currency)}
              className="grid min-w-0 justify-items-center gap-1.5 rounded-xl px-1 @max-[420px]:px-0 pb-2 pt-1.5 text-center transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:bg-white/15"
            >
              <b className="whitespace-nowrap text-[13.5px] font-semibold tracking-tight tabular-nums @[1010px]:text-[15.5px]">{whole}{part && <span className="@max-[420px]:hidden">{part}</span>}</b>
              <i aria-hidden className="w-full max-w-[66px] rounded-t-[10px] rounded-b transition-[height] duration-500 motion-reduce:transition-none" style={{ background: COLUMN[index], height: `calc(8px + ${sum / highest} * var(--bar, 78px))` }} />
              <span className="min-h-[2.5em] text-[13px] leading-tight text-[#dcc9ba] @max-[420px]:text-xs">{t(`age.${index}`)}</span>
            </button>
          })}
        </div>
      </div>
    </section>
  )
}

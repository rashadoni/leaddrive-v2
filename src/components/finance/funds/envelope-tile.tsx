"use client"

/** An envelope: how much is in it, whether it will be enough by its day, how it fills, and the two things to do with it. */
import Link from "next/link"
import { ArrowDown, ArrowUp, Hand, Repeat } from "lucide-react"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { stateOf } from "@/lib/finance/envelopes/plan"
import type { EnvelopeView, FreeMoney } from "@/lib/finance/envelopes/types"
import { cn } from "@/lib/utils"
import { FUNDS_PATH, KindIcon, StateLine, useEnvelopeWords } from "./kit"
import { MoveForm, type Direction } from "./move-form"

const ACT = "h-11 flex-auto !rounded-xl px-2.5 text-[15px] [&_svg]:size-[17px]"
export const WARM = "border-orange-200 bg-orange-50 text-orange-800 hover:border-orange-700 hover:bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300"

export function Fill({ envelope, colour, dark }: { envelope: EnvelopeView; colour: string; dark?: boolean }) {
  const { goal, paid, sum } = envelope
  if (!goal) return null
  const wide = (part: number) => `${Math.min(100, (part / goal) * 100)}%`
  // What is paid already is behind, paler: together they are the way to the goal.
  return (
    <span aria-hidden className={cn("relative block h-3 overflow-hidden rounded-full", dark ? "bg-white/20" : "bg-muted")}>
      {paid > 0 && <i className="absolute inset-y-0 left-0 rounded-full opacity-45" style={{ width: wide(paid + sum), background: colour }} data-testid="fill-paid" />}
      <i className="absolute inset-y-0 rounded-full transition-[width] duration-500 motion-reduce:transition-none" style={{ left: wide(paid), width: wide(sum), background: colour }} />
    </span>
  )
}

export function EnvelopeTile({ envelope, colour, money, perDay, today, canWrite, form, onForm, onDone }: {
  envelope: EnvelopeView; colour: string; money: FreeMoney | null; perDay: number; today: string; canWrite: boolean
  form: Direction | null; onForm: (form: Direction | null) => void; onDone: () => void
}) {
  const words = useEnvelopeWords()
  const { t, round } = words
  const { currency, sum, goal } = envelope
  const state = stateOf(envelope, perDay, today)
  const short = (state.id === "short" || state.id === "past") && state.lack > 0
  const rules = envelope.rules.filter((rule) => rule.active)
  return (
    <section className={cn(PANEL, "grid grid-cols-[minmax(0,1fr)] content-start gap-3 p-4 @[760px]:p-5")} data-testid="envelope" data-envelope={envelope.id}>
      <h2 className="text-[18px] font-bold leading-tight tracking-tight">
        <Link href={`${FUNDS_PATH}/${envelope.id}`} className="flex items-center gap-3 rounded-xl underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><KindIcon kind={envelope.kind} /><span className="min-w-0 [overflow-wrap:anywhere]">{envelope.name}</span></Link>
      </h2>
      <p className="flex flex-wrap items-baseline gap-x-2"><strong className="whitespace-nowrap text-[27px] font-bold leading-none tracking-tight tabular-nums" data-testid="envelope-sum">{round(sum, currency)}</strong>{goal && <span className="whitespace-nowrap text-[15px] font-medium text-muted-foreground tabular-nums">{t("of", { sum: round(goal, currency) })}{envelope.paid > 0 && ","}</span>}{envelope.paid > 0 && <span className="whitespace-nowrap text-[15px] font-medium text-muted-foreground tabular-nums" data-testid="envelope-paid">{t("paidPart", { sum: round(envelope.paid, currency) })}</span>}</p>
      <Fill envelope={envelope} colour={colour} />
      <StateLine aim={envelope} perDay={perDay} today={today} />
      {form ? <MoveForm key={form} envelope={envelope} direction={form} money={money} perDay={perDay} today={today} onDone={onDone} onClose={() => onForm(null)} /> : <>
        <p className="flex items-start gap-2.5 border-t pt-3 text-[14.5px] leading-snug text-muted-foreground [&_svg]:mt-0.5 [&_svg]:h-[17px] [&_svg]:w-[17px] [&_svg]:shrink-0">
          {rules.length > 0 ? <Repeat aria-hidden /> : <Hand aria-hidden />}<span>{rules.length > 0 ? rules.map((rule) => words.rule(rule, currency)).join("; ") : t("rule.hand")}</span>
        </p>
        {canWrite && (
          <div className="mt-auto flex flex-wrap gap-2">
            {state.id === "paid" ? <Button asChild variant="outline" className={ACT}><Link href={`${FUNDS_PATH}/${envelope.id}`} data-testid="envelope-open">{t("open")}</Link></Button>
            : <Button variant="outline" data-crm-color-role={short ? "status" : undefined} className={cn(ACT, short && WARM)} data-testid="envelope-put" onClick={() => onForm("in")}><ArrowDown aria-hidden />{short ? t("putMissing", { sum: round(state.lack, currency) }) : t("put")}</Button>}
            {sum > 0 && <Button variant="outline" className={ACT} data-testid="envelope-take" onClick={() => onForm("out")}><ArrowUp aria-hidden />{t("take")}</Button>}
          </div>
        )}
      </>}
    </section>
  )
}

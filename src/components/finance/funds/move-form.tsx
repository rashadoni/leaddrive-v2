"use client"

/**
 * «Ayır» and «Götür»: how much, and what will be left. The form opens where it was pressed; the money stays in the bank —
 * the CRM remembers less or more of it.
 */
import { useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Choice, fieldClass, Labelled, LIGHT, QUIET } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { typedNumber } from "@/lib/clm/contract-documents"
import { stateOf } from "@/lib/finance/envelopes/plan"
import type { EnvelopeView, FreeMoney } from "@/lib/finance/envelopes/types"
import { cents } from "@/lib/finance/open-items"
import { cn } from "@/lib/utils"
import { askFunds, useEnvelopeWords, type EnvelopeWords } from "./kit"

export type Direction = "in" | "out"

/** Moves and says so, with «Qaytar» beside it. */
export async function moveNow(envelope: Pick<EnvelopeView, "id" | "name" | "currency">, direction: Direction, amount: number, words: EnvelopeWords, onDone: () => void, requestKey = crypto.randomUUID()): Promise<void> {
  const { moveId } = await askFunds<{ moveId: string }>(`/${envelope.id}/move`, "POST", { direction, amount, requestKey })
  toast.success(words.t(direction === "in" ? "move.wentIn" : "move.cameOut", { sum: words.round(amount, envelope.currency), name: envelope.name }), {
    duration: 8000, action: { label: words.t("undo"), onClick: () => undoNow(envelope.id, moveId, words, onDone) },
  })
  onDone()
}
export const undoNow = (envelopeId: string, moveId: string, words: EnvelopeWords, onDone: () => void): void => {
  void askFunds(`/${envelopeId}/undo`, "POST", { moveId }).then(() => { toast.success(words.t("undone")); onDone() }, (error) => { toast.error(words.refusal(error)); onDone() })
}

export function MoveForm({ envelope, direction, money, perDay, today, dark, onDone, onClose }: {
  envelope: EnvelopeView; direction: Direction; money: FreeMoney | null; perDay: number; today: string; dark?: boolean; onDone: () => void; onClose: () => void
}) {
  const words = useEnvelopeWords()
  const { t, round, money: exact } = words
  const id = useId()
  const state = stateOf(envelope, perDay, today)
  // What is missing on the day first, then what is missing at all.
  const missing = state.lack > 0 ? state.lack : state.missing
  const free = money?.free ?? null
  const known = free !== null && money?.unknown === 0
  const plain = (amount: number) => String(cents(amount)).replace(".", ",")
  const [text, setText] = useState(() => (direction === "in" && missing > 0 && (!known || missing <= free!) ? plain(missing) : ""))
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [requestKey] = useState(() => crypto.randomUUID())
  const typed = cents(typedNumber(text) ?? Number.NaN)
  const sum = (amount: number) => exact(amount, envelope.currency)

  const wrong = !(typed > 0) ? null
    : direction === "in" ? (known && typed > free! + 0.004 ? t("move.notFree", { sum: sum(Math.max(0, free!)) }) : null)
    : typed > envelope.sum + 0.004 ? t("move.notThere", { sum: sum(envelope.sum) }) : null
  const after = direction === "in" ? (free === null ? t("move.unknown") : t.rich("move.freeAfter", { sum: sum(cents(free - (typed > 0 ? typed : 0))), b: (chunk) => <b className="font-semibold">{chunk}</b> }))
    : t.rich("move.left", { sum: sum(cents(envelope.sum - (typed > 0 ? typed : 0))), b: (chunk) => <b className="font-semibold">{chunk}</b> })
  const offers = direction === "in"
    ? [...(missing > 0 ? [{ id: plain(missing), label: t("move.missing", { sum: round(missing, envelope.currency) }) }] : []), ...[500, 1000].filter((one) => one !== missing).map((one) => ({ id: plain(one), label: round(one, envelope.currency) }))]
    : [...[500, 1000].filter((one) => one < envelope.sum).map((one) => ({ id: plain(one), label: round(one, envelope.currency) })), { id: plain(envelope.sum), label: t("move.all") }]

  const go = async () => {
    if (!(typed > 0)) return setRefused(t("refused.AMOUNT_INVALID"))
    if (wrong) return
    setBusy(true)
    try { await moveNow(envelope, direction, typed, words, onDone, requestKey); onClose() } catch (error) { setRefused(words.refusal(error)) } finally { setBusy(false) }
  }
  return (
    <div className={cn("grid gap-3", !dark && "rounded-2xl bg-muted/60 p-3.5")} data-testid="move-form" data-direction={direction}>
      <Labelled dark={dark} label={t(direction === "in" ? "move.howMuchIn" : "move.howMuchOut")} htmlFor={`${id}-sum`} problem={wrong ?? refused}>
        <input id={`${id}-sum`} autoFocus inputMode="decimal" autoComplete="off" data-testid="move-sum" value={text} aria-invalid={!!(wrong ?? refused)} onChange={(event) => { setText(event.target.value); setRefused(null) }} onKeyDown={(event) => { if (event.key === "Enter") void go(); if (event.key === "Escape") onClose() }} className={cn(fieldClass(dark, !!(wrong ?? refused)), "text-lg font-semibold tabular-nums")} />
      </Labelled>
      <Choice dark={dark} label={t(direction === "in" ? "move.howMuchIn" : "move.howMuchOut")} options={offers} value={plain(typed)} onChange={(next) => { setText(next); setRefused(null) }} />
      {!wrong && <p className={cn("text-[14.5px]", dark ? "text-[#dcc9ba]" : "text-muted-foreground")} data-testid="move-after">{after}</p>}
      <div className="flex flex-wrap gap-2">
        {dark
          ? <><button type="button" className={LIGHT} data-testid="move-go" disabled={busy || !!wrong} onClick={() => void go()}>{busy && <Loader2 className="animate-spin" aria-hidden />}{t(direction === "in" ? "put" : "take")}</button><button type="button" className={QUIET} onClick={onClose}>{t("close")}</button></>
          : <><Button className="h-11 !rounded-xl px-5 text-[15px]" data-testid="move-go" disabled={busy || !!wrong} onClick={() => void go()}>{busy && <Loader2 className="animate-spin" aria-hidden />}{t(direction === "in" ? "put" : "take")}</Button><Button variant="ghost" className="h-11 !rounded-xl text-[15px]" onClick={onClose}>{t("close")}</Button></>}
      </div>
    </div>
  )
}

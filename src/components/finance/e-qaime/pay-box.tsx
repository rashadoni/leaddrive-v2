"use client"

/**
 * «Ödənişə yaz»: an invoice becomes a payment of «Biz ödəyirik» at one press, the person says only until when. When a
 * bill for the same sum already stands there, it is asked first whether it is this very purchase: a debt is not written
 * twice. Each answer is taken back from the message that tells of it.
 */
import { useState } from "react"
import { Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Choice, fieldClass, localDay } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import type { EQaimeRow } from "@/lib/finance/e-qaime-board-store"
import { FinanceApiError, useAnswerEQaime, type EQaimeAnswer } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { useEQaimeWords } from "./kit"

const TERMS = ["0", "15", "30", "45", "day"] as const
type Term = (typeof TERMS)[number]
type Similar = NonNullable<EQaimeRow["similar"]>

export function PayBox({ row, onDone }: { row: EQaimeRow; onDone: () => void }) {
  const words = useEQaimeWords()
  const { t, money, day } = words
  const answer = useAnswerEQaime()
  const [term, setTerm] = useState<Term>("15")
  const [own, setOwn] = useState(localDay(15))
  const [similar, setSimilar] = useState<Similar | null>(row.similar)
  /** The person has seen the bill that looks the same: this is another purchase. */
  const [another, setAnother] = useState(false)
  const due = term === "day" ? own : localDay(Number(term))

  const send = async (what: EQaimeAnswer, said: string, back: EQaimeAnswer) => {
    try {
      await answer.mutateAsync(what)
      onDone()
      toast.success(said, { duration: 8000, action: { label: t("undo"), onClick: () => { answer.mutateAsync(back).then(() => toast.success(t("undone")), (error) => toast.error(words.refusal(error))) } } })
    } catch (error) {
      const bills = error instanceof FinanceApiError && error.code === "SIMILAR_BILL" ? (error.details?.bills ?? []) as Similar[] : []
      if (bills.length > 0) setSimilar({ ...bills[0], day: bills[0].day.slice(0, 10) })
      else toast.error(words.refusal(error))
    }
  }

  if (similar && !another) {
    return (
      <div className="grid gap-2.5 rounded-2xl bg-amber-50 px-4 py-3.5 dark:bg-amber-500/10" data-testid="similar">
        <b className="text-[15.5px] font-semibold leading-snug">{t("similar.title", { number: similar.number, sum: money(row.total) })}</b>
        <p className="max-w-[70ch] text-[14.5px] leading-snug text-muted-foreground">{t("similar.text", { title: similar.title, day: day(similar.day) })}</p>
        <div className="flex flex-wrap gap-2.5">
          <Button data-crm-accent="" className="h-11 !rounded-xl text-[15px]" data-testid="similar-same" disabled={answer.isPending} onClick={() => void send({ id: row.id, billId: similar.id }, t("said.tied", { number: similar.number }), { id: row.id, back: true, keep: true })}>{answer.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("similar.same")}</Button>
          <Button variant="outline" className="h-11 !rounded-xl text-[15px]" data-testid="similar-another" onClick={() => setAnother(true)}>{t("similar.another")}</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="grid gap-3" data-testid="pay-box">
      <div className="grid gap-1.5">
        <span className="text-sm font-medium text-muted-foreground">{t("pay.until")}</span>
        <Choice label={t("pay.until")} value={term} onChange={setTerm} options={TERMS.map((id) => ({ id, label: t(id === "0" ? "pay.today" : id === "day" ? "pay.other" : "pay.days", { days: Number(id) || 0 }) }))} />
        {term === "day" && <input type="date" value={own} aria-label={t("pay.other")} data-testid="pay-day" onChange={(event) => setOwn(event.target.value)} className={cn(fieldClass(), "max-w-[220px]")} />}
      </div>
      <p className="text-[14.5px] leading-snug text-muted-foreground">{t("pay.will", { sum: money(row.total), day: day(due) })}</p>
      <div className="flex flex-wrap gap-2.5">
        <Button data-crm-accent="" className="h-11 !rounded-xl text-[15px]" data-testid="pay-go" disabled={answer.isPending || !due} onClick={() => void send({ id: row.id, dueDate: due, ...(another ? { evenIfSimilar: true } : {}) }, t("said.written", { day: day(due) }), { id: row.id, back: true })}>{answer.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("pay.go")}</Button>
        <Button variant="ghost" className="h-11 !rounded-xl text-[15px]" data-testid="pay-none" disabled={answer.isPending} onClick={() => void send({ id: row.id, move: "hide" }, t("said.aside"), { id: row.id, move: "show" })}>{t("pay.none")}</Button>
      </div>
    </div>
  )
}

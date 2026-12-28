"use client"

/** What the customer said on the page of the invoice, in the band of its card: their words, their file, and the answer to them. */
import { useId, useState } from "react"
import { Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { NO_MONEY_TEXT, REPLY_MAX, type InvoiceAnswer, type Standing } from "@/lib/invoices/answers"
import { sheetLanguage } from "@/lib/invoices/sheet-words"
import { askInvoices, fieldClass, LIGHT, QUIET, useInvoiceWords, type InvoiceWords } from "../board/kit"

/** The big line of the band and what stands under it. */
export function saidWords({ answer, passed }: Standing, { t, day }: InvoiceWords): { title: string; sub: string } {
  const named = { day: day(answer.day) }
  if (answer.kind === "question") return { title: t("card.said.question"), sub: "" }
  if (answer.kind === "paid") return { title: t("card.said.paid"), sub: t("card.said.paidText", named) }
  return passed ? { title: t("card.said.passed", named), sub: t("card.said.passedText") } : { title: t("card.said.later", named), sub: t("card.said.laterText") }
}

export function SaidFile({ invoiceId, answer }: { invoiceId: string; answer: InvoiceAnswer }) {
  const { t } = useInvoiceWords()
  if (!answer.file) return null
  return (
    <a href={`/api/v1/invoices/${invoiceId}/answers/${answer.id}/file`} target="_blank" rel="noreferrer" data-testid="card-said-file" title={t("card.said.file")} className="mt-1 inline-flex min-h-11 max-w-full items-center gap-2.5 justify-self-start rounded-xl border border-white/20 bg-white/[0.08] py-1.5 pl-2 pr-4 text-[14.5px] font-semibold hover:border-white/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/documents/pdf.svg" alt="" aria-hidden className="h-7 w-7 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{answer.file}</span>
    </a>
  )
}

/** The company's answer: to a question, or «the money has not come» — ready to send and free to change. */
export function ReplyForm({ invoiceId, language, answer, onDone, onClose }: { invoiceId: string; language: string | null; answer: InvoiceAnswer; onDone: () => void; /** Null — it stands open by itself. */ onClose: (() => void) | null }) {
  const { t, refusal } = useInvoiceWords()
  const id = useId()
  const [text, setText] = useState(answer.kind === "paid" ? NO_MONEY_TEXT[sheetLanguage(language)] : "")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const go = async () => {
    if (!text.trim()) return setProblem(t("refused.ANSWER_TEXT"))
    setBusy(true)
    setProblem(null)
    try {
      const done = await askInvoices<{ mailedTo: string | null; mailFailed: boolean }>(`/api/v1/invoices/${invoiceId}/answers/${answer.id}`, "POST", { text })
      if (done.mailedTo) toast.success(t("card.said.sent", { to: done.mailedTo }))
      else toast[done.mailFailed ? "warning" : "success"](t(done.mailFailed ? "card.said.mailFailed" : "card.said.onPage"), { duration: 8000 })
      onDone()
    } catch (error) {
      setProblem(refusal(error))
      setBusy(false)
    }
  }
  return (
    <div className="mt-1 grid max-w-[60ch] gap-2.5" data-testid="card-reply">
      <label htmlFor={id} className="text-sm font-medium text-[#dcc9ba]">{t("card.said.replyText")}</label>
      <textarea id={id} rows={3} maxLength={REPLY_MAX} value={text} onChange={(event) => { setText(event.target.value); setProblem(null) }} className={fieldClass(true, !!problem)} />
      {problem && <p role="alert" className="font-semibold text-[#ffb4a8]">{problem}</p>}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={LIGHT} disabled={busy} onClick={() => void go()} data-testid="card-reply-send">{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{t(answer.kind === "question" ? "card.said.reply" : "card.said.send")}</button>
        {onClose && <button type="button" className={QUIET} onClick={onClose}>{t("close")}</button>}
      </div>
    </div>
  )
}

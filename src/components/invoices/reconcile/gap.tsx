"use client"

/**
 * «Fərq haradadır?»: the two balances side by side, what the customer says is wrong, and what the program found itself —
 * the transfer in the bank's statement that nobody has written on an invoice.
 */
import { useState } from "react"
import Link from "next/link"
import { Check, Loader2, Mail, Paperclip, Send } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { REPLY_MAX } from "@/lib/invoices/reconcile/rules"
import type { ReconcileCard } from "@/lib/invoices/reconcile/store"
import { cn } from "@/lib/utils"
import { askInvoices, Face, fieldClass, Labelled, PANEL } from "../board/kit"
import type { ReconcileWords } from "./words"

const BUTTON = "h-11 !rounded-xl px-4 text-[14.5px]"

export function Gap({ card, words, canWrite, onDone }: { card: ReconcileCard; words: ReconcileWords; canWrite: boolean; onDone: () => Promise<void> }) {
  const { t, money, round, day, refusal } = words
  const { canWrite: canSettle } = useFinanceAccess()
  const { act, currency } = card
  const [busy, setBusy] = useState(false)
  if (!act?.answer || act.theirs === null) return null
  const { answer } = act, closed = card.state === "agreed"
  const invoiceOf = answer.kind === "invoice" ? card.statement.lines.find((move) => move.kind === "invoice" && move.number === answer.invoice)?.id : undefined
  const settle = async (lineId: string) => {
    setBusy(true)
    try {
      const { now, settled } = await askInvoices<{ now: number; settled: boolean }>(`/api/v1/invoices/reconcile/acts/${act.id}/settle`, "POST", { lineId })
      toast.success(settled ? t("done.settled") : t("done.written", { sum: money(now, currency) }))
    } catch (error) { toast.error(refusal(error)) }
    await onDone()
    setBusy(false)
  }
  return (
    <section className={cn(PANEL, "grid scroll-mt-24 gap-4 p-4 @[760px]:p-6")} id="gap" data-testid="gap">
      <h2 className="text-xl font-bold tracking-tight">{t(closed ? "gap.closed" : "gap.title")}</h2>
      <dl className="grid gap-2.5 @[560px]:grid-cols-3">
        {([["ours", card.ours, ""], ["theirs", act.theirs, ""], ["difference", card.difference, closed ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200" : "bg-red-50 text-red-900 dark:bg-red-500/15 dark:text-red-200"]] as const).map(([id, sum, tone]) => (
          <div key={id} className={cn("flex flex-wrap items-baseline justify-between gap-x-3 rounded-2xl px-4 py-3 @[560px]:block", tone || "bg-muted/60")}><dt className="text-[14.5px]">{t(`gap.${id}`)}</dt><dd className="whitespace-nowrap text-[22px] font-bold tracking-tight tabular-nums" data-testid={`gap-${id}`}>{money(sum, currency)}</dd></div>
        ))}
      </dl>
      <div className="grid grid-cols-[44px_minmax(0,1fr)] gap-3">
        <Face name={card.customer} />
        <div className="grid justify-items-start gap-2">
          <p className="text-[14px] text-muted-foreground">{t("row.by", { name: act.answeredBy ?? card.customer, day: act.answeredAt ? day(act.answeredAt) : "" })}</p>
          <p className="rounded-2xl rounded-tl-md bg-muted/60 px-4 py-2.5 text-base font-medium [overflow-wrap:anywhere]" data-testid="gap-said">{t(`gap.${answer.kind}`, { sum: round(Math.abs(answer.amount), currency), number: answer.invoice ?? "" })}</p>
          {card.file && <a href={`/api/v1/invoices/reconcile/acts/${act.id}/file`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-xl border bg-card px-3.5 text-[14.5px] font-medium [overflow-wrap:anywhere] hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="gap-file"><Paperclip className="h-4 w-4 shrink-0" aria-hidden />{card.file}</a>}
        </div>
      </div>
      {!closed && answer.kind === "payment" && (card.found ? (
        <Found good title={t("gap.found")} text={card.found.party ? t("gap.foundText", { day: day(card.found.day), sum: money(card.found.amount, currency), party: card.found.party }) : t("gap.foundBare", { day: day(card.found.day), sum: money(card.found.amount, currency) })}>
          {canSettle && <Button data-crm-accent="" disabled={busy} className={cn(BUTTON, "max-[480px]:w-full")} data-testid="gap-write" onClick={() => void settle(card.found!.lineId)}>{busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check aria-hidden />}{t("gap.write")}</Button>}
        </Found>
      ) : (
        <Found title={t("gap.missing")} text={card.bankUntil ? t("gap.until", { day: day(card.bankUntil) }) : t("gap.noBank")}>
          {canWrite && card.payOn && <Button asChild variant="outline" className={cn(BUTTON, "max-[480px]:w-full")}><Link href={`/invoices/${card.payOn}?pay=1`} data-testid="gap-by-hand">{t("gap.byHand")}</Link></Button>}
        </Found>
      ))}
      {!closed && invoiceOf && <Button asChild variant="outline" className={cn(BUTTON, "justify-self-start max-[480px]:w-full")}><Link href={`/invoices/${invoiceOf}`} data-testid="gap-invoice">{t("gap.openInvoice")}</Link></Button>}
      {card.reply && <div className="grid gap-1 justify-self-end rounded-2xl rounded-tr-md bg-orange-50 px-4 py-2.5 dark:bg-orange-500/15" data-testid="gap-replied"><p className="text-[14px] text-muted-foreground">{t("gap.replied", { day: day(card.reply.at) })}</p><p className="whitespace-pre-line text-base [overflow-wrap:anywhere]">{card.reply.text}</p></div>}
      {canWrite && !closed && <Reply card={card} words={words} onDone={onDone} />}
    </section>
  )
}

function Found({ good, title, text, children }: { good?: boolean; title: string; text: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border px-4 py-3.5", good ? "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-500/10" : "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-500/10")} data-testid={good ? "gap-found" : "gap-missing"}>
      <div className="min-w-0 flex-[1_1_260px]"><b className="block font-semibold">{title}</b><p className="text-[15px] leading-snug [overflow-wrap:anywhere]">{text}</p></div>
      {children}
    </div>
  )
}

function Reply({ card, words: { t, refusal }, onDone }: { card: ReconcileCard; words: ReconcileWords; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!open) return <Button variant="outline" className={cn(BUTTON, "justify-self-start max-[480px]:w-full")} data-testid="gap-reply" onClick={() => setOpen(true)}><Mail aria-hidden />{t("gap.reply")}</Button>
  const send = async () => {
    setAsked(true)
    if (!text.trim()) return
    setBusy(true)
    try {
      const went = await askInvoices<{ mailedTo: string | null; mailFailed: boolean }>(`/api/v1/invoices/reconcile/acts/${card.act!.id}`, "POST", { text })
      if (went.mailedTo) toast.success(t("done.replied", { email: went.mailedTo })); else if (went.mailFailed) toast.warning(t("done.repliedUnsent")); else toast.success(t("done.repliedPage"))
      setOpen(false); setText(""); setAsked(false)
      await onDone()
    } catch (error) { toast.error(refusal(error)) }
    setBusy(false)
  }
  const wrong = asked && !text.trim()
  return (
    <div className="grid gap-3" data-testid="gap-reply-form">
      <Labelled label={t("gap.replyLabel")} htmlFor="gap-reply-text" problem={wrong ? t("gap.replyNeeded") : null}>
        <textarea id="gap-reply-text" autoFocus rows={3} maxLength={REPLY_MAX} value={text} onChange={(event) => setText(event.target.value)} placeholder={t("gap.replyHint")} aria-invalid={wrong || undefined} className={fieldClass(false, wrong)} />
      </Labelled>
      <p className="text-[14px] text-muted-foreground">{card.act?.email ? t("gap.replyWhere", { email: card.act.email }) : t("gap.replyPage")}</p>
      <div className="flex flex-wrap gap-2.5">
        <Button disabled={busy} className={BUTTON} data-testid="gap-reply-send" onClick={() => void send()}>{busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send aria-hidden />}{t("row.send")}</Button>
        <Button variant="outline" className={BUTTON} onClick={() => setOpen(false)}>{t("cancel")}</Button>
      </div>
    </div>
  )
}

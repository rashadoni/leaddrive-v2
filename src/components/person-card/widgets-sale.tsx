"use client"

/** What was sold and paid: money, the quote, deals with their stages under the finger, the contract, loyalty points. */
import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Hint } from "@/components/hint"
import type { CardContract, CardDeal, CardInvoice, CardLoyalty, CardMoney, CardQuote } from "@/lib/person-card/model"
import { cn } from "@/lib/utils"
import { Bar, CardRequestError, FOOT_BUTTON, Pill, Ring, sendJson, useMoments, Widget, type Tone } from "./kit"

/* ── Money ── */

export type MoneyForm = "pay" | "remind" | null

export function MoneyWidget({ money, email, mayPay, form, onForm, onChanged }: { money: CardMoney; email: string | null; mayPay: boolean; form: MoneyForm; onForm: (form: MoneyForm) => void; onChanged: () => void }) {
  const t = useTranslations("personCard")
  const { amount: sum, day } = useMoments()
  const [listed, setListed] = useState(false)
  // The oldest debt first: it is the one a payment is for.
  const owed = money.invoices.find((invoice) => invoice.due > 0) ?? null
  const late = Math.max(0, ...money.invoices.map((invoice) => invoice.overdueDays))
  return (
    <Widget
      id="money" icon="finance" title={t("money.title")} hint={t("money.hint")}
      pill={late > 0 ? <Pill tone="bad">{t("money.late", { n: late })}</Pill> : money.due === 0 ? <Pill tone="good">{t("money.paidUp")}</Pill> : undefined}
      foot={form ? undefined : (
        <>
          {mayPay && owed && <Button variant="outline" size="sm" className={FOOT_BUTTON} data-testid="card-pay" onClick={() => onForm("pay")}>{t("money.record")}</Button>}
          {mayPay && owed && <Button variant="outline" size="sm" className={FOOT_BUTTON} data-testid="card-remind" onClick={() => onForm("remind")}>{t("money.remind")}</Button>}
          <button type="button" aria-expanded={listed} onClick={() => setListed((now) => !now)} className="min-h-9 rounded px-1 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{listed ? t("money.less") : t("money.list", { n: money.invoices.length })}</button>
        </>
      )}
    >
      <div className="flex items-center gap-4">
        <Ring percent={money.total > 0 ? (money.paid / money.total) * 100 : 0} color="stroke-emerald-600 dark:stroke-emerald-400" track={money.due > 0 ? "stroke-red-300 dark:stroke-red-500/40" : undefined} size={104}>
          <span className={cn("max-w-[76px] text-center font-bold tabular-nums leading-tight", sum(money.due, money.currency).length > 8 ? "text-sm" : "text-base", money.due > 0 ? "text-red-700 dark:text-red-300" : "text-emerald-700 dark:text-emerald-300")}>{sum(money.due, money.currency)}</span>
          <span className="mt-0.5 text-[13px] text-muted-foreground">{t("money.debt")}</span>
        </Ring>
        <dl className="grid min-w-0 gap-1.5 text-[15px]">
          <div><dt className="text-[13px] text-muted-foreground">{t("money.total")}</dt><dd className="font-semibold tabular-nums">{sum(money.total, money.currency)}</dd></div>
          <div><dt className="text-[13px] text-muted-foreground">{t("money.paid")}</dt><dd className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{sum(money.paid, money.currency)}</dd></div>
        </dl>
      </div>
      {money.others.length > 0 && <p className="text-sm text-muted-foreground">{t("money.alsoDue", { amounts: money.others.map((other) => sum(other.due, other.currency)).join(", ") })}</p>}
      {form && owed && <MoneyFormBox key={form} form={form} invoice={owed} email={email} onClose={() => onForm(null)} onChanged={onChanged} />}
      {listed && (
        <ul className="flex flex-col divide-y">
          {money.invoices.map((invoice) => (
            <li key={invoice.id} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0"><Link href={`/invoices/${invoice.id}`} className="font-medium underline-offset-4 hover:underline">{invoice.number}</Link><span className="block text-[13px] text-muted-foreground">{invoice.due === 0 ? t("money.paidRow") : invoice.dueDate ? t("money.dueOn", { date: day(invoice.dueDate) }) : ""}</span></span>
              <span className={cn("shrink-0 font-semibold tabular-nums", invoice.overdueDays > 0 && "text-red-700 dark:text-red-300")}>{sum(invoice.due > 0 ? invoice.due : invoice.total, invoice.currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </Widget>
  )
}

function MoneyFormBox({ form, invoice, email, onClose, onChanged }: { form: "pay" | "remind"; invoice: CardInvoice; email: string | null; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations("personCard")
  const { amount: sum } = useMoments()
  const now = new Date()
  const [amount, setAmount] = useState(String(invoice.due))
  const [date, setDate] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`)
  const [to, setTo] = useState(email ?? "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const value = Number(amount.replace(/\s/g, "").replace(",", "."))
  const ready = form === "pay" ? value > 0 && Number.isFinite(value) && Boolean(date) : /^\S+@\S+\.\S+$/.test(to.trim())
  const submit = async () => {
    if (!ready || busy) return
    setBusy(true); setError(false)
    try {
      if (form === "pay") { await sendJson(`/api/v1/invoices/${invoice.id}/payments`, "POST", { amount: value, paymentDate: date }); toast.success(t("money.recorded", { amount: sum(value, invoice.currency) })) }
      else { await sendJson(`/api/v1/invoices/${invoice.id}/send`, "POST", { recipientEmail: to.trim() }); toast.success(t("money.reminded", { email: to.trim() })) }
      onClose(); onChanged()
    } catch { setError(true) } finally { setBusy(false) }
  }
  return (
    <form data-testid={`card-money-${form}`} className="flex flex-col gap-2.5 rounded-xl bg-muted/60 p-3" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <p className="text-[15px] font-semibold leading-snug">{t(form === "pay" ? "money.recordFor" : "money.remindFor", { number: invoice.number })}</p>
      {form === "pay" ? (
        <div className="grid grid-cols-2 gap-2">
          <div><Label htmlFor="card-pay-amount" className="text-[13px]">{t("money.amount")}</Label><Input id="card-pay-amount" inputMode="decimal" autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} className="h-10 bg-card" /></div>
          <div><Label htmlFor="card-pay-date" className="text-[13px]">{t("money.date")}</Label><Input id="card-pay-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-10 bg-card" /></div>
        </div>
      ) : (
        <div><Label htmlFor="card-remind-to" className="text-[13px]">{t("money.email")}</Label><Input id="card-remind-to" type="email" autoFocus value={to} onChange={(event) => setTo(event.target.value)} className="h-10 bg-card" /></div>
      )}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("w.failed")}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="outline" size="sm" disabled={!ready || busy} className={FOOT_BUTTON} data-testid="card-money-submit">{busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}{form === "pay" ? t("money.record") : t("chat.send")}</Button>
        <Button type="button" variant="ghost" size="sm" className={FOOT_BUTTON} onClick={onClose}>{t("w.cancel")}</Button>
      </div>
    </form>
  )
}

/* ── The quote ── */

const QUOTE_TONE: Record<CardQuote["state"], Tone> = { draft: "plain", waiting: "warn", accepted: "good", rejected: "bad", expired: "bad" }

export function QuoteWidget({ quote, mayWrite }: { quote: CardQuote; mayWrite: boolean }) {
  const t = useTranslations("personCard")
  const { amount, moment } = useMoments()
  return (
    <Widget
      id="quote" icon="contracts" title={t("quote.title")} hint={t("quote.hint")} pill={<Pill tone={QUOTE_TONE[quote.state]}>{t(`quote.${quote.state}`)}</Pill>}
      foot={(
        <>
          <Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/quotes/${quote.id}`}>{t("w.open")}</Link></Button>
          {mayWrite && (quote.state === "draft" || quote.state === "waiting") && <Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/quotes/${quote.id}?send=1`}>{t(quote.state === "draft" ? "quote.send" : "quote.again")}</Link></Button>}
        </>
      )}
    >
      <p className="text-2xl font-bold tabular-nums leading-tight">{amount(quote.amount, quote.currency)}</p>
      <p className="text-[15px] leading-snug">{quote.number}<span className="block text-muted-foreground">{quote.state === "draft" ? t("quote.notSent") : quote.viewCount > 0 && quote.lastViewedAt ? t("quote.seen", { n: quote.viewCount, when: moment(quote.lastViewedAt) }) : t("quote.unseen")}</span></p>
    </Widget>
  )
}

/* ── Deals ── */

export function DealsWidget({ deals, mayWrite, onNew, onChanged }: { deals: readonly CardDeal[]; mayWrite: boolean; onNew: () => void; onChanged: () => void }) {
  const t = useTranslations("personCard")
  return (
    <Widget id="deals" icon="sales" title={t("deals.title")} hint={t("deals.hint")} foot={mayWrite ? <Button variant="outline" size="sm" className={FOOT_BUTTON} data-testid="card-deal-new" onClick={onNew}><Plus aria-hidden className="h-4 w-4" />{t("deals.new")}</Button> : undefined}>
      <ul className="flex flex-col gap-4">{deals.map((deal) => <DealRow key={deal.id} deal={deal} mayWrite={mayWrite} onChanged={onChanged} />)}</ul>
    </Widget>
  )
}

function DealRow({ deal, mayWrite, onChanged }: { deal: CardDeal; mayWrite: boolean; onChanged: () => void }) {
  const t = useTranslations("personCard")
  const { amount } = useMoments()
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState<string | null>(null)
  const [guard, setGuard] = useState<string[] | null>(null)
  const at = deal.stages.findIndex((stage) => stage.name === deal.stage)
  const move = async (stage: string) => {
    setBusy(true); setGuard(null); setSure(null)
    try {
      await sendJson(`/api/v1/deals/${deal.id}`, "PUT", { stage })
      const label = deal.stages.find((one) => one.name === stage)?.label ?? stage
      toast.success(t("deals.moved", { stage: label }))
      onChanged()
    } catch (error) {
      const rules = error instanceof CardRequestError && error.status === 422 && Array.isArray(error.body.validationErrors) ? (error.body.validationErrors as Array<{ message?: string }>).map((rule) => rule.message ?? "").filter(Boolean) : []
      if (rules.length) setGuard(rules); else toast.error(t("w.failed"))
    } finally { setBusy(false) }
  }
  const pick = (stage: CardDeal["stages"][number]) => {
    if (stage.name === deal.stage || busy) return
    // Winning sets off what the company hung on it, so it is asked first; a step between open stages is just made.
    if (stage.won) setSure(stage.name); else void move(stage.name)
  }
  return (
    <li className="flex flex-col gap-1.5" data-testid={`card-deal-${deal.id}`}>
      <span className="flex items-baseline justify-between gap-3">
        <Link href={`/deals/${deal.id}`} className="min-w-0 text-[15px] font-semibold leading-snug underline-offset-4 [overflow-wrap:anywhere] hover:underline">{deal.name}</Link>
        <span className="shrink-0 text-[15px] font-semibold tabular-nums">{amount(deal.amount, deal.currency)}</span>
      </span>
      {deal.stages.length > 0 && (
        <span className="flex gap-1">
          {deal.stages.map((stage, index) => (
            <Hint key={stage.name} text={stage.label}>
              <button
                type="button" disabled={!mayWrite || deal.state !== "open" || busy} aria-label={t("deals.to", { stage: stage.label })} aria-current={stage.name === deal.stage ? "step" : undefined} data-testid={`card-stage-${deal.id}-${stage.name}`} onClick={() => pick(stage)}
                className="group flex min-h-8 flex-1 items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              ><span className={cn("h-2.5 w-full rounded-full transition-colors", index <= at || deal.state === "won" ? "bg-emerald-600 dark:bg-emerald-400" : "bg-muted", mayWrite && deal.state === "open" && "group-hover:bg-orange-500")} /></button>
            </Hint>
          ))}
        </span>
      )}
      <span className={cn("text-[13px]", deal.state === "won" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>{deal.state === "won" ? deal.stageLabel : t("deals.days", { stage: deal.stageLabel, n: deal.days })}</span>
      {sure && (
        <span className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 p-3 text-sm">
          <span className="w-full leading-snug">{t("deals.sure")}</span>
          <Button variant="outline" size="sm" className={FOOT_BUTTON} data-testid="card-won" onClick={() => void move(sure)}>{t("deals.sureYes")}</Button>
          <Button variant="ghost" size="sm" className={FOOT_BUTTON} onClick={() => setSure(null)}>{t("deals.sureNo")}</Button>
        </span>
      )}
      {guard && <span role="alert" className="rounded-xl bg-orange-50 p-3 text-sm leading-snug dark:bg-orange-500/10"><b className="font-semibold">{t("deals.guard")}</b> {guard.join(" ")}</span>}
    </li>
  )
}

/* ── The contract ── */

export function ContractsWidget({ contracts }: { contracts: readonly CardContract[] }) {
  const t = useTranslations("personCard")
  const { day } = useMoments()
  const first = contracts[0]
  const inForce = ["active", "renewing"].includes(first.status)
  return (
    <Widget
      id="contracts" icon="contracts" title={t("doc.title")} hint={t("doc.hint")} pill={<Pill tone={inForce ? "good" : "warn"}>{t(inForce ? "doc.active" : "doc.draft")}</Pill>}
      foot={contracts.map((contract) => <Button key={contract.id} asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/contracts/${contract.id}`}>{contracts.length > 1 ? contract.number : t("w.open")}</Link></Button>)}
    >
      <p className="text-lg font-bold leading-tight [overflow-wrap:anywhere]">{first.number}</p>
      {first.passed !== null && <Bar percent={first.passed} />}
      <p className="text-sm text-muted-foreground">{first.endDate === null || first.daysLeft === null ? t("doc.open") : first.daysLeft >= 0 ? t("doc.left", { date: day(first.endDate), n: first.daysLeft }) : t("doc.over", { date: day(first.endDate) })}</p>
    </Widget>
  )
}

/* ── Loyalty ── */

export function LoyaltyWidget({ loyalty }: { loyalty: CardLoyalty }) {
  const t = useTranslations("personCard")
  return (
    <Widget id="loyalty" icon="loyalty" title={t("pts.title")} hint={t("pts.hint")} pill={loyalty.tier ? <Pill>{loyalty.tier}</Pill> : undefined} foot={<Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/loyalty/accounts/${loyalty.accountId}`}>{t("w.open")}</Link></Button>}>
      <p className="text-2xl font-bold tabular-nums leading-tight">{t("pts.points", { n: loyalty.points })}</p>
      {loyalty.next && <Bar percent={(loyalty.points / loyalty.next.cost) * 100} className="bg-orange-500" />}
      <p className="text-sm leading-snug text-muted-foreground">{loyalty.next ? t("pts.left", { name: loyalty.next.name, n: loyalty.next.missing }) : t("pts.enough")}</p>
    </Widget>
  )
}

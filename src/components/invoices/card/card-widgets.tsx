"use client"

/** Beside the sheet: the payments, «CRM özü xatırladır» and the customer's link (docs/mockups/invoices). */
import { useEffect, useState, type ReactNode } from "react"
import { Bell, Check, CircleAlert, Link2, Minus, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { addDays, PLAN_FAR, PLAN_MAX_STEPS, readReminderPlan, type ReminderPlan } from "@/lib/invoices/reminder-plan"
import { cn } from "@/lib/utils"
import { askInvoices, PANEL, useInvoiceWords } from "../board/kit"
import type { CardInvoice, CardPayment, CardState } from "./model"

export function CardWidget({ icon, title, action, children, testId, className }: { icon: string; title: string; action?: ReactNode; children: ReactNode; testId: string; className?: string }) {
  return (
    <section className={cn(PANEL, "flex flex-col gap-3 p-4 @[760px]:p-5", className)} data-testid={testId}>
      <header className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={icon} alt="" className="h-9 w-9 shrink-0" />
        <h2 className="min-w-0 flex-1 text-[18px] font-bold leading-tight tracking-tight">{title}</h2>{action}
      </header>
      {children}
    </section>
  )
}

export function PaymentsWidget({ invoice, state, canPay, canTakeOff, onPay, onTakeOff }: { invoice: CardInvoice; state: CardState; canPay: boolean; canTakeOff: boolean; onPay: () => void; onTakeOff: (payment: CardPayment) => void }) {
  const { t, money, day } = useInvoiceWords()
  return (
    <CardWidget testId="card-payments" icon="/icons/accounting/in.svg" title={t("payments.title")} action={canPay && (state.group === "late" || state.group === "wait") ? <Button variant="outline" className="h-10 !rounded-xl" data-testid="payments-add" onClick={onPay}><Plus aria-hidden />{t("payments.add")}</Button> : undefined}>
      {invoice.payments.length === 0 ? <p className="text-[14.5px] text-muted-foreground">{t(state.group === "draft" ? "payments.draft" : "payments.none")}</p> : (
        <ul className="divide-y">
          {invoice.payments.map((payment) => (
            <li key={payment.id} className="grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 first:pt-0 last:pb-0">
              <Check className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden />
              <b className="font-semibold tabular-nums">{money(payment.amount, invoice.currency)}</b>
              {canTakeOff ? <button type="button" data-testid="remove-payment" onClick={() => onTakeOff(payment)} className="rounded text-sm font-medium text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">{t("payments.takeOff")}</button> : <span />}
              <span className="col-start-2 col-end-[-1] text-[13.5px] text-muted-foreground [overflow-wrap:anywhere]">{[day(payment.paymentDate.slice(0, 10)), t(`method.${payment.paymentMethod}`), payment.reference, payment.notes].filter(Boolean).join(", ")}</span>
            </li>
          ))}
        </ul>
      )}
    </CardWidget>
  )
}

/** Off until somebody presses it; by letter only — the CRM cannot start a WhatsApp chat by itself without Meta's texts. */
export function PlanWidget({ invoice, state, canWrite, mayForAll, onSaved }: { invoice: CardInvoice; state: CardState; canWrite: boolean; mayForAll: boolean; onSaved: () => void }) {
  const words = useInvoiceWords()
  const { t, day } = words
  const stored = readReminderPlan(invoice.reminderPlan)
  const [plan, setPlan] = useState<ReminderPlan>(stored)
  const [editing, setEditing] = useState(false)
  const storedKey = JSON.stringify(stored)
  useEffect(() => { setPlan(JSON.parse(storedKey) as ReminderPlan) }, [storedKey])
  const over = state.group === "paid" || state.group === "off"
  const save = async (next: ReminderPlan, forNew = false) => {
    setPlan(next)
    try {
      await askInvoices(`/api/v1/invoices/${invoice.id}/reminder-plan`, "PUT", { ...next, ...(forNew ? { forNew: true } : {}) })
      if (forNew) toast.success(t(next.on ? "plan.forNewDone" : "plan.forNewOff"))
      onSaved()
    } catch (error) {
      setPlan(stored)
      toast.error(words.refusal(error))
    }
  }
  const move = (index: number, by: number) => {
    const next = plan.days[index] + by
    if (Math.abs(next) > PLAN_FAR || plan.days.includes(next)) return
    setPlan({ ...plan, days: plan.days.map((value, place) => (place === index ? next : value)).sort((a, b) => a - b) })
  }
  const due = invoice.dueDate?.slice(0, 10) ?? null
  const wentOn = (planDay: number) => invoice.reminders?.find((one) => one.planDay === planDay && one.dueOn === due)
  const link = "rounded text-sm font-medium text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300"
  return (
    <CardWidget testId="card-plan" icon="/icons/documents/deadline.svg" title={t("plan.title")} action={<Switch checked={plan.on} disabled={!canWrite || (over && !plan.on)} onCheckedChange={(on) => void save({ ...plan, on })} aria-label={t("plan.title")} data-testid="plan-switch" className="data-[state=checked]:bg-emerald-700" />}>
      {!plan.on ? <p className="text-[14.5px] text-muted-foreground">{t("plan.off")}</p> : <>
        {invoice.chain?.active && <p className="flex gap-2 text-[14.5px] text-amber-800 dark:text-amber-300"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{t("plan.chainRuns")}</p>}
        {!state.email && <p className="flex gap-2 text-[14.5px] text-amber-800 dark:text-amber-300"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{t("plan.noEmail")}</p>}
        <ul className="divide-y">
          {plan.days.map((value, index) => {
            const gone = wentOn(value)
            return (
              <li key={index} className="grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 first:pt-0">
                {gone ? <Check className="h-5 w-5 text-emerald-700 dark:text-emerald-400" aria-hidden /> : <Bell className="h-5 w-5 text-muted-foreground" aria-hidden />}
                <b className="text-[15px] font-semibold">{value < 0 ? t("plan.before", { days: -value }) : value === 0 ? t("plan.onDay") : t("plan.after", { days: value })}</b>
                {editing && !gone ? <span className="flex gap-1"><Step label={t("plan.earlier")} onClick={() => move(index, -1)}><Minus aria-hidden /></Step><Step label={t("plan.later")} onClick={() => move(index, 1)}><Plus aria-hidden /></Step>{plan.days.length > 1 && <button type="button" className={cn(link, "ml-1")} onClick={() => setPlan({ ...plan, days: plan.days.filter((_, place) => place !== index) })}>{t("plan.remove")}</button>}</span> : <span />}
                <span className="col-start-2 col-end-[-1] text-[13.5px] text-muted-foreground">{due ? day(addDays(due, value)) : t("plan.noDue")}{gone && `, ${t(gone.status === "failed" ? "plan.failed" : "plan.went")}`}</span>
              </li>
            )
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="mr-auto text-[14px] text-muted-foreground">{t("plan.stops")}</span>
          {canWrite && !over && (editing
            ? <>{plan.days.length < PLAN_MAX_STEPS && <button type="button" className={link} onClick={() => { const last = plan.days.at(-1)! + 7; if (last <= PLAN_FAR) setPlan({ ...plan, days: [...plan.days, last] }) }}>{t("plan.add")}</button>}<Button className="h-9 !rounded-xl" data-testid="plan-save" onClick={() => { setEditing(false); void save(plan) }}>{t("plan.done")}</Button></>
            : <button type="button" className={link} data-testid="plan-edit" onClick={() => setEditing(true)}>{t("plan.change")}</button>)}
        </div>
      </>}
      {mayForAll && !editing && plan.on !== !!invoice.planForNew && <button type="button" className={cn(link, "self-start text-left")} data-testid="plan-for-new" onClick={() => void save(plan, true)}>{t(plan.on ? "plan.forNew" : "plan.stopForNew")}</button>}
    </CardWidget>
  )
}

function Step({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-label={label} onClick={onClick} className="grid h-9 w-9 place-items-center rounded-[10px] border bg-card hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-4 [&_svg]:w-4">{children}</button>
}

export type PayLink = { url: string; held?: undefined; onlinePayment: { available: true } | { available: false; reason: string } } | { url: null; held: { contractNumber: string } }

export function LinkWidget({ link, onCopy, className }: { link: PayLink | null; onCopy: () => void; className?: string }) {
  const { t } = useInvoiceWords()
  const text = !link ? "" : link.url === null ? t("link.held", { number: link.held.contractNumber }) : t(link.onlinePayment.available ? "link.card" : "link.plain")
  return (
    <CardWidget testId="card-link-block" className={className} icon="/icons/documents/pdf.svg" title={t("link.title")}>
      <p className="text-[14.5px] text-muted-foreground">{text}</p>
      {link?.url && <a href={link.url} target="_blank" rel="noreferrer" className="rounded-xl bg-muted/70 px-3.5 py-2.5 text-[14px] text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{link.url.replace(/^https?:\/\//, "").replace(/\?.*$/, "")}</a>}
      <Button variant="outline" className="mt-auto h-11 self-start !rounded-xl text-[15px]" disabled={!link?.url} data-testid="invoice-pay-link" onClick={onCopy}><Link2 aria-hidden />{t("link.copy")}</Button>
    </CardWidget>
  )
}

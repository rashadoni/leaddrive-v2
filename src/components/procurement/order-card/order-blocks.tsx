"use client"

/** Under the band: the lines with what has arrived, who approves, the facts and the history with names. */
import { useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Clock, Minus, Pencil, X } from "lucide-react"
import { BudgetHintLine, PurposeFact } from "@/components/procurement/budget/purpose"
import { formatQuantity } from "@/components/procurement/format"
import { Block, PANEL, priceText, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { dueOf, isClosed, isEditable, type OrderDetail, type OrderEvent, type OrderItem, type OrderStep } from "./model"

export function OrderLines({ order, seesPrices, mayEdit, onEdit }: { order: OrderDetail; seesPrices: boolean; mayEdit: boolean; onEdit: () => void }) {
  const t = useTranslations("procurement.orderCard")
  const td = useTranslations("procurement.orderDetail")
  const tc = useTranslations("procurement.common")
  const locale = useLocale()
  const amount = (value: string | number, unit: string | null) => `${formatQuantity(value, locale)}${unit ? ` ${unit}` : ""}`
  // Before anything can arrive a row of zeros says nothing.
  const arriving = !isEditable(order) && order.status !== "pending_approval"
  const got = (item: OrderItem) => {
    const due = dueOf(item), some = Number(item.receivedQuantity) > 0
    return <span className={cn("tabular-nums", due === 0 ? "font-semibold text-emerald-800 dark:text-emerald-300" : some && "font-semibold text-amber-800 dark:text-amber-300")}>{due === 0 ? <><Check className="mr-1 inline h-4 w-4" aria-hidden />{amount(item.receivedQuantity, item.unit)}</> : t("of", { count: formatQuantity(item.receivedQuantity, locale), all: amount(item.quantity, item.unit) })}</span>
  }
  const money = (value: string | null, one = false) => (value === null ? "" : one ? priceText(Number(value), order.currency, locale) : sumText(Number(value), order.currency, locale))
  return (
    <Block title={td("items")} testId="order-lines" side={mayEdit ? <Button variant="outline" className="min-h-11 rounded-xl" data-testid="order-edit-lines" onClick={onEdit}><Pencil className="mr-1.5 h-4 w-4" />{t("edit")}</Button> : undefined}>
      <table className="hidden w-full text-[15px] @[640px]:table">
        <thead>
          <tr className="border-b text-left text-sm text-muted-foreground [&>th]:py-2 [&>th]:font-medium">
            <th className="pr-4">{tc("item")}</th><th className="pr-4 text-right">{tc("quantity")}</th>
            {seesPrices && <><th className="pr-4 text-right">{tc("price")}</th><th className={cn("text-right", arriving && "pr-4")}>{tc("amount")}</th></>}
            {arriving && <th className="text-right">{td("received")}</th>}
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.id} data-testid={`order-line-${item.id}`} className="border-b align-top last:border-b-0 [&>td]:py-3">
              <td className="pr-4 font-medium [overflow-wrap:anywhere]">{item.name}</td><td className="whitespace-nowrap pr-4 text-right tabular-nums">{amount(item.quantity, item.unit)}</td>
              {seesPrices && <><td className="whitespace-nowrap pr-4 text-right tabular-nums">{money(item.unitPrice, true)}</td><td className={cn("whitespace-nowrap text-right font-semibold tabular-nums", arriving && "pr-4")}>{money(item.total)}</td></>}
              {arriving && <td className="whitespace-nowrap text-right">{got(item)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y @[640px]:hidden">
        {order.items.map((item) => (
          <li key={item.id} className="grid gap-1 py-3 first:pt-0 last:pb-0">
            <span className="flex items-baseline justify-between gap-3"><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{item.name}</span>{seesPrices && <span className="shrink-0 font-semibold tabular-nums">{money(item.total)}</span>}</span>
            <span className="text-sm text-muted-foreground">{amount(item.quantity, item.unit)}{seesPrices && ` × ${money(item.unitPrice, true)}`}</span>
            {arriving && <span className="text-sm">{td("received")}: {got(item)}</span>}
          </li>
        ))}
      </ul>
      {!isClosed(order) && !isEditable(order) && mayEditLater(order) && seesPrices && <p className="mt-3 text-sm text-muted-foreground">{td("editHint")}</p>}
    </Block>
  )
}
/** The rule about editing is worth a line only while the order can still be cancelled and made anew. */
const mayEditLater = (order: OrderDetail) => order.status === "pending_approval" || order.status === "approved"

export function OrderApproval({ order, approver }: { order: OrderDetail; approver: (step: OrderStep) => string }) {
  const t = useTranslations("procurement.orderCard")
  const td = useTranslations("procurement.orderDetail")
  const ts = useTranslations("procurement.common.stepStatus")
  const { moment } = useCardDays()
  const past = order.approvalHistory ?? []
  const icon: Record<string, ReactNode> = { approved: <Check />, rejected: <X />, pending: <Clock />, skipped: <Minus /> }
  const tint: Record<string, string> = { approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300", rejected: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300", pending: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" }
  const row = (step: OrderStep, old?: boolean) => {
    // A step is given to a role; who of them decided is worth saying.
    const by = step.actedById && order.people?.[step.actedById], who = approver(step)
    return (
      <li key={step.id} className="flex gap-3 py-2.5 first:pt-0 last:pb-0" data-testid={`order-step-${step.id}`}>
        <span aria-hidden className={cn("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full [&_svg]:h-4 [&_svg]:w-4", tint[step.status] ?? "bg-muted text-muted-foreground")}>{icon[step.status]}</span>
        <span className="grid min-w-0 gap-0.5">
          <span className="font-semibold [overflow-wrap:anywhere]">{old ? "" : `${step.stepNo}. `}{who}{by && by !== who && <span className="font-normal text-muted-foreground"> · {by}</span>}</span>
          <span className="text-sm text-muted-foreground">{old && `${td("revision", { n: step.revision })} · `}{ts.has(step.status) ? ts(step.status as never) : step.status}{step.actedAt && ` · ${moment(step.actedAt)}`}</span>
          {step.comment && <span className="text-sm [overflow-wrap:anywhere]">«{step.comment}»</span>}
        </span>
      </li>
    )
  }
  return (
    <Block title={td("approvals")} testId="order-approval">
      {order.approvals.length === 0 ? <p className="text-sm text-muted-foreground">{t("noChain")}</p> : <ol className="divide-y">{order.approvals.map((step) => row(step))}</ol>}
      {past.length > 0 && <div className="mt-3 border-t pt-3"><p className="mb-2 text-sm text-muted-foreground">{t("before")}</p><ol className="divide-y">{past.filter((step) => step.actedAt).map((step) => row(step, true))}</ol></div>}
    </Block>
  )
}

/** Whose money it is; before the order is decided — how the budget stands and what is left of it after this order. */
export function OrderBudget({ order, mayEdit, busy, onSave }: { order: OrderDetail; mayEdit: boolean; busy: boolean; onSave: (next: { departmentId: string | null; category: string | null }) => void }) {
  const t = useTranslations("procurement.budgets.purpose"), locale = useLocale()
  const { budget, department } = order
  if (!department && !mayEdit) return null
  const after = budget && budget.free !== undefined && budget.sum !== null ? Math.round((budget.free - budget.sum) * 100) / 100 : null
  return (
    <div className={cn(PANEL, "grid min-w-0 gap-2.5 p-4 empty:hidden @[640px]:p-5")} data-testid="order-budget">
      <PurposeFact department={department ?? null} category={order.category ?? null} mayEdit={mayEdit} busy={busy} onSave={onSave} />
      {budget && <BudgetHintLine hint={budget} chosen />}
      {order.overBudget?.reason && budget?.currency && <p className="text-sm font-semibold text-red-700 dark:text-red-300 [overflow-wrap:anywhere]" data-testid="order-budget-reason">{t("overSaid", { sum: sumText(order.overBudget.sum, budget.currency, locale), reason: order.overBudget.reason })}</p>}
      {after !== null && <p className={cn("text-sm font-semibold", after < 0 ? "text-red-700 dark:text-red-300" : "text-muted-foreground")} data-testid="order-budget-after">{t(after < 0 ? "afterOver" : "after", { sum: sumText(Math.abs(after), budget!.currency!, locale) })}</p>}
    </div>
  )
}

export function OrderAbout({ order }: { order: OrderDetail }) {
  const t = useTranslations("procurement.orderCard")
  const tc = useTranslations("procurement.common")
  const { day } = useCardDays()
  const { email, phone } = order.supplier, link = "font-semibold underline-offset-4 hover:underline [overflow-wrap:anywhere]"
  const author = order.createdById && order.people?.[order.createdById]
  const facts: [string, string, ReactNode][] = [
    ["phone", t("phone"), phone && <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={link}>{phone}</a>],
    ["email", t("email"), email && <a href={`mailto:${email}`} className={link}>{email}</a>],
    ["author", t("author"), author],
    ["created", tc("created"), day(order.createdAt)],
  ]
  return (
    <Block title={t("about")} testId="order-about">
      <dl className="grid gap-3">{facts.map(([key, label, value]) => value && <div key={key} className="min-w-0"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-semibold [overflow-wrap:anywhere]" data-testid={`order-fact-${key}`}>{value}</dd></div>)}</dl>
      {order.note && <p className="mt-3 whitespace-pre-wrap border-t pt-3 [overflow-wrap:anywhere]" data-testid="order-note">{order.note}</p>}
    </Block>
  )
}

const SHOWN = 6
export function OrderHistory({ order }: { order: OrderDetail }) {
  const t = useTranslations("procurement.orderCard")
  const td = useTranslations("procurement.orderDetail")
  const ts = useTranslations("procurement.common.orderStatus")
  const locale = useLocale()
  const { day, moment } = useCardDays()
  const [all, setAll] = useState(false)
  const names = new Map(order.items.map((item) => [item.id, item]))

  const line = (event: OrderEvent): { what: string; more?: string } => {
    const data = event.data ?? {}, word = (key: string) => (typeof data[key] === "string" && data[key] ? String(data[key]) : undefined)
    if (event.type === "status" && event.toStatus) return { what: ts.has(event.toStatus) ? ts(event.toStatus as never) : event.toStatus, more: word("comment") }
    if (event.type === "approval") return { what: t(data.decision === "reject" ? "stepRejected" : "stepApproved", { n: Number(data.stepNo ?? 0) }), more: word("comment") }
    if (event.type === "no_tender") return { what: t("noTender"), more: word("reason") }
    if (event.type === "emailed") return { what: t(data.ok === false ? "mailFailed" : "mailSent"), more: word("to") }
    if (event.type === "delivery_date") return { what: word("to") ? t("newDate", { day: day(word("to")) }) : t("dateGone"), more: word("note") }
    if (event.type.startsWith("supplier_")) return { what: t.has(`supplier.${event.type.slice(9)}`) ? t(`supplier.${event.type.slice(9) as "confirmed" | "other_day" | "refused" | "shipped" | "file"}`, { day: word("to") ? day(word("to")) : "" }) : event.type, more: [word("contact"), word("note") ?? word("name")].filter(Boolean).join(": ") || undefined }
    if (event.type === "receipt_undone") return { what: t("receiptUndone") }
    if (event.type === "receipt") {
      const items = Array.isArray(data.items) ? data.items as { itemId: string; quantity: number }[] : []
      const came = items.flatMap((one) => { const item = names.get(one.itemId); return item ? [`${item.name}: ${formatQuantity(one.quantity, locale)}${item.unit ? ` ${item.unit}` : ""}`] : [] })
      return { what: td("event.receipt"), more: [came.join(", "), word("note")].filter(Boolean).join(". ") || undefined }
    }
    return { what: td.has(`event.${event.type}`) ? td(`event.${event.type}` as never) : event.type }
  }
  const events = order.events
  return (
    <Block title={td("history")} testId="order-history">
      <ol className="divide-y">
        {(all ? events : events.slice(0, SHOWN)).map((event) => {
          const { what, more } = line(event), who = event.actorId && order.people?.[event.actorId]
          return (
            <li key={event.id} className="grid gap-0.5 py-2.5 first:pt-0 last:pb-0" data-testid={`order-event-${event.type}`}>
              <span className="font-medium [overflow-wrap:anywhere]">{what}</span>
              {more && <span className="text-sm [overflow-wrap:anywhere]">{more}</span>}
              <span className="text-sm text-muted-foreground">{[who, moment(event.createdAt)].filter(Boolean).join(" · ")}</span>
            </li>
          )
        })}
      </ol>
      {!all && events.length > SHOWN && <Button variant="ghost" className="mt-2 min-h-11 rounded-xl px-3" data-testid="order-history-all" onClick={() => setAll(true)}>{t("showAll", { count: events.length })}</Button>}
    </Block>
  )
}

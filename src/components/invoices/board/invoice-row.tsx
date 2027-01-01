"use client"

/** One invoice of «Счета»: who, what for, in which state in words, how much, and the one thing to do with it now. */
import Link from "next/link"
import { Bell, Check, Eye, Repeat, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ShipmentBadge } from "@/components/invoices/invoice-shipment"
import type { BoardRow } from "@/lib/invoices/board"
import { cn } from "@/lib/utils"
import { InvoiceForm, type ActionInvoice, type InvoiceAct } from "./actions"
import { Face, useInvoiceWords, type InvoiceWords } from "./kit"

export const actionOf = (row: BoardRow): ActionInvoice => ({
  id: row.id, number: row.number, balance: row.group === "draft" ? row.total : row.balance, total: row.total, currency: row.currency, dueDate: row.dueDate, late: row.late,
  person: row.customer.person, email: row.customer.email, phone: row.customer.phone, language: row.language, paidOn: row.said?.kind === "paid" ? row.said.day : null,
})

export const TONE = { late: "text-red-700 dark:text-red-400", wait: "text-amber-800 dark:text-amber-300", paid: "text-emerald-700 dark:text-emerald-400", draft: "text-muted-foreground", off: "text-muted-foreground" } as const

/** The customer said something on the page of the invoice that is still to be acted on. */
const saysNow = (row: BoardRow): boolean => !!row.said && (row.group === "late" || row.group === "wait" || (row.group === "paid" && row.said.kind === "question"))
/** A question and a broken promise are pressing; «we have paid» and a named day wait. */
export const toneOf = (row: BoardRow): string => (saysNow(row) ? (row.said!.kind === "question" || row.said!.passed ? TONE.late : TONE.wait) : TONE[row.group])

/** The state in words, and what was last heard of it. */
export function stateWords(row: BoardRow, words: InvoiceWords): { title: string; sub: string } {
  const { t, day } = words
  // The customer's own word comes before what the calendar says: it is what a person acts on.
  if (saysNow(row)) {
    const { kind, passed, day: named } = row.said!
    if (kind === "question") return { title: t("state.question"), sub: t("state.questionText") }
    if (kind === "paid") return { title: t("state.saidPaid"), sub: t("state.saidPaidText") }
    return { title: t(passed ? "state.saidPassed" : "state.saidLater", { day: day(named) }), sub: t("state.saidLaterText") }
  }
  if (row.group === "late") return { title: t("state.late", { days: row.late ?? 0 }), sub: row.reminded?.answered ? t("state.answered", { day: day(row.reminded.answered) }) : row.reminded ? t(row.reminded.read ? "state.readWhatsapp" : row.reminded.channel === "whatsapp" ? "state.remindedWhatsapp" : "state.reminded", { day: day(row.reminded.at) }) : t("state.notReminded") }
  if (row.group === "wait") return {
    title: row.late === null ? t("state.noDay") : row.late >= 0 ? t("state.today") : t("state.left", { days: -row.late }),
    sub: row.viewedAt ? t("state.opened", { day: day(row.viewedAt) }) : t("state.notOpened"),
  }
  if (row.group === "paid") return { title: t("state.paid"), sub: row.payment ? t("state.paidBy", { day: day(row.payment.at), how: t(`method.${row.payment.method}`) }) : "" }
  if (row.group === "off") return { title: t(row.status === "refunded" ? "state.refunded" : "state.cancelled"), sub: "" }
  return { title: t("state.notSent"), sub: row.recurring ? t("state.bySchedule") : row.issueDate ? t("state.written", { day: day(row.issueDate) }) : "" }
}

const ROW = "relative flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-2 py-3 transition-colors hover:bg-muted/50 @[760px]:grid @[760px]:grid-cols-[44px_minmax(0,1.5fr)_minmax(0,1.05fr)_142px_132px] @[760px]:gap-x-4 @[760px]:px-3.5 @[760px]:py-2.5"
export const rowClass = (first: boolean, className?: string) => cn(ROW, !first && "before:absolute before:left-[64px] before:right-2 before:top-0 before:h-px before:bg-border @[760px]:before:left-[74px] @[760px]:before:right-3.5", className)
export const ROW_BUTTON = "order-3 h-10 !rounded-xl px-3 text-[14.5px] @[760px]:order-none @[760px]:w-full max-[759px]:[&_svg]:hidden"

/**
 * On a phone the menu leaves the list ~270 px: a sum beside the name left two letters of the customer. There the name takes
 * its whole line, and under it stand the state and, at the right edge, the sum over its button.
 */
export const PHONE = {
  row: "@max-[420px]:grid @max-[420px]:grid-cols-[44px_minmax(0,1fr)_auto]",
  name: "@max-[420px]:col-span-2",
  state: "@max-[420px]:col-[1/span_2] @max-[420px]:row-[2/span_2] @max-[420px]:self-start",
  sum: "@max-[420px]:col-start-3 @max-[420px]:row-start-2",
  button: "@max-[420px]:col-start-3 @max-[420px]:row-start-3",
} as const

const ACT: Record<BoardRow["group"], InvoiceAct | null> = { late: "remind", wait: "pay", draft: "send", paid: null, off: null }
// A question is answered on the invoice itself; who says they have paid or named a day is not reminded.
const actOf = (row: BoardRow): InvoiceAct | null => (saysNow(row) ? (row.said!.kind === "question" ? null : row.said!.passed ? "remind" : "pay") : ACT[row.group])

export function InvoiceRow({ row, first, open, canWrite, shipped, onOpen, onDone }: {
  row: BoardRow
  first: boolean
  /** The form under the row, if it is open. */
  open: InvoiceAct | null
  canWrite: boolean
  /** null — the company has no «Склад». */
  shipped: boolean | null
  onOpen: (act: InvoiceAct | null) => void
  onDone: () => void
}) {
  const words = useInvoiceWords()
  const { t, money } = words
  const state = stateWords(row, words)
  const owed = row.group === "late" || row.group === "wait"
  const part = owed && row.paid > 0
  const act = canWrite ? actOf(row) : null
  const href = `/invoices/${row.id}`
  return (
    <>
      <div className={rowClass(first, PHONE.row)} data-testid="invoice-row" data-invoice={row.id} data-group={row.group}>
        <Face name={row.customer.name} />
        <Link href={href} className={cn("group min-w-[33%] flex-1 basis-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", PHONE.name)}>
          <b className="block truncate text-[15.5px] font-semibold underline-offset-4 group-hover:underline">{row.customer.name ?? t("noCustomer")}</b>
          <span className="flex min-w-0 items-center gap-1.5 text-[13.5px] leading-snug text-muted-foreground @max-[420px]:flex-wrap">
            {row.recurring && <Repeat className="h-3.5 w-3.5 shrink-0" aria-label={t("state.bySchedule")} />}
            <span className="truncate">{row.number} · {row.title}</span>
            {shipped !== null && row.group !== "draft" && <ShipmentBadge shipped={shipped} />}
          </span>
        </Link>
        <div className={cn("order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none", PHONE.state)}>
          <b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", toneOf(row))}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{state.title}</b>
          {state.sub && <span className="block truncate text-[13.5px] leading-snug text-muted-foreground">{state.sub}</span>}
        </div>
        <div className={cn("order-1 text-right tabular-nums @[760px]:order-none", PHONE.sum)}>
          <b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(owed ? row.balance : row.total, row.currency)}</b>
          {part && <>
            <span className="block whitespace-nowrap text-[13px] text-muted-foreground">{t("leftOf", { total: money(row.total, row.currency) })}</span>
            <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"><i className="block h-full rounded-full bg-emerald-600" style={{ width: `${Math.min(100, (row.paid / Math.max(row.total, 0.01)) * 100)}%` }} /></span>
          </>}
        </div>
        {act
          ? <Button variant="outline" data-crm-color-role={act === "remind" ? "status" : undefined} data-testid={`row-${act}`} aria-expanded={open === act} onClick={() => onOpen(open === act ? null : act)} className={cn(ROW_BUTTON, PHONE.button, act === "remind" && "border-orange-200 bg-orange-50 text-orange-800 hover:border-orange-700 hover:bg-orange-50 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300", open === act && "border-orange-700 text-orange-800 dark:text-orange-300")}>
              {act === "remind" ? <Bell aria-hidden /> : act === "pay" ? <Check aria-hidden /> : <Send aria-hidden />}{t(`act.${act}`)}
            </Button>
          : <Button asChild variant="outline" className={cn(ROW_BUTTON, PHONE.button)}><Link href={href}><Eye aria-hidden />{t("act.open")}</Link></Button>}
      </div>
      {open && <div className="mx-1 mb-2.5 mt-0.5 rounded-2xl bg-muted/60 p-4 @container @[760px]:mx-2 @[760px]:p-5"><InvoiceForm key={`${row.id}-${open}`} act={open} invoice={actionOf(row)} onClose={() => onOpen(null)} onDone={() => { onOpen(null); onDone() }} /></div>}
    </>
  )
}

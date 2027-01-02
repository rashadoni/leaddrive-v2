"use client"

/** Under the document of a payment: what was paid and whether the bank confirms it, what is known of it, what happened. */
import type { ReactNode } from "react"
import Link from "next/link"
import { Ban, CalendarDays, Check, FileText, HandCoins, Landmark, Phone, Tag, User, X } from "lucide-react"
import { PANEL, phoneText } from "@/components/invoices/board/kit"
import { CardWidget } from "@/components/invoices/card/card-widgets"
import type { PayCard, PayCardPayment } from "@/lib/finance/pay/card"
import { formatDateTime } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { useBooksOpen } from "../books-strip"
import { LINK, usePayWords } from "./kit"

export function PaymentsWidget({ card, canDelete, onTakeBack }: { card: PayCard; canDelete: boolean; onTakeBack: (payment: PayCardPayment) => void }) {
  const { t, books, money, day } = usePayWords()
  const booksOpen = useBooksOpen()
  return (
    <CardWidget className="@[760px]:p-6" titleClassName="text-xl" testId="card-payments" icon="/icons/accounting/pay.svg" title={t("paid.title")}>
      {card.payments.length === 0 ? <p className="text-sm text-muted-foreground">{card.row.books && card.row.paid > 0 ? books("pay.paidThere") : t("paid.none")}{card.row.books && card.row.paid > 0 && booksOpen && <> <Link href={card.row.books.href} className={LINK} data-testid="paid-there">{books("pay.open")}</Link></>}</p> : (
        <ul className="divide-y">
          {card.payments.map((payment) => (
            <li key={payment.id} className="grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-3 py-2" data-testid="card-payment">
              <Check className={cn("h-5 w-5", payment.confirmed ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")} aria-hidden />
              <b className="font-semibold tabular-nums">{money(payment.amount, payment.currency)}</b>
              {canDelete ? <button type="button" className={cn(LINK, "min-h-9 text-sm")} data-testid="take-back" onClick={() => onTakeBack(payment)}>{t("undo")}</button> : <span />}
              <span className="col-[2/-1] text-sm text-muted-foreground">{[day(payment.at), payment.cash ? t("pay.cash") : payment.account, payment.by].filter(Boolean).join(", ")}. {payment.confirmed ? t("paid.confirmed", { day: day(payment.confirmed.at) }) : payment.cash ? "" : t("paid.waits")}</span>
            </li>
          ))}
        </ul>
      )}
    </CardWidget>
  )
}

export function PayFacts({ card }: { card: PayCard }) {
  const { t, money, day } = usePayWords()
  const { row } = card
  const facts: { id: string; icon: ReactNode; value: string }[] = [
    { id: "addedBy", icon: <User />, value: card.addedBy ?? "" },
    { id: "due", icon: <CalendarDays />, value: row.dueDate ? day(row.dueDate) : "" },
    { id: "source", icon: <FileText />, value: t(`source.${row.source}`) },
    { id: "phone", icon: <Phone />, value: phoneText(card.requisites.phone) ?? "" },
    { id: "year", icon: <HandCoins />, value: card.supplier.year > 0 ? money(card.supplier.year, row.currency) : "" },
    { id: "category", icon: <Tag />, value: card.category ?? "" },
  ].filter((fact) => fact.value)
  return (
    <dl className={cn(PANEL, "order-last grid content-center py-2 @[560px]:grid-cols-2 @[900px]:order-none")} data-testid="card-facts">
      {facts.map((fact) => (
        <div key={fact.id} className="flex items-center gap-3 px-6 py-2">
          <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-muted text-muted-foreground [&_svg]:h-[18px] [&_svg]:w-[18px]">{fact.icon}</span>
          <div className="min-w-0"><dt className="text-sm text-muted-foreground">{t(`facts.${fact.id}`)}</dt><dd className="font-semibold leading-snug [overflow-wrap:anywhere]">{fact.value}</dd></div>
        </div>
      ))}
    </dl>
  )
}

const SIGN: Record<PayCard["history"][number]["kind"], { icon: ReactNode; tone?: string }> = {
  came: { icon: <FileText /> },
  agreed: { icon: <Check />, tone: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  refused: { icon: <X />, tone: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300" },
  paid: { icon: <Landmark />, tone: "bg-orange-50 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300" },
  bank: { icon: <Check />, tone: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  off: { icon: <Ban /> },
}

export function PayHistory({ card }: { card: PayCard }) {
  const { t, locale, money, day } = usePayWords()
  return (
    <CardWidget className="@[760px]:p-6" titleClassName="text-xl" testId="card-history" icon="/icons/kabinet/clock.svg" title={t("history.title")}>
      <ul className="grid gap-1">
        {card.history.map((line, index) => {
          const sub = [line.kind === "came" ? t(`source.${card.row.source}`) : null, line.by, line.note].filter(Boolean).join(line.kind === "refused" ? ": " : ", ")
          return (
            <li key={`${line.kind}-${index}`} className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-4 py-2 @[560px]:grid-cols-[40px_minmax(0,1fr)_auto]">
              <span aria-hidden className={cn("row-span-2 grid h-10 w-10 place-items-center rounded-full bg-muted text-muted-foreground @[560px]:row-span-1 [&_svg]:h-[19px] [&_svg]:w-[19px]", SIGN[line.kind].tone)}>{SIGN[line.kind].icon}</span>
              <div className="min-w-0"><b className="font-semibold">{t(`history.${line.kind}`, { sum: line.amount === null ? "" : money(line.amount, card.row.currency) })}</b>{sub && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{sub}</p>}</div>
              <time className="text-sm text-muted-foreground" dateTime={line.at}>{line.kind === "bank" ? day(line.at.slice(0, 10)) : formatDateTime(line.at, locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", ...(new Date(line.at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })}</time>
            </li>
          )
        })}
      </ul>
    </CardWidget>
  )
}

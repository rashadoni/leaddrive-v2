"use client"

/** The invoice's sayings under the sheet: with whom and what it is tied to, and everything that happened to it. */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { Bell, CalendarDays, Check, CircleAlert, Clock, Eye, FileText, Handshake, Mail, MessageCircle, Phone, Send, User } from "lucide-react"
import { formatDateTime } from "@/lib/format-date"
import { paymentTermsKey } from "@/lib/invoices/payment-terms"
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"
import { PANEL, phoneText, useInvoiceWords } from "../board/kit"
import { CardWidget } from "./card-widgets"
import type { CardInvoice, CardState } from "./model"

export function CardFacts({ invoice, state }: { invoice: CardInvoice; state: CardState }) {
  const { t } = useInvoiceWords()
  const words = useTranslations("invoices")
  const facts: { id: string; icon: ReactNode; value: ReactNode }[] = []
  const add = (id: string, icon: ReactNode, value: ReactNode, href?: string | null) => { if (value) facts.push({ id, icon, value: href ? <Link href={href} className="underline-offset-4 hover:underline">{value}</Link> : value }) }
  add("contact", <User />, invoice.contact?.fullName, invoice.contact && `/contacts/${invoice.contact.id}`)
  add("phone", <Phone />, phoneText(state.phone))
  add("email", <Mail />, state.email)
  add("deal", <Handshake />, invoice.deal?.name, invoice.deal && `/deals/${invoice.deal.id}`)
  add("contract", <FileText />, invoice.contract?.contractNumber, invoice.contract && `/contracts/${invoice.contract.id}`)
  const terms = invoice.paymentTerms ? paymentTermsKey(invoice.paymentTerms) : null
  add("terms", <CalendarDays />, terms ? (["dueOnReceipt", "net15", "net30", "net45", "net60"].includes(terms) ? words(terms) : t("facts.ownTerms")) : null)
  if (facts.length === 0) return null
  return (
    <dl className={cn(PANEL, "grid py-1.5 @[560px]:grid-cols-2 @[900px]:grid-cols-3")} data-testid="card-facts">
      {facts.map((fact) => (
        <div key={fact.id} className="flex items-center gap-3 px-5 py-2.5">
          <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-muted text-muted-foreground [&_svg]:h-[18px] [&_svg]:w-[18px]">{fact.icon}</span>
          <div className="min-w-0"><dt className="text-[13px] text-muted-foreground">{t(`facts.${fact.id}`)}</dt><dd className="font-semibold leading-snug [overflow-wrap:anywhere]">{fact.value}</dd></div>
        </div>
      ))}
    </dl>
  )
}

interface LogRow { id: string; action: string; createdAt: string; actorName?: string | null; actorEmail?: string | null; newValue?: { reason?: unknown; status?: unknown } | null }
/** What the change log adds to what the invoice itself says; everything else in it would repeat the lines below. */
const LOGGED = new Set(["price_deviation"])

export function CardHistory({ invoice, reload }: { invoice: CardInvoice; reload: number }) {
  const { t, locale, money, day } = useInvoiceWords()
  const contract = useTranslations("contractDocuments")
  const why = useTranslations("invoiceWhatsapp")
  const [log, setLog] = useState<LogRow[]>([])
  useEffect(() => {
    let live = true
    fetch(`/api/v1/audit-log?entityType=invoice&entityId=${invoice.id}`).then((response) => (response.ok ? response.json() : null)).then((body) => { if (live) setLog((body?.data?.logs ?? []) as LogRow[]) }).catch(() => {})
    return () => { live = false }
  }, [invoice.id, reload])
  type Line = { id: string; at: string; icon: ReactNode; tone?: "good" | "warm" | "bad"; title: string; sub?: string | null; calendar?: boolean }
  const lines: Line[] = [{ id: "made", at: invoice.createdAt, icon: <FileText />, title: t("history.made") }]
  if (invoice.sentAt) lines.push({ id: "sent", at: invoice.sentAt, icon: <Send />, title: t("history.sent"), sub: invoice.recipientEmail })
  if (invoice.viewedAt) lines.push({ id: "opened", at: invoice.viewedAt, icon: <Eye />, title: t("history.opened") })
  for (const one of invoice.answers ?? []) {
    lines.push({
      id: one.id, at: one.at, icon: one.kind === "later" ? <CalendarDays /> : one.kind === "paid" ? <Check /> : <MessageCircle />, tone: "warm",
      title: t(one.kind === "paid" ? "history.saidPaid" : one.kind === "later" ? "history.saidLater" : "history.saidQuestion"),
      sub: [one.day ? t("history.dayIs", { day: day(one.day) }) : one.text, one.file].filter(Boolean).join(", "),
    })
    if (one.repliedAt) lines.push({ id: `${one.id}-reply`, at: one.repliedAt, icon: <Send />, title: t("history.replied"), sub: one.reply })
  }
  for (const payment of invoice.payments) lines.push({ id: payment.id, at: payment.paymentDate.slice(0, 10), calendar: true, icon: <Check />, tone: "good", title: t("history.paid", { sum: money(payment.amount, invoice.currency) }), sub: [t(`method.${payment.paymentMethod}`), payment.reference].filter(Boolean).join(", ") })
  const moment = (at: string) => formatDateTime(at, locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
  for (const reminder of invoice.reminders ?? []) {
    const failed = reminder.status === "failed"
    const own = reminder.channel === "whatsapp" && reminder.status !== "opened"
    lines.push({
      id: reminder.id, at: reminder.at, icon: failed ? <CircleAlert /> : <Bell />, tone: failed ? "bad" : "warm",
      title: t(failed ? "history.reminderFailed" : own ? "history.companyWhatsapp" : reminder.channel === "whatsapp" ? "history.reminderWhatsapp" : "history.reminder"),
      sub: [
        reminder.byItself ? t("history.byItself") : null, phoneText(reminder.recipient),
        own && !failed ? (reminder.readAt ? t("history.readAt", { at: moment(reminder.readAt) }) : reminder.status === "delivered" ? t("history.arrived") : null) : null,
        // Why it is a letter though the company writes in WhatsApp.
        reminder.why && reminder.channel === "email" && !failed ? why(`why.${reminder.why}`) : null,
      ].filter(Boolean).join(", "),
    })
    // One answer holds every reminder before it: it is one line all the same.
    if (reminder.repliedAt && !lines.some((line) => line.at === reminder.repliedAt)) lines.push({ id: `${reminder.id}-answer`, at: reminder.repliedAt, icon: <MessageCircle />, tone: "good", title: t("history.answered") })
  }
  for (const row of log) if (LOGGED.has(row.action)) lines.push({ id: row.id, at: row.createdAt, icon: <Clock />, title: contract("activityPriceDeviation"), sub: [row.actorName ?? row.actorEmail, typeof row.newValue?.reason === "string" ? row.newValue.reason : null].filter(Boolean).join(": ") })
  // A payment has a day, not a minute: on one day it stands after what was sent.
  lines.sort((a, b) => (a.at.slice(0, 10) === b.at.slice(0, 10) ? Number(!!b.calendar) - Number(!!a.calendar) || b.at.localeCompare(a.at) : b.at.localeCompare(a.at)))
  return (
    <CardWidget testId="card-history" icon="/icons/kabinet/clock.svg" title={t("history.title")}>
      <ul className="grid gap-1">
        {lines.map((line) => (
          <li key={line.id} className="grid grid-cols-[42px_minmax(0,1fr)] items-center gap-x-3.5 py-1.5 @[560px]:grid-cols-[42px_minmax(0,1fr)_auto]">
            <span aria-hidden className={cn("row-span-2 grid h-[42px] w-[42px] place-items-center rounded-full bg-muted text-muted-foreground @[560px]:row-span-1 [&_svg]:h-[19px] [&_svg]:w-[19px]", line.tone === "good" && "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300", line.tone === "warm" && "bg-orange-50 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300", line.tone === "bad" && "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300")}>{line.icon}</span>
            <div className="min-w-0"><b className="font-semibold">{line.title}</b>{line.sub && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{line.sub}</p>}</div>
            <time className="text-sm text-muted-foreground" dateTime={line.at}>{line.calendar ? day(line.at) : formatDateTime(line.at, locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", ...(new Date(line.at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })}</time>
          </li>
        ))}
      </ul>
    </CardWidget>
  )
}

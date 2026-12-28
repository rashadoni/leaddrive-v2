"use client"

/**
 * «Kimə xatırladaq?» in the dark band: the late invoices, how each reminder would go, one press for all of them, and then
 * how they arrive (docs/mockups/invoices, docs/mockups/whatsapp-reminders). Who already answered an earlier reminder is not
 * ticked by itself; who can be reached neither way is said, not skipped in silence.
 */
import { useEffect, useRef, useState } from "react"
import { Loader2, Mail, Send } from "lucide-react"
import { toast } from "sonner"
import { defaultCurrencyCode } from "@/lib/currency"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import type { LateRow, ReminderStatus, WhomToRemind } from "@/lib/invoices/whatsapp/bulk"
import { costWords } from "@/lib/invoices/whatsapp/price"
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"
import { Ticks } from "../whatsapp/phone"
import { askInvoices, LIGHT, QUIET, useInvoiceWords } from "./kit"

interface Sent { invoiceId: string; reminderId: string; way: "whatsapp" | "email" }
interface Outcome { sent: number; reminders: Sent[]; failed: { invoiceId: string }[] }
const URL = "/api/v1/invoices/remind"
/** Looked at this often and this many times: Meta says «read» only when it is read, which may be tomorrow. */
const LOOK_MS = 4_000
const LOOKS = 20

const reach = (row: LateRow) => row.way === "whatsapp" || !!row.customer.email

export function PickLate({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const words = useInvoiceWords()
  const { t, money, day, locale } = words
  const say = useTranslations("invoiceWhatsapp")
  const [whom, setWhom] = useState<WhomToRemind | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(0)
  const [sent, setSent] = useState<Sent[] | null>(null)
  const [statuses, setStatuses] = useState<Record<string, ReminderStatus>>({})
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    let live = true
    askInvoices<WhomToRemind>(URL).then(
      (answer) => { if (live) { setWhom(answer); setPicked(new Set(answer.rows.filter((row) => reach(row) && !row.answered && !row.putOff).map((row) => row.id))) } },
      (error) => { if (live) { toast.error(words.refusal(error)); close.current() } },
    )
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again only after a sending that stopped half-way
  }, [asked])

  const ids = (sent ?? []).filter((one) => one.way === "whatsapp").map((one) => one.reminderId).join(",")
  useEffect(() => {
    if (!ids) return
    let looks = 0
    const stop = startVisibleInterval(() => {
      looks += 1
      if (looks > LOOKS) return stop()
      askInvoices<{ statuses: ReminderStatus[] }>(`${URL}?ids=${ids}`).then((answer) => setStatuses(Object.fromEntries(answer.statuses.map((one) => [one.id, one]))), () => {})
    }, LOOK_MS)
    return stop
  }, [ids])

  const send = async () => {
    setBusy(true)
    try {
      // Ten a request: a hundred in one would outlive the time a page is waited for.
      const answer: Outcome = { sent: 0, reminders: [], failed: [] }
      const all = [...picked]
      for (let from = 0; from < all.length; from += 10) {
        const part = await askInvoices<Outcome>(URL, "POST", { invoiceIds: all.slice(from, from + 10) })
        answer.sent += part.sent
        answer.reminders.push(...(part.reminders ?? []))
        answer.failed.push(...part.failed)
      }
      if (answer.failed.length > 0) toast.warning(t("bulk.some", { sent: answer.sent, failed: answer.failed.length }))
      else toast.success(t("bulk.done", { count: answer.sent }))
      if (answer.reminders.some((one) => one.way === "whatsapp")) setSent(answer.reminders)
      else onDone()
    } catch (error) {
      toast.error(words.refusal(error))
      // Some may have gone before it stopped: the list is read again, and who was written to is not offered twice.
      setAsked((before) => before + 1)
    } finally {
      setBusy(false)
    }
  }

  if (sent && whom) return (
    <div className="grid content-start gap-3" data-testid="pick-sent">
      <p className="text-[#dcc9ba]"><b className="font-semibold text-[#fff8f2]">{t("bulk.way")}</b> {t("bulk.wayText")}</p>
      <ul className="grid gap-1" aria-live="polite">
        {sent.map((one) => {
          const row = whom.rows.find((late) => late.id === one.invoiceId)
          const now = statuses[one.reminderId]
          const letter = one.way === "email" || now?.channel === "email"
          const status = letter && now?.status !== "failed" ? "letter" : now?.status ?? "sent"
          return (
            <li key={one.reminderId} data-testid="sent-row" data-status={status} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl bg-white/[0.08] px-3.5 py-2.5">
              <b className="truncate text-[15px] font-semibold">{row?.customer.name ?? t("noCustomer")}</b>
              <span className={cn("row-span-2 inline-flex items-center gap-2 text-[14.5px] font-semibold text-[#ffe3cf]", status === "read" && "text-[#8fe2b5]")}>{letter ? <Mail className="h-4 w-4" aria-hidden /> : <Ticks two={status === "delivered" || status === "read"} />}{say(`status.${status}`)}</span>
              {row && <span className="text-[13.5px] text-[#dcc9ba] tabular-nums">{money(row.balance, row.currency)}</span>}
            </li>
          )
        })}
      </ul>
      <button type="button" className={cn(QUIET, "justify-self-start")} data-testid="pick-close" onClick={onDone}>{t("close")}</button>
    </div>
  )

  const chosen = whom?.rows.filter((row) => picked.has(row.id)) ?? []
  const messages = chosen.filter((row) => row.way === "whatsapp").length
  const how = (row: LateRow) => (row.answered ? t("bulk.answered") : row.putOff ? (row.putOff === "never" ? t("bulk.never") : t("bulk.later", { day: day(row.putOff) })) : row.way === "whatsapp" ? "WhatsApp" : !row.customer.email ? t("bulk.noEmail") : whom?.working ? `${t("bulk.letter")}${row.why ? `: ${say(`why.${row.why}`)}` : ""}` : row.customer.email)
  return (
    <div className="grid content-start gap-3" data-testid="pick-late">
      <p className="text-[#dcc9ba]"><b className="font-semibold text-[#fff8f2]">{t("bulk.who")}</b> {t(whom?.working ? "bulk.whatWhatsapp" : "bulk.what")}</p>
      {!whom ? <p className="flex items-center gap-2 py-6 text-[#dcc9ba]"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />{t("loading")}</p> : (
        <ul className="grid gap-1">
          {whom.rows.map((row) => (
            <li key={row.id}>
              <label className={cn("grid cursor-pointer grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-xl bg-white/[0.08] px-3 py-2.5 hover:bg-white/15", !reach(row) && "cursor-default opacity-70")}>
                <input type="checkbox" className="h-5 w-5 accent-[#c8450c]" data-testid="pick-one" data-way={row.way} disabled={!reach(row)} checked={picked.has(row.id)} onChange={() => setPicked((before) => { const next = new Set(before); if (!next.delete(row.id)) next.add(row.id); return next })} />
                <b className="truncate text-[15px] font-semibold">{row.customer.name ?? t("noCustomer")}</b>
                <span className="whitespace-nowrap font-semibold tabular-nums">{money(row.balance, row.currency)}</span>
                <span className="col-[2/-1] flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13.5px] text-[#dcc9ba]">
                  <span className="shrink-0">{t("state.late", { days: row.late ?? 0 })},</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {!row.answered && !row.putOff && row.way === "whatsapp" && <img src="/icons/documents/whatsapp.svg" alt="" className="h-[18px] w-[18px]" />}
                  <span className="min-w-0 [overflow-wrap:anywhere]">{how(row)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={LIGHT} data-testid="pick-go" disabled={busy || picked.size === 0} onClick={() => void send()}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{t("bulk.go")}<span className="border-l border-current pl-3 text-sm">{picked.size}</span></button>
        <button type="button" className={QUIET} onClick={onClose}>{t("close")}</button>
      </div>
      {whom?.working && <p className="text-sm text-[#dcc9ba]" data-testid="pick-cost">{chosen.length === 0 ? t("bulk.nobody") : [messages > 0 && t("bulk.whatsapp", { count: messages, sum: costWords(messages * whom.priceUsd, defaultCurrencyCode(), locale) }), chosen.length > messages && t("bulk.letters", { count: chosen.length - messages })].filter(Boolean).join(", ")}</p>}
    </div>
  )
}

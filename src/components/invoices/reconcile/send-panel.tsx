"use client"

/** «Akt kimə getsin?»: everybody who has not got the act yet, ticked; a customer without an e-mail gets the link by hand. */
import { useMemo, useState } from "react"
import { Link2, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import type { SendOutcome } from "@/lib/invoices/reconcile/acts"
import type { ReconcileRow } from "@/lib/invoices/reconcile/store"
import { cn } from "@/lib/utils"
import { askInvoices, InvoiceRefused, LIGHT, QUIET } from "../board/kit"
import { copyLink, inParts, type ReconcileWords } from "./words"

const SHOWN = 12
const TEXT_BUTTON = "min-h-10 rounded font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"
const idOf = (row: Pick<ReconcileRow, "key" | "currency">) => `${row.key}|${row.currency}`

export function SendPanel({ rows, period, words, onClose, onDone }: { rows: ReconcileRow[]; period: string; words: ReconcileWords; onClose: () => void; /** `left` — somebody did not get it: the panel stays. */ onDone: (left: boolean) => void }) {
  const { t, round, refusal } = words
  const writable = useMemo(() => rows.filter((row) => row.email), [rows])
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  const [gone, setGone] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const chosen = writable.filter((row) => !off.has(idOf(row)))
  const shown = all ? rows : rows.slice(0, SHOWN)

  const go = async () => {
    setGone(0)
    setProblem(null)
    const failed: { key: string; currency: string; code: string }[] = []
    let sent = 0
    try {
      await inParts(chosen, async (part) => {
        const outcome = await askInvoices<SendOutcome>("/api/v1/invoices/reconcile/send", "POST", { period, targets: part.map(({ key, currency }) => ({ key, currency })) }).catch((error: unknown) => {
          // One customer alone is refused with the reason itself.
          if (error instanceof InvoiceRefused && error.code && part.length === 1) return { sent: 0, failed: [{ key: part[0].key, currency: part[0].currency, code: error.code }] } as SendOutcome
          throw error
        })
        sent += outcome.sent
        failed.push(...outcome.failed.filter((one) => one.code !== "SENT_ALREADY"))
        return !outcome.failed.some((one) => one.code === "MAIL_NOT_CONNECTED")
      }, setGone)
      if (sent > 0) toast.success(t("done.sent", { count: sent }))
      if (failed.length > 0) {
        const names = failed.slice(0, 5).map((one) => rows.find((row) => row.key === one.key)?.customer ?? "").filter(Boolean).join(", ")
        setProblem(`${refusal(new InvoiceRefused(422, failed[0].code, null))} ${t("send.failed", { names })}${failed.length > 5 ? "…" : ""}`)
      }
    } catch (error) {
      setProblem(refusal(error))
    }
    setGone(null)
    onDone(failed.length > 0 || sent === 0)
  }
  return (
    <div className="grid gap-4 border-t border-white/15 p-4 @[760px]:p-6 @[1010px]:px-7" data-testid="send-panel">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <h3 className="mr-auto text-[22px] font-bold leading-tight tracking-tight">{t("send.title")}</h3>
        {writable.length > 3 && <button type="button" className={TEXT_BUTTON} onClick={() => setOff(off.size > 0 ? new Set() : new Set(writable.map(idOf)))}>{t(off.size > 0 ? "send.allOn" : "send.allOff")}</button>}
      </div>
      <ul className="grid gap-x-8 @[860px]:grid-cols-2">
        {shown.map((row) => {
          const id = idOf(row)
          const name = <span className="min-w-0 flex-1"><span className="block [overflow-wrap:anywhere]">{row.customer}</span><span className="block text-[13.5px] leading-snug text-[#dcc9ba] [overflow-wrap:anywhere]">{row.email ?? t("send.noEmail")}</span></span>
          return (
            <li key={id} className="border-b border-white/15">
              {row.email
                ? <label className="flex min-h-[54px] cursor-pointer items-center gap-3 py-1.5"><input type="checkbox" className="h-[22px] w-[22px] shrink-0 accent-[#ff9a4a]" checked={!off.has(id)} disabled={gone !== null} data-testid={`send-${row.key}`} onChange={() => setOff((before) => { const next = new Set(before); if (!next.delete(id)) next.add(id); return next })} />{name}<b className="whitespace-nowrap font-bold tabular-nums">{round(Math.abs(row.closing), row.currency)}</b></label>
                : <div className="flex min-h-[54px] items-center gap-3 py-1.5 pl-[34px]">{name}<button type="button" className={cn(QUIET, "!min-h-10 !rounded-xl !px-3 !text-sm")} data-testid={`send-link-${row.key}`} onClick={() => void copyLink(words, period, row).then(() => onDone(true), (error: unknown) => { toast.error(refusal(error)) })}><Link2 aria-hidden />{t("row.link")}</button></div>}
            </li>
          )
        })}
      </ul>
      {!all && rows.length > SHOWN && <button type="button" className={cn(TEXT_BUTTON, "justify-self-start")} onClick={() => setAll(true)}>{t("more", { count: rows.length - SHOWN })}</button>}
      {problem && <p role="alert" className="font-medium text-[#ffb3a8]" data-testid="send-problem">{problem}</p>}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" disabled={gone !== null || chosen.length === 0} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="send-go" onClick={() => void go()}>{gone === null ? <Send aria-hidden /> : <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{gone === null ? t("send.go", { count: chosen.length }) : t("send.going", { done: gone, count: chosen.length })}</button>
        <button type="button" className={cn(QUIET, "max-[480px]:w-full")} onClick={onClose}>{t("close")}</button>
      </div>
    </div>
  )
}

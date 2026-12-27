"use client"

/**
 * The dark band over the list: what the customers owe, how much of it is late and for how long, and one press that writes
 * to everybody late (docs/mockups/invoices). Each currency is its own figure: they are never added.
 */
import { useState } from "react"
import { Bell, Check, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import type { AgeBucket, BoardRow } from "@/lib/invoices/board"
import type { BoardAnswer } from "@/lib/invoices/board-store"
import { cn } from "@/lib/utils"
import { askInvoices, HERO, LIGHT, QUIET, useInvoiceWords } from "./kit"

const COLUMN = ["#ffe3cf", "#ffc05c", "#f58a3c", "#e8503c"]

export function BoardHero({ board, age, canWrite, onAge, onDone }: { board: BoardAnswer; age: AgeBucket | null; canWrite: boolean; onAge: (age: AgeBucket | null, currency: string) => void; onDone: () => void }) {
  const { t, money } = useInvoiceWords()
  const [picking, setPicking] = useState(false)
  const [main, ...others] = board.debts
  if (!main) {
    return (
      <section className={HERO} data-testid="board-hero">
        <div className="flex flex-col gap-1.5 p-5 @[760px]:p-7">
          <h2 className="text-[26px] font-bold leading-tight tracking-tight">{t("hero.nothing")}</h2>
          <p className="text-[#dcc9ba]">{t("hero.nothingWhy")}</p>
        </div>
      </section>
    )
  }
  const highest = Math.max(...main.ages, 0.01)
  return (
    <section className={HERO} data-testid="board-hero" data-tour-id="invoices-stats">
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,350px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,430px)] @[1010px]:p-7">
        {picking ? <PickLate onClose={() => setPicking(false)} onDone={() => { setPicking(false); onDone() }} /> : (
          <div className="flex flex-col items-start justify-center gap-2">
            <p className="text-[#dcc9ba]">{t("hero.owe")}</p>
            <strong className="whitespace-nowrap text-[38px] font-bold leading-none tracking-[-0.035em] tabular-nums @[760px]:text-[46px]" data-testid="hero-total">{money(main.total, main.currency)}</strong>
            <p className="max-w-[56ch] text-[#dcc9ba]">
              {main.lateCount > 0 ? t.rich("hero.late", { sum: money(main.late, main.currency), count: main.lateCount, b: (text) => <b className="whitespace-nowrap font-semibold text-[#fff8f2]">{text}</b> }) : t("hero.noLate")}
              {others.map((debt) => <span key={debt.currency} data-testid="hero-other"> {t("hero.other", { sum: money(debt.total, debt.currency), currency: debt.currency })}</span>)}
            </p>
            {canWrite && board.counts.late > 0 && (
              <div className="mt-2 flex w-full flex-wrap gap-2.5">
                {board.toRemind > 0
                  ? <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="remind-late" onClick={() => setPicking(true)}><Bell aria-hidden />{t("hero.remind")}<span className="border-l border-current pl-3 text-sm">{board.toRemind}</span></button>
                  : <p className={cn(QUIET, "cursor-default hover:border-white/25 hover:bg-white/[0.08]")}><Check aria-hidden />{t("hero.allReminded")}</p>}
              </div>
            )}
          </div>
        )}
        <div role="group" aria-label={t("hero.ages")} className="grid grid-cols-4 items-end gap-1 border-t border-white/15 pt-4 @[760px]:content-center @[760px]:gap-2 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-6 @[760px]:pt-0">
          {main.ages.map((sum, index) => (
            <button
              key={index} type="button" data-testid={`age-${index}`} aria-pressed={age === index} onClick={() => onAge(age === index ? null : (index as AgeBucket), main.currency)}
              className="grid justify-items-center gap-1.5 rounded-xl px-1 pb-2 pt-1.5 text-center transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:bg-white/15"
            >
              <b className="whitespace-nowrap text-[13.5px] font-semibold tracking-tight tabular-nums @[1010px]:text-[15.5px]">{money(sum, main.currency).replace(/[.,]00(?=\u00a0)/, "").replace(/\u00a0[^\u00a0]*$/, "")}</b>
              <i aria-hidden className="w-full max-w-[66px] rounded-t-[10px] rounded-b transition-[height] duration-500 motion-reduce:transition-none" style={{ background: COLUMN[index], height: `calc(8px + ${sum / highest} * var(--bar, 78px))` }} />
              <span className="min-h-[2.5em] text-[13px] leading-tight text-[#dcc9ba]">{t(`age.${index}`)}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

/** «Kimə xatırladaq?»: by letter, one an invoice; who has no address is said, not skipped in silence. */
function PickLate({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const words = useInvoiceWords()
  const { t, money } = words
  const [rows, setRows] = useState<BoardRow[] | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)
  if (!asked) {
    setAsked(true)
    askInvoices<{ rows: BoardRow[] }>("/api/v1/invoices/remind").then(
      (answer) => { setRows(answer.rows); setPicked(new Set(answer.rows.filter((row) => row.customer.email).map((row) => row.id))) },
      (error) => { toast.error(words.refusal(error)); onClose() },
    )
  }
  const send = async () => {
    setBusy(true)
    try {
      // Ten letters a request: a hundred in one would outlive the time a page is waited for.
      const answer = { sent: 0, failed: [] as { invoiceId: string }[] }
      const ids = [...picked]
      for (let from = 0; from < ids.length; from += 10) {
        const part = await askInvoices<typeof answer>("/api/v1/invoices/remind", "POST", { invoiceIds: ids.slice(from, from + 10) })
        answer.sent += part.sent
        answer.failed.push(...part.failed)
      }
      if (answer.failed.length > 0) toast.warning(t("bulk.some", { sent: answer.sent, failed: answer.failed.length }))
      else toast.success(t("bulk.done", { count: answer.sent }))
      onDone()
    } catch (error) {
      toast.error(words.refusal(error))
      // Some may have gone before it stopped: the list is read again, and who was written to is not offered twice.
      setAsked(false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid content-start gap-3" data-testid="pick-late">
      <p className="text-[#dcc9ba]"><b className="font-semibold text-[#fff8f2]">{t("bulk.who")}</b> {t("bulk.what")}</p>
      {!rows ? <p className="flex items-center gap-2 py-6 text-[#dcc9ba]"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />{t("loading")}</p> : (
        <ul className="grid gap-1">
          {rows.map((row) => (
            <li key={row.id}>
              <label className={cn("grid cursor-pointer grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-xl bg-white/[0.08] px-3 py-2.5 hover:bg-white/15", !row.customer.email && "cursor-default opacity-70")}>
                <input type="checkbox" className="h-5 w-5 accent-[#c8450c]" data-testid="pick-one" disabled={!row.customer.email} checked={picked.has(row.id)} onChange={() => setPicked((before) => { const next = new Set(before); if (!next.delete(row.id)) next.add(row.id); return next })} />
                <b className="truncate text-[15px] font-semibold">{row.customer.name ?? t("noCustomer")}</b>
                <span className="whitespace-nowrap font-semibold tabular-nums">{money(row.balance, row.currency)}</span>
                <span className="col-[2/-1] truncate text-[13.5px] text-[#dcc9ba]">{t("state.late", { days: row.late ?? 0 })} · {row.customer.email ?? t("bulk.noEmail")}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={LIGHT} data-testid="pick-go" disabled={busy || picked.size === 0} onClick={() => void send()}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{t("bulk.go")}<span className="border-l border-current pl-3 text-sm">{picked.size}</span></button>
        <button type="button" className={QUIET} onClick={onClose}>{t("close")}</button>
      </div>
    </div>
  )
}

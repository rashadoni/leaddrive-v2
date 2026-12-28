"use client"

/**
 * «Qiymətləri qaldır»: by how much, from which month and for whom — with the sum each customer will have before anything is
 * pressed. A contract's price is not here: it is changed by an amendment both sides sign.
 */
import { useMemo, useState } from "react"
import { Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { typedNumber } from "@/lib/clm/contract-documents"
import type { MonthlyAnswer } from "@/lib/invoices/monthly"
import type { RaiseOutcome } from "@/lib/invoices/monthly-change"
import { priceLetter } from "@/lib/invoices/price-letter"
import { raisedTotal } from "@/lib/invoices/schedule"
import { cn } from "@/lib/utils"
import { askInvoices, Choice, fieldClass, Labelled, LIGHT, QUIET } from "../board/kit"
import type { MonthlyWords } from "./words"

const PERCENTS = ["5", "10", "15"] as const
/** A long list is opened whole by a press: it does not push the button off the page. */
const SHOWN = 12
const BOX = "h-6 w-6 shrink-0 cursor-pointer appearance-none rounded-lg border-2 border-white/45 bg-[length:14px] bg-center bg-no-repeat checked:border-[#c8450c] checked:bg-[#c8450c] checked:bg-[url(\"data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2024%2024'%20fill='none'%20stroke='%23fff'%20stroke-width='4'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='M5%2012.5l4.5%204.5L19%207.500'/%3E%3C/svg%3E\")] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"

export function RaisePrices({ answer, words, onClose, onDone }: { answer: MonthlyAnswer; words: MonthlyWords; onClose: () => void; onDone: () => void }) {
  const { t, round, money, monthName, from, up, refusal } = words
  const rows = useMemo(() => answer.rows.filter((row) => row.state === "runs" && row.amount > 0), [answer])
  const own = useMemo(() => rows.filter((row) => row.kind === "schedule"), [rows])
  const [percent, setPercent] = useState<string>("10")
  const [typed, setTyped] = useState("")
  const [month, setMonth] = useState(answer.priceMonths[1] ?? answer.priceMonths[0])
  // Who has a new price written down already is not raised a second time unless somebody asks for it.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(own.filter((row) => !row.change).map((row) => row.id)))
  const [tell, setTell] = useState(true)
  const [all, setAll] = useState(false)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)

  const rate = percent === "own" ? typedNumber(typed) : Number(percent)
  const right = rate !== null && Number.isFinite(rate) && rate >= 0.1 && rate <= 100
  const chosen = own.filter((row) => picked.has(row.id))
  const plus = new Map<string, number>()
  if (right) for (const row of chosen) plus.set(row.currency, Math.round(((plus.get(row.currency) ?? 0) + raisedTotal(row.amount, rate) - row.amount) * 100) / 100)
  const shown = all ? rows : rows.slice(0, SHOWN)

  const go = async () => {
    setAsked(true)
    if (!right || chosen.length === 0) return
    setBusy(true)
    try {
      const done = await askInvoices<RaiseOutcome>("/api/v1/recurring-invoices/prices", "POST", { ids: chosen.map((row) => row.id), percent: rate, from: month, tell })
      const letters = !tell ? [] : done.nowhere ? [t("raise.nowhere")] : [done.told > 0 && t("raise.told", { count: done.told }), done.noEmail > 0 && t("raise.noEmailDone", { count: done.noEmail }), done.failed > 0 && t("raise.failedDone", { count: done.failed })].filter(Boolean)
      const say = tell && (done.nowhere || done.failed > 0) ? toast.warning : toast.success
      say(t("raise.done", { month: from(month), bills: t("bills", { count: done.changed }) }), { description: letters.join(" ") || undefined, duration: 9000 })
      onDone()
    } catch (error) { toast.error(refusal(error)); setBusy(false) }
  }

  return (
    <div className="grid gap-5 border-t border-white/15 p-4 @[760px]:p-6 @[1010px]:px-7" data-testid="raise">
      <h3 className="text-[22px] font-bold leading-tight tracking-tight">{t("raise.title")}</h3>
      <div className="flex flex-wrap gap-x-9 gap-y-4">
        <Labelled dark label={t("raise.howMuch")} problem={asked && !right ? t("raise.percent") : null}>
          <span className="flex flex-wrap items-center gap-2">
            <Choice dark label={t("raise.howMuch")} value={percent} onChange={setPercent} options={[...PERCENTS.map((one) => ({ id: one as string, label: `${one}%` })), { id: "own", label: t("raise.own") }]} />
            {percent === "own" && <input autoFocus value={typed} inputMode="decimal" autoComplete="off" aria-label={t("raise.ownPercent")} data-testid="raise-own" onChange={(event) => setTyped(event.target.value)} placeholder="%" className={cn(fieldClass(true, asked && !right), "!w-[92px]")} />}
          </span>
        </Labelled>
        <Labelled dark label={t("raise.from")}><Choice dark label={t("raise.from")} value={month} onChange={setMonth} options={answer.priceMonths.map((one) => ({ id: one, label: from(one) }))} /></Labelled>
      </div>
      <ul className="grid gap-x-8 @[860px]:grid-cols-2">
        {shown.map((row) => {
          const contract = row.kind === "contract"
          const on = !contract && picked.has(row.id)
          const note = contract ? t("raise.contract") : row.change ? up(t("raise.pending", { month: from(row.change.from), sum: round(row.change.amount, row.currency) })) : tell && on && !row.email ? t("raise.noEmail") : null
          const line = <>
            <span className="min-w-0 flex-1"><span className={cn("block [overflow-wrap:anywhere]", contract && "text-[#dcc9ba]")}>{row.customer ?? row.what}</span>{(note || row.customer) && <span className="block text-[13.5px] leading-snug text-[#dcc9ba]">{note ?? row.what}</span>}</span>
            <span className="whitespace-nowrap text-right tabular-nums">{on && right ? <><s className="mr-2 text-[#dcc9ba]"><span className="sr-only">{monthName(answer.today)} </span>{round(row.amount, row.currency)}</s><b className="font-bold">{round(raisedTotal(row.amount, rate), row.currency)}</b></> : <span className="text-[#dcc9ba]">{round(row.amount, row.currency)}</span>}</span>
          </>
          return <li key={`${row.kind}-${row.id}`} className="border-b border-white/15">{contract
            ? <div className="flex min-h-[52px] items-center gap-3 py-1.5 pl-9">{line}</div>
            : <label className="flex min-h-[52px] cursor-pointer items-center gap-3 py-1.5"><input type="checkbox" className={BOX} checked={on} data-testid={`raise-${row.id}`} onChange={() => setPicked((before) => { const next = new Set(before); if (!next.delete(row.id)) next.add(row.id); return next })} />{line}</label>}</li>
        })}
      </ul>
      {!all && rows.length > SHOWN && <button type="button" onClick={() => setAll(true)} className="justify-self-start rounded font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">{t("raise.all", { count: rows.length })}</button>}
      <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" className={BOX} checked={tell} data-testid="raise-tell" onChange={() => setTell(!tell)} /><span>{t("raise.tell")}</span></label>
      {tell && right && chosen[0] && (
        <div className="grid justify-items-start gap-2.5">
          <button type="button" aria-expanded={reading} data-testid="raise-letter" onClick={() => setReading(!reading)} className="rounded text-[15px] font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">{t(reading ? "raise.hide" : "raise.see")}</button>
          {reading && <div className="max-w-[620px] rounded-2xl bg-white p-5 text-[15px] leading-relaxed text-[#1f1a16]" data-testid="raise-letter-text"><p className="whitespace-pre-line">{priceLetter({ company: answer.letter.company, what: chosen[0].what, from: month, before: chosen[0].amount, after: raisedTotal(chosen[0].amount, rate), currency: chosen[0].currency }, answer.letter.language, { color: null }).text}</p>{chosen.length > 1 && <p className="mt-3 border-t border-[#e7e2dd] pt-3 text-[13.5px] text-[#6b625b]">{t("raise.example")}</p>}</div>}
        </div>
      )}
      {asked && right && chosen.length === 0 && <p role="alert" className="text-sm font-medium text-[#ffb3a8]">{t("raise.nobody")}</p>}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" disabled={busy} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="raise-go" onClick={() => void go()}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("raise.go", { count: chosen.length })}{plus.size > 0 && <span className="whitespace-nowrap border-l border-current pl-3 text-sm">+{[...plus].map(([currency, sum]) => money(sum, currency).replace(/[.,]00(?=\u00a0)/, "")).join(" +")}</span>}</button>
        <button type="button" className={cn(QUIET, "max-[480px]:w-full")} onClick={onClose}>{t("close")}</button>
      </div>
    </div>
  )
}

"use client"

/**
 * The dark band over the list: what is to be paid — for an administrator, what waits for their consent — with one press
 * that does it for several at once, and beside it whether the money is enough (docs/mockups/we-pay).
 */
import { useState } from "react"
import { Check, Download, Landmark, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { HERO, LIGHT, localDay, QUIET } from "@/components/invoices/board/kit"
import { cents } from "@/lib/finance/open-items"
import type { PayBucket, PayRow } from "@/lib/finance/pay/board"
import type { PayBoardAnswer } from "@/lib/finance/pay/store"
import { cn } from "@/lib/utils"
import { askPay, PAY_API, payState, usePayWords } from "./kit"
import { MoneyAheadChart } from "./money-ahead"
import { firstPlace, PlaceChoice, Shortage } from "./pay-now"

type Pick = "agree" | "pay"
/** Ten a request: each is written on its own, and a hundred in one would outlive the time a page is waited for. */
const AT_ONCE = 10

export function PayHero({ board, canWrite, bucket, onBucket, onDone }: { board: PayBoardAnswer; canWrite: boolean; bucket: PayBucket | null; onBucket: (bucket: PayBucket | null, currency: string) => void; onDone: () => void }) {
  const { t, money } = usePayWords()
  const [picking, setPicking] = useState<Pick | null>(null)
  const [main, ...others] = board.dues
  const asks = canWrite ? board.rows.filter((row) => row.group === "ask" && !row.own) : []
  const waiting = board.rows.filter((row) => row.group === "ask")
  const ready = main ? board.rows.filter((row) => (row.group === "late" || row.group === "week") && !row.books && row.currency === main.currency) : []
  const director = board.mayRule && asks.length > 0
  if (!main) {
    return (
      <section className={HERO} data-testid="pay-hero"><div className="grid gap-1.5 p-5 @[760px]:p-7"><h2 className="text-[26px] font-bold leading-tight tracking-tight">{t("hero.nothing")}</h2><p className="text-[#dcc9ba]">{t("hero.nothingWhy")}</p></div></section>
    )
  }
  const strong = (text: React.ReactNode) => <b className="whitespace-nowrap font-semibold text-[#fff8f2]">{text}</b>
  const asked = cents(asks.filter((row) => row.currency === main.currency).reduce((sum, row) => sum + row.balance, 0))
  const press = (id: Pick, count: number) => <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid={`hero-${id}`} onClick={() => setPicking(id)}>{id === "agree" ? <Check aria-hidden /> : <Landmark aria-hidden />}{t(`hero.${id}`)}<span className="border-l border-current pl-3 text-sm">{count}</span></button>
  return (
    <section className={HERO} data-testid="pay-hero">
      <div className="grid gap-5 p-4 @[760px]:p-6 @[860px]:grid-cols-[minmax(0,1fr)_minmax(0,430px)] @[860px]:gap-7 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,500px)] @[1010px]:p-7">
        {picking ? <PickSeveral what={picking} rows={picking === "agree" ? asks : ready} board={board} onClose={() => setPicking(null)} onDone={() => { setPicking(null); onDone() }} /> : (
          <div className="flex flex-col items-start justify-center gap-2">
            <p className="text-[#dcc9ba]">{t(director ? "hero.waitsForYou" : "hero.toPay")}</p>
            <strong className="whitespace-nowrap text-[38px] font-bold leading-none tracking-[-0.035em] tabular-nums @[760px]:text-[46px]" data-testid="hero-total">{money(director ? asked : main.total, main.currency)}</strong>
            <p className="max-w-[56ch] text-[#dcc9ba]">
              {director
                ? t.rich("hero.askedOf", { count: asks.length, sum: money(main.total, main.currency), b: strong })
                : main.lateCount > 0 ? t.rich("hero.late", { count: main.lateCount, sum: money(main.late, main.currency), b: strong }) : t("hero.noLate")}
              {!director && waiting.length > 0 && <> {t("hero.waiting", { count: waiting.length })}</>}
              {others.map((due) => <span key={due.currency} data-testid="hero-other"> {t("hero.other", { sum: money(due.total, due.currency), currency: due.currency })}</span>)}
            </p>
            {canWrite && (
              <div className="mt-2 flex w-full flex-wrap gap-2.5">
                {director ? press("agree", asks.length) : ready.length > 0 ? press("pay", ready.length) : <p className={cn(QUIET, "cursor-default hover:border-white/25 hover:bg-white/[0.08]")}><Check aria-hidden />{t("hero.calm")}</p>}
              </div>
            )}
          </div>
        )}
        <MoneyAheadChart due={main} money={board.money} bucket={bucket} onBucket={(next) => onBucket(next, main.currency)} />
      </div>
    </section>
  )
}

/** «Hansıları ödədiniz?» and «Nəyə razısınız?»: ticked by name; one that is refused is said and does not hold the rest. */
function PickSeveral({ what, rows, board, onClose, onDone }: { what: Pick; rows: PayRow[]; board: PayBoardAnswer; onClose: () => void; onDone: () => void }) {
  const words = usePayWords()
  const { t, money, locale } = words
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(rows.map((row) => row.key)))
  const [place, setPlace] = useState<string | null>(() => firstPlace(board.accounts, board.currency))
  const [busy, setBusy] = useState(false)
  const chosen = rows.filter((row) => picked.has(row.key))
  const sums = new Map<string, number>()
  for (const row of chosen) sums.set(row.currency, cents((sums.get(row.currency) ?? 0) + row.balance))
  const total = [...sums].map(([currency, sum]) => money(sum, currency)).join(" + ")
  const go = async () => {
    setBusy(true)
    const failed: { key: string; code: string }[] = []
    let done = 0
    try {
      const keys = chosen.map((row) => row.key)
      for (let from = 0; from < keys.length; from += AT_ONCE) {
        const part = keys.slice(from, from + AT_ONCE)
        const answer = await askPay<{ done: unknown[]; failed: typeof failed }>(`${PAY_API}/${what === "agree" ? "consent" : "payments"}`, "POST", what === "agree" ? { keys: part } : { keys: part, place, date: localDay() })
        done += answer.done.length
        failed.push(...answer.failed)
      }
      if (failed.length > 0) toast.warning(t("several.some", { done, failed: failed.map((one) => rows.find((row) => row.key === one.key)?.party.name ?? "").join(", ") }), { duration: 9000 })
      else toast.success(t(`several.${what}Done`, { count: done }))
      onDone()
    } catch (error) {
      toast.error(words.refusal(error))
      // Some may be written already: the list is read again and they are not offered twice.
      onDone()
    } finally { setBusy(false) }
  }
  return (
    <div className="grid content-start gap-3" data-testid="pick-several">
      <p className="text-[#dcc9ba]"><b className="font-semibold text-[#fff8f2]">{t(`several.${what}`)}</b> {t(`several.${what}Text`)}</p>
      <ul className="grid gap-1">
        {rows.map((row) => (
          <li key={row.key}>
            <label className="grid cursor-pointer grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-xl bg-white/[0.08] px-3 py-2.5 hover:bg-white/15">
              <input type="checkbox" className="h-5 w-5 accent-[#c8450c]" data-testid="pick-one" checked={picked.has(row.key)} onChange={() => setPicked((before) => { const next = new Set(before); if (!next.delete(row.key)) next.add(row.key); return next })} />
              <b className="truncate text-[15px] font-semibold">{row.party.name}</b>
              <span className="whitespace-nowrap font-semibold tabular-nums">{money(row.balance, row.currency)}</span>
              <span className="col-[2/-1] truncate text-[13.5px] text-[#dcc9ba]">{row.title}, {payState(row, words)[what === "pay" ? "title" : "sub"]}</span>
            </label>
          </li>
        ))}
      </ul>
      {what === "pay" && <><PlaceChoice dark accounts={board.accounts} currency={board.currency} value={place} onChange={setPlace} /><Shortage dark accounts={board.accounts} place={place} sum={sums.get(board.currency) ?? 0} /></>}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="pick-go" disabled={busy || chosen.length === 0} onClick={() => void go()}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t(what === "agree" ? "act.agree" : "pay.go")}{total && <span className="whitespace-nowrap border-l border-current pl-3 text-sm">{total}</span>}</button>
        {what === "pay" && chosen.length > 0 && <a className={QUIET} data-testid="pick-file" href={`${PAY_API}/export?for=bank&lang=${locale}&keys=${chosen.map((row) => row.key).join(",")}`}><Download aria-hidden />{t("several.file")}</a>}
        <button type="button" className={QUIET} onClick={onClose}>{t("close")}</button>
      </div>
    </div>
  )
}

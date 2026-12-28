"use client"

/**
 * The dark band of «Bank»: what the last statement brought and the one thing to do with it, beside the accounts and what is
 * on them. Confirming what the CRM found and uploading a statement happen in the band itself, without a window.
 */
import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowUpRight, Check, CircleHelp, Loader2, Plus, Upload } from "lucide-react"
import { toast } from "sonner"
import { HERO, LIGHT, QUIET } from "@/components/invoices/board/kit"
import { BOOKS_PLACES } from "@/lib/finance/books-places"
import { cents } from "@/lib/finance/open-items"
import { useConfirmSureLines, useTakeBackAnswers } from "@/lib/finance/hooks"
import type { BankData, BankLine } from "@/lib/finance/types"
import { cn } from "@/lib/utils"
import { BankAccountDialog } from "./account-dialog"
import { isOld, useBankWords } from "./kit"
import { StatementUpload } from "./statement-upload"

export type HeroMode = null | { kind: "pick" } | { kind: "upload"; account: string | null }

const BIG = "text-balance text-[34px] font-bold leading-[1.06] tracking-[-0.03em] @[760px]:text-[44px]"
const COUNT = "border-l border-current pl-3 text-sm"

export function BankHero({ data, sure, asks, mode, canWrite, there, booksOpen, onMode, onAnswer, onDoubt, onAccount }: {
  data: BankData
  /** What the CRM found and nobody doubts. */
  sure: readonly BankLine[]
  asks: number
  mode: HeroMode
  canWrite: boolean
  /** Nothing is asked here because the accounting asks it: of every account, or of all that wait. `booksOpen` — this person goes there. */
  there: boolean
  booksOpen: boolean
  onMode: (mode: HeroMode) => void
  onAnswer: () => void
  onDoubt: (ids: string[]) => void
  onAccount: (id: string) => void
}) {
  const { t } = useBankWords()
  const books = useTranslations("financeBooks")
  const [adding, setAdding] = useState(false)
  const fresh = sure.length + asks
  const noStatement = data.statements.length === 0

  if (data.accounts.length === 0) {
    return (
      <section className={HERO} data-testid="bank-hero">
        <div className="grid justify-items-start gap-2.5 p-5 @[760px]:p-8">
          <h2 className={BIG}>{t("hero.noAccount")}</h2>
          <p className="max-w-[56ch] text-[#dcc9ba]">{t(canWrite ? "hero.noAccountText" : "hero.readOnly")}</p>
          {canWrite && <button type="button" className={cn(LIGHT, "mt-2 max-[480px]:w-full")} data-testid="hero-add-account" onClick={() => setAdding(true)}><Plus aria-hidden />{t("hero.addAccount")}</button>}
        </div>
        {adding && <BankAccountDialog onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); onMode({ kind: "upload", account: id }) }} />}
      </section>
    )
  }

  const upload = <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="hero-upload" onClick={() => onMode({ kind: "upload", account: null })}><Upload aria-hidden />{t("upload")}</button>
  const wide = mode !== null
  return (
    <section className={HERO} data-testid="bank-hero">
      <div className={cn("grid gap-5 p-4 @[760px]:gap-7 @[760px]:p-7", !wide && "@[860px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
        {mode?.kind === "pick" ? <Pick lines={sure} onDoubt={onDoubt} onClose={() => onMode(null)} />
          : mode?.kind === "upload" ? <StatementUpload key={mode.account ?? ""} accounts={data.accounts} account={mode.account} onClose={() => onMode(null)} />
          : (
            <div className="flex flex-col items-start justify-center gap-2">
              {there ? <>
                <p className="text-[#dcc9ba]">{books("bank.title")}</p>
                <h2 className={BIG} data-testid="hero-there">{data.books!.waiting > 0 ? books("bank.fresh", { count: data.books!.waiting }) : t("hero.done")}</h2>
                <p className="max-w-[52ch] text-[#dcc9ba]">{books(booksOpen ? "bank.thereText" : "bank.thereClosed")}</p>
                {booksOpen && <div className="mt-2 flex w-full flex-wrap gap-2.5"><Link href={BOOKS_PLACES.statement} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="hero-there-go">{books("bank.act")}<ArrowUpRight aria-hidden /></Link></div>}
              </> : fresh > 0 ? <>
                <p className="text-[#dcc9ba]">{t("hero.inStatement")}</p>
                <h2 className={BIG} data-testid="hero-fresh">{t("hero.fresh", { count: fresh })}</h2>
                <p className="max-w-[52ch] text-[#dcc9ba]">{sure.length > 0 && t("hero.found", { count: sure.length })} {asks > 0 && t("hero.asks", { count: asks })}</p>
                {canWrite && (
                  <div className="mt-2 flex w-full flex-wrap gap-2.5">
                    {sure.length > 0 && <button type="button" className={cn(LIGHT, "max-[480px]:w-full max-[480px]:px-3 max-[480px]:text-[15px]")} data-testid="hero-check" onClick={() => onMode({ kind: "pick" })}><Check aria-hidden />{t("hero.check")}<span className={COUNT}>{sure.length}</span></button>}
                    {asks > 0 && <button type="button" className={cn(sure.length > 0 ? QUIET : LIGHT, "max-[480px]:w-full")} data-testid="hero-answer" onClick={onAnswer}><CircleHelp aria-hidden />{t("hero.answer")}<span className={COUNT}>{asks}</span></button>}
                  </div>
                )}
              </> : <>
                <p className="text-[#dcc9ba]">{t("hero.statement")}</p>
                <h2 className={BIG} data-testid="hero-calm">{t(noStatement ? "hero.first" : "hero.done")}</h2>
                <p className="max-w-[52ch] text-[#dcc9ba]">{t(!canWrite && noStatement ? "hero.readOnly" : noStatement ? "hero.firstText" : "hero.doneText")}</p>
                {canWrite && <div className="mt-2 flex w-full flex-wrap gap-2.5">{upload}</div>}
              </>}
            </div>
          )}
        {!wide && <Accounts data={data} onAccount={onAccount} />}
      </div>
    </section>
  )
}

/** What is on each account; a press opens its payments. */
function Accounts({ data, onAccount }: { data: BankData; onAccount: (id: string) => void }) {
  const { t, money, day } = useBankWords()
  const books = useTranslations("financeBooks")
  const totals = new Map<string, number>()
  for (const account of data.accounts) if (account.amount !== null) totals.set(account.currency, cents((totals.get(account.currency) ?? 0) + account.amount))
  if (data.desk) totals.set(data.desk.currency, cents((totals.get(data.desk.currency) ?? 0) + data.desk.amount))
  const row = (id: string, icon: string, name: string, sub: string, warn: boolean, sum: string | null) => (
    <button key={id} type="button" data-testid={`hero-account-${id}`} onClick={() => onAccount(id)} className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] max-[380px]:gap-2 max-[380px]:px-1.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={icon} alt="" className="h-[34px] w-[34px] rounded-[10px] bg-[#fff8f1] p-1" />
      <span className="min-w-0"><b className="block text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{name}</b><small className={cn("block text-[13.5px] leading-snug", warn ? "font-medium text-[#ffc99f]" : "text-[#dcc9ba]")}>{sub}</small></span>
      <strong className="whitespace-nowrap text-[15px] font-bold tabular-nums @[1010px]:text-[16.5px]">{sum ?? "—"}</strong>
    </button>
  )
  return (
    <div className="grid content-center gap-0.5 border-t border-white/15 pt-3.5 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-5 @[860px]:pt-0">
      {totals.size > 0 && <p className="flex flex-wrap justify-between gap-x-3 px-3 pb-1 text-[14.5px] text-[#dcc9ba]"><span>{t("acc.total")}</span><b className="font-bold tabular-nums text-[#fff8f2]" data-testid="hero-total">{[...totals].map(([currency, sum]) => money(sum, currency)).join(" + ")}</b></p>}
      {data.accounts.map((account) => {
        const old = isOld(account.balanceOn)
        const moved = account.amount !== null && account.amount !== account.balance
        return row(account.id, "/icons/accounting/bank.svg", account.accountName, account.balanceOn ? t(old ? "acc.old" : moved ? "acc.later" : "acc.statement", { day: day(account.balanceOn) }) : t("acc.none"), old || !account.balanceOn, account.amount === null ? null : money(account.amount, account.currency))
      })}
      {data.desk && row("cash", "/icons/accounting/cash.svg", t("acc.desk"), data.desk.inBooks ? books("bank.desk") : t("acc.counted", { day: day(data.desk.countedAt) }), false, money(data.desk.amount, data.desk.currency))}
    </div>
  )
}

/** «CRM bunları tapıb. Düzdürmü?»: each with the document it pays and why; one unticked becomes a question. */
function Pick({ lines, onDoubt, onClose }: { lines: readonly BankLine[]; onDoubt: (ids: string[]) => void; onClose: () => void }) {
  const words = useBankWords()
  const { t, signed } = words
  const confirm = useConfirmSureLines()
  const takeBack = useTakeBackAnswers()
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const picked = lines.filter((line) => !off.has(line.id))

  const go = async () => {
    try {
      const result = await confirm.mutateAsync(picked.map((line) => line.id))
      onDoubt([...off, ...result.skipped])
      onClose()
      const undo = result.confirmed.length === 0 ? undefined : { label: t("undo"), onClick: () => takeBack.mutate(result.confirmed, { onSuccess: () => toast.success(t("undone")), onError: (error) => toast.error(words.refusal(error)) }) }
      if (result.skipped.length > 0) toast.warning(t("pick.left", { count: result.skipped.length }), { duration: 9000 })
      if (result.done > 0) toast.success(t("pick.done", { count: result.done }), { duration: 8000, action: undo })
    } catch (error) { toast.error(words.refusal(error)) }
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" data-testid="bank-pick">
      <p className="text-[#dcc9ba]"><b className="font-semibold text-[#fff8f2]">{t("pick.title")}</b> {t("pick.hint")}</p>
      <ul className="grid gap-1.5">
        {lines.map((line) => {
          const best = line.suggestions[0]
          return (
            <li key={line.id}>
              <label className="grid cursor-pointer grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-2xl bg-white/[0.07] px-3 py-2.5 transition-colors hover:bg-white/[0.12] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#ffb98f] @[861px]:grid-cols-[24px_minmax(0,1fr)_minmax(0,1.9fr)_auto]" data-testid="pick-line">
                <input type="checkbox" className="h-6 w-6 accent-[#c8460b]" checked={!off.has(line.id)} onChange={() => setOff((now) => { const next = new Set(now); if (!next.delete(line.id)) next.add(line.id); return next })} />
                <b className="font-semibold leading-snug">{line.counterpartyName || best.candidate.party || t("ask.nobody")}</b>
                <span className={cn("whitespace-nowrap font-semibold tabular-nums @[861px]:col-start-4", line.direction === "in" && "text-[#8fe0b4]")}>{signed(line.direction === "in" ? line.amount : -line.amount, line.currency)}</span>
                <small className="col-[2/-1] text-[14px] leading-snug text-[#dcc9ba] @[861px]:col-start-3 @[861px]:col-end-4 @[861px]:row-start-1">{words.candidate(best.candidate)}: {words.why(best.reasons)}</small>
              </label>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={cn(LIGHT, "max-[480px]:flex-1")} disabled={picked.length === 0 || confirm.isPending} data-testid="pick-go" onClick={() => void go()}>{confirm.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("pick.go")}<span className={COUNT}>{picked.length}</span></button>
        <button type="button" className={QUIET} data-testid="pick-close" onClick={() => { onDoubt([...off]); onClose() }}>{t("close")}</button>
      </div>
    </div>
  )
}

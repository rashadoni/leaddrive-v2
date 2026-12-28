"use client"

/**
 * What the CRM does not know, one question at a time (owner on «ƏDV»: «завтра список длинный — что будет?»): the bank's own
 * words, the CRM's guess with its reasons, and the other answers as buttons. Every answer can be taken back at once.
 */
import { useState } from "react"
import { ArrowLeft, ArrowRight, Check, Search } from "lucide-react"
import { toast } from "sonner"
import { rowClass, ROW_BUTTON } from "@/components/invoices/board/invoice-row"
import { Face, fieldClass, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { cents } from "@/lib/finance/open-items"
import { useBankLineChoices, useDecideBankLine, useTakeBackAnswers } from "@/lib/finance/hooks"
import { foldText } from "@/lib/finance/money/money"
import type { BankCandidate, BankData, BankDecision, BankLine } from "@/lib/finance/types"
import { cn } from "@/lib/utils"
import { ANSWERS, isRecorded, MONEY_TONE, useBankWords } from "./kit"
import { SplitAsk, SplitDone, type Divided, type SplitDecision } from "./split"

const LINK = "inline-flex min-h-8 items-center gap-1.5 self-start rounded-md text-[14.5px] font-semibold text-[#a53a06] underline decoration-[#e8b89a] underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300 dark:decoration-orange-300/40"
/** How many of the next ones stand under the question. */
const NEXT = 5

export function Questions({ lines: waiting, found, accounts, canWrite, at, onAt, onMoney }: {
  lines: readonly BankLine[]
  /** How many the CRM found itself and still waits to have confirmed. */
  found: number
  accounts: BankData["accounts"]
  canWrite: boolean
  /** The line that is asked about; null — the first. */
  at: string | null
  onAt: (id: string | null) => void
  onMoney: () => void
}) {
  const words = useBankWords()
  const { t, money, signed, day } = words
  const decide = useDecideBankLine()
  const takeBack = useTakeBackAnswers()
  const [choosing, setChoosing] = useState(false)
  // The line somebody divides by hand though the CRM proposed something else, and what has just been divided.
  const [byHand, setByHand] = useState<string | null>(null)
  const [divided, setDivided] = useState<Divided | null>(null)
  const [problem, setProblem] = useState<{ line: string; text: string } | null>(null)
  // The line just answered is gone at once, not when the list has been read again.
  const [gone, setGone] = useState<string | null>(null)
  if (gone && !decide.isPending && !waiting.some((line) => line.id === gone)) setGone(null)
  const lines = waiting.filter((line) => line.id !== gone)

  if (divided) {
    return (
      <section className={cn(PANEL, "grid grid-cols-[minmax(0,1fr)] p-3 py-5 @[760px]:p-4 @[760px]:py-6")}>
        <SplitDone divided={divided} more={lines.length > 0} busy={takeBack.isPending} onNext={() => setDivided(null)}
          onUndo={() => takeBack.mutate([divided.line.id], { onSuccess: () => { setGone(null); setDivided(null); onAt(divided.line.id); toast.success(t("split.undone")) }, onError: (error) => toast.error(words.refusal(error)) })} />
      </section>
    )
  }

  if (lines.length === 0) {
    return (
      <section className={cn(PANEL, "grid justify-items-center gap-2.5 px-5 py-9 text-center")} data-testid="questions-calm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/documents/signed.svg" alt="" className="h-14 w-14" />
        <h2 className="text-[21px] font-bold tracking-tight">{t("ask.calm")}</h2>
        <p className="text-muted-foreground">{t(found > 0 ? "ask.calmFound" : "ask.calmText")}</p>
        <Button variant="outline" className="mt-1.5 h-11 !rounded-xl text-[15px]" data-testid="calm-money" onClick={onMoney}>{t("ask.seeMoney")}</Button>
      </section>
    )
  }

  const index = Math.max(0, lines.findIndex((line) => line.id === at))
  const line = lines[index]
  const plus = line.direction === "in"
  const best = line.suggestions[0]
  const next = lines[(index + 1) % lines.length]
  const accountName = (id: string) => accounts.find((one) => one.id === id)?.accountName ?? ""
  const move = (id: string | null) => { setChoosing(false); setByHand(null); setProblem(null); onAt(id) }
  const splitting = !!line.split || !!line.written || byHand === line.id

  const answer = async (decision: BankDecision, done: string) => {
    setProblem(null)
    try {
      await decide.mutateAsync({ lineId: line.id, decision })
      setGone(line.id)
      move(next.id === line.id ? null : next.id)
      toast.success(done, { duration: 8000, action: { label: t("undo"), onClick: () => takeBack.mutate([line.id], { onSuccess: () => { setGone(null); onAt(line.id); toast.success(t("undone")) }, onError: (error) => toast.error(words.refusal(error)) }) } })
    } catch (error) { setProblem({ line: line.id, text: words.refusal(error) }) }
  }
  const divideIt = async (decision: SplitDecision, what: Divided) => {
    setProblem(null)
    try {
      await decide.mutateAsync({ lineId: line.id, decision })
      setGone(line.id)
      move(next.id === line.id ? null : next.id)
      setDivided(what)
    } catch (error) { setProblem({ line: line.id, text: words.refusal(error) }) }
  }
  const pays = (candidate: BankCandidate) => {
    const left = candidate.kind === "invoice" || candidate.kind === "bill" ? cents(candidate.amount - line.amount) : 0
    void answer({ kind: candidate.kind, id: candidate.id }, left > 0 ? t("ask.wrotePart", { sum: money(line.amount, line.currency), left: money(left, line.currency) }) : t("ask.wrote"))
  }
  const says = (category: (typeof ANSWERS)["in" | "out"][number]) => void answer({ kind: "other", category }, t("ask.said", { what: t(`cat.${category}`) }))
  const partly = best && !isRecorded(best.candidate) && best.kind !== "order" ? cents(best.candidate.amount - line.amount) : 0
  const others = ANSWERS[line.direction].filter((category) => category !== line.remembered?.category)
  const cell = (label: string, value: string, wide = false) => <div className={cn("min-w-0", wide && "max-[859px]:col-span-2")}><small className="block text-[13.5px] text-muted-foreground">{label}</small><b className="block font-semibold leading-snug [overflow-wrap:anywhere]">{value}</b></div>

  return (
    <>
      <section className={cn(PANEL, "grid grid-cols-[minmax(0,1fr)] gap-3.5 p-3 pb-5 @[760px]:p-4 @[760px]:pb-6")} data-testid="question" data-line={line.id}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-[17px] bg-[#f7f5f3] px-4 py-3.5 @[861px]:grid-cols-[auto_repeat(3,minmax(0,1fr))] @[861px]:gap-x-8 @[861px]:px-5 dark:bg-white/[0.06]" data-testid="bank-slip">
          <div className="col-span-2 @[861px]:col-span-1"><small className="block text-[13.5px] text-muted-foreground">{t("ask.slip", { day: day(line.bookedAt) })}</small><strong className={cn("block whitespace-nowrap text-[28px] font-bold leading-tight tracking-tight tabular-nums @[760px]:text-[30px]", plus && MONEY_TONE.good)}>{signed((plus ? 1 : -1) * cents(line.amount + (line.written ?? 0)), line.currency)}</strong></div>
          {cell(t(plus ? "ask.from" : "ask.to"), line.counterpartyName || t("ask.nobody"))}
          {cell(t("ask.purpose"), line.purpose || t("ask.noPurpose"))}
          {cell(t("ask.account"), accountName(line.bankAccountId), true)}
        </div>
        <p className="mx-1.5 flex flex-wrap items-center justify-between gap-x-3 text-[14.5px] font-medium text-muted-foreground"><span data-testid="question-of">{t("ask.of", { at: index + 1, count: lines.length })}</span>{lines.length > 1 && !choosing && <button type="button" className={LINK} data-testid="question-skip" onClick={() => move(next.id)}>{t("ask.skip")}<ArrowRight className="h-4 w-4" aria-hidden /></button>}</p>

        {choosing ? <Choices line={line} busy={decide.isPending} onChoose={pays} onBack={() => setChoosing(false)} /> : (
          <div className={cn("mx-1.5 grid grid-cols-[minmax(0,1fr)] gap-5", splitting ? !line.written && "@[1010px]:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] @[1010px]:gap-9" : (best || line.remembered) && "@[861px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] @[861px]:gap-9")}>
            {splitting ? <SplitAsk key={`${line.id}:${line.amount}`} line={line} canWrite={canWrite} busy={decide.isPending} problem={problem?.line === line.id ? problem.text : null} onSave={(decision, what) => void divideIt(decision, what)} onBack={line.split || line.written ? null : () => { setByHand(null); setProblem(null) }} /> : <div className="grid content-start gap-3">
              {best ? <>
                <h2 className="text-balance text-[22px] font-bold leading-tight tracking-tight">{t(isRecorded(best.candidate) ? "ask.itsRecorded" : "ask.itsPayment")}</h2>
                <div className="grid gap-0.5 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 dark:border-orange-500/40 dark:bg-orange-500/15" data-testid="question-guess">
                  <b className="text-[16.5px] font-semibold">{best.candidate.party ? `${best.candidate.party}, ` : ""}{money(best.candidate.amount, best.candidate.currency)}</b>
                  <span className="text-[14px] leading-relaxed text-muted-foreground">{words.candidate(best.candidate)}{best.candidate.about ? `, ${best.candidate.about}` : ""}</span>
                  <span className="text-[14px] leading-relaxed text-muted-foreground">{t("ask.because", { why: words.why(best.reasons) })}</span>
                </div>
                {partly > 0 && <p className="text-[14.5px]">{t("ask.part", { sum: money(line.amount, line.currency), left: money(partly, line.currency) })}</p>}
                {canWrite && <Button data-crm-accent="" className="h-12 justify-self-start !rounded-xl px-6 text-base max-[480px]:w-full" disabled={decide.isPending} data-testid="question-yes" onClick={() => pays(best.candidate)}><Check aria-hidden />{t("ask.yes")}</Button>}
              </> : line.remembered ? <>
                <h2 className="text-balance text-[22px] font-bold leading-tight tracking-tight">{t("ask.again", { what: t(`cat.${line.remembered.category}`) })}</h2>
                <p className="text-muted-foreground">{t("ask.againText", { day: day(line.remembered.on) })}</p>
                {canWrite && <Button data-crm-accent="" className="h-12 justify-self-start !rounded-xl px-6 text-base max-[480px]:w-full" disabled={decide.isPending} data-testid="question-again" onClick={() => says(line.remembered!.category as never)}><Check aria-hidden />{t("ask.yesAgain")}</Button>}
              </> : <>
                <h2 className="text-balance text-[22px] font-bold leading-tight tracking-tight">{t(plus ? "ask.whatIn" : "ask.whatOut")}</h2>
                <p className="text-muted-foreground">{t("ask.nothing")}</p>
              </>}
              {problem?.line === line.id && <p role="alert" data-testid="question-problem" className="rounded-xl bg-red-50 px-3.5 py-2 text-[14.5px] font-medium text-red-900 dark:bg-red-950/40 dark:text-red-200">{problem.text}</p>}
            </div>}
            {!canWrite ? <p className="text-muted-foreground">{t("ask.readOnly")}</p> : !line.written && (
              <div className={cn("grid content-start gap-2.5", splitting ? "border-t pt-4 @[1010px]:border-l @[1010px]:border-t-0 @[1010px]:pl-8 @[1010px]:pt-0" : (best || line.remembered) && "border-t pt-4 @[861px]:border-l @[861px]:border-t-0 @[861px]:pl-8 @[861px]:pt-0")}>
                <span className="text-sm font-medium text-muted-foreground">{t(best || line.remembered || splitting ? "ask.other" : "ask.choose")}</span>
                <div className="flex flex-wrap gap-2" role="group" aria-label={t("ask.choose")}>
                  {others.map((category) => <Button key={category} variant="outline" className="h-11 !rounded-xl px-3.5 text-[15px]" disabled={decide.isPending} data-testid={`answer-${category}`} onClick={() => says(category)}>{t(`cat.${category}`)}</Button>)}
                  <Button variant="outline" className="h-11 !rounded-xl px-3.5 text-[15px]" disabled={decide.isPending} data-testid="answer-document" onClick={() => setChoosing(true)}>{t(plus ? "ask.anotherInvoice" : "ask.anotherBill")}</Button>
                  {!splitting && <Button variant="outline" className="h-11 !rounded-xl px-3.5 text-[15px]" disabled={decide.isPending} data-testid="answer-many" onClick={() => { setProblem(null); setByHand(line.id) }}>{t("split.many")}</Button>}
                </div>
                <button type="button" className={LINK} disabled={decide.isPending} data-testid="answer-ignore" onClick={() => void answer({ kind: "ignore" }, t("ask.leftOut"))}>{t("ask.skipLine")}</button>
              </div>
            )}
          </div>
        )}
      </section>

      {lines.length > 1 && (
        <section className={cn(PANEL, "px-1.5 pb-2.5 pt-1.5 @[760px]:px-2")} data-testid="questions-next">
          <h2 className="px-2 pb-1.5 pt-4 text-[17px] font-bold tracking-tight @[760px]:px-3.5">{t("ask.next")}</h2>
          {[...lines.slice(index + 1), ...lines.slice(0, index)].slice(0, NEXT).map((one, order) => (
            <div key={one.id} className={rowClass(order === 0)}>
              <Face name={one.counterpartyName} />
              <div className="min-w-[33%] flex-1 basis-0"><b className="block truncate text-[15.5px] font-semibold">{one.counterpartyName || t("ask.nobody")}</b><span className="block truncate text-[13.5px] text-muted-foreground">{one.purpose || t("ask.noPurpose")}</span></div>
              <div className="order-2 min-w-0 flex-[1_1_calc(100%-176px)] @[760px]:order-none"><b className={cn("flex items-center gap-2 text-[14.5px] font-semibold", MONEY_TONE.wait)}><i aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{t("ask.waits")}</b><span className="block text-[13.5px] text-muted-foreground">{day(one.bookedAt)}</span></div>
              <b className={cn("order-1 whitespace-nowrap text-right text-[16.5px] font-bold tabular-nums tracking-tight @[760px]:order-none", one.direction === "in" && MONEY_TONE.good)}>{signed(one.direction === "in" ? one.amount : -one.amount, one.currency)}</b>
              <Button variant="outline" className={ROW_BUTTON} data-testid="next-answer" onClick={() => move(one.id)}>{t("ask.answer")}</Button>
            </div>
          ))}
        </section>
      )}
    </>
  )
}

/** Every document the line could pay, the likeliest first. */
function Choices({ line, busy, onChoose, onBack }: { line: BankLine; busy: boolean; onChoose: (candidate: BankCandidate) => void; onBack: () => void }) {
  const words = useBankWords()
  const { t, money } = words
  const { data } = useBankLineChoices(line.id)
  const [search, setSearch] = useState("")
  const wanted = foldText(search).split(/\s+/).filter(Boolean)
  const shown = (data ?? []).filter((one) => { const text = foldText(`${one.number ?? ""} ${one.party ?? ""} ${one.about ?? ""} ${one.amount.toFixed(2)} ${one.amount.toFixed(2).replace(".", ",")}`); return wanted.every((word) => text.includes(word)) })
  return (
    <div className="mx-1.5 grid grid-cols-[minmax(0,1fr)] gap-3" data-testid="bank-choices">
      <h2 className="text-[22px] font-bold leading-tight tracking-tight">{t(line.direction === "in" ? "ask.whichInvoice" : "ask.whichBill")}</h2>
      {(data?.length ?? 0) > 6 && <label className={cn(fieldClass(), "flex items-center gap-2 py-0 @[760px]:max-w-[340px]")}><Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("ask.find")} aria-label={t("ask.find")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" /></label>}
      {data && shown.length === 0 && <p className="text-muted-foreground">{t("ask.none")}</p>}
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 @[760px]:grid-cols-2">
        {shown.slice(0, 12).map((one) => (
          <li key={`${one.kind}:${one.id}`} className="min-w-0">
            <button type="button" disabled={busy} data-testid="bank-choice" onClick={() => onChoose(one)} className="flex w-full items-center gap-3 rounded-2xl border bg-card px-3 py-2.5 text-left transition-colors hover:border-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              <Face name={one.party} /><span className="min-w-0 flex-1"><b className="block truncate font-semibold">{one.party ?? "—"}</b><small className="block text-[13.5px] leading-snug text-muted-foreground">{words.candidate(one)}, <span className="whitespace-nowrap">{money(one.amount, one.currency)}</span></small></span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className={LINK} data-testid="choices-back" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden />{t("goBack")}</button>
    </div>
  )
}

"use client"

/**
 * «Закрытие месяца» (ERP card 044; rules D-5.1–D-5.8; the owner's pictures docs/mockups/erp-month-close): which months are closed, what closing one of them
 * counts, and one button. A document entered later says so here by itself. «Таблица» is the form of the program with its operations and their menu.
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, Printer } from "lucide-react"
import { wearAddress } from "@/components/erp/asset-parts"
import { outputAddress, reportAddress, shownState, useMonthClose, type MonthAnswer, type MonthWork, type ShownState } from "@/components/erp/month-close-state"
import { AfterBan, BanStep } from "@/components/erp/change-ban"
import { ChecksBar, MonthChecks } from "@/components/erp/month-checks"
import { Bar, Failed, Problems } from "@/components/erp/month-close-parts"
import { MonthCloseSheet } from "@/components/erp/month-close-sheet"
import { MonthStrip } from "@/components/erp/month-strip"
import { CountedElsewhere, profitAddress } from "@/components/erp/profit-counted"
import { GO } from "@/components/erp/payment-parts"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Block, BLOCK, LookSwitch, Picture, StepsBar, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { MonthOperation, OperationState } from "@/lib/erp/month-close"
import type { MonthClose, MonthOperationRow } from "@/lib/erp/month-close-store"
import { cn } from "@/lib/utils"

const OPERATION_PICTURE: Record<MonthOperation, string> = { repost: "documents", cost_adjustment: "cost", wear: "accounting/asset-machine", rates: "accounting/currency", output_cost: "production", profit: "accounting/profit" }
const GOOD = "text-emerald-700 dark:text-emerald-300", BAD = "text-red-700 dark:text-red-300"
const TONE: Record<ShownState, string> = { done: GOOD, repeat: GO, failed: BAD, skipped: "text-muted-foreground", none: "text-muted-foreground", goes: "text-muted-foreground", before: "text-muted-foreground font-normal" }
const TAG: Record<OperationState, "good" | "hot" | "bad" | "plain"> = { done: "good", repeat: "hot", failed: "bad", skipped: "plain", none: "plain" }
const STEPS = ["check", "close", "ban"] as const
type Step = (typeof STEPS)[number]
const Back = ({ children }: { children: ReactNode }) => <Link href="/accounting" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {children}</Link>

export function MonthClosePage({ document }: { /** «Регламентная операция»: its month is opened. */ document?: string }) {
  const t = useTranslations("erpWork.monthClose")
  const [look, setLook] = useLook()
  const work = useMonthClose(document)
  const { answer } = work
  if (!answer || !look) return <div className="flex-1 space-y-4 p-4 md:p-6"><Back>{t("back")}</Back>{work.failed ? <Failed text={work.failed} /> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>}</div>
  if (!answer.month) return <div className="flex-1 space-y-4 p-4 md:p-6"><Back>{t("back")}</Back><Block><p className="text-muted-foreground" data-testid="month-no-organization">{t("noOrganization")}</p></Block></div>
  const looks = <LookSwitch look={look} onChange={setLook} />
  return look === "sheet" ? <MonthCloseSheet work={work} answer={answer} month={answer.month} looks={looks} /> : <Simple work={work} answer={answer} month={answer.month} looks={looks} />
}

function Simple({ work, answer, month, looks }: { work: MonthWork; answer: MonthAnswer; month: MonthClose; looks: ReactNode }) {
  const t = useTranslations("erpWork.monthClose")
  const guide = useScreenGuide("monthClose")
  const word = useMonthWords(answer.now)
  const named = { month: word(month.month, "name", true), whom: word(month.month, "whom"), whomFirst: word(month.month, "whom", true), of: word(month.month, "of"), ofFirst: word(month.month, "of", true), at: word(month.month, "at"), atFirst: word(month.month, "at", true) }
  const before = shownState(month.state, month.month, answer.now, month.begins) === "before"
  // The step the month itself is at, until a person goes to another; another month begins with its own.
  const [gone, setGone] = useState<{ of: string; to: Step } | null>(null)
  const of = `${month.legalEntityId}|${month.month}|${month.state}`, closed = month.state === "done"
  const step: Step = gone?.of === of ? gone.to : closed ? "ban" : "check"
  const finished: Step[] = [...(closed ? ["check", "close"] as const : []), ...(month.ban ? ["ban"] as const : [])]
  const operations = (left: boolean) => (
    <Block title={t(month.state === "done" || month.state === "failed" ? "counted" : "counts", named)} className={cn("min-w-0", left ? "@[60rem]:col-start-1 @[60rem]:row-span-3 @[60rem]:row-start-1" : "@[60rem]:col-start-2")} testId="month-operations">
      <ul className="grid gap-2.5">{month.operations.map((one) => <Operation key={one.operation} one={one} now={answer.now} month={month} />)}</ul>
      {left && !month.countsProfit && <CountedElsewhere month={month} className="mt-3.5 border-t pt-3.5" />}
    </Block>
  )
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="month-close">
      <Back>{t("back")}</Back>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name="count" size="lg" />
          <div className="min-w-0 flex-1 basis-56">
            <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1>
            {answer.legalEntities.length > 1
              ? <div><select value={month.legalEntityId} aria-label={t("organization")} disabled={work.busy} onChange={(event) => work.choose({ organization: event.target.value })} className="mt-1 h-9 max-w-full rounded-lg border border-input bg-background px-2.5 text-sm" data-testid="month-organization">{answer.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></div>
              : <p className="text-muted-foreground">{month.legalEntityName}</p>}
            <GuideButton guide={guide} />
          </div>
          {looks}
        </div>
        <MonthStrip months={month.months.map((one) => { const state = shownState(one.state, one.month, answer.now, month.begins); return { month: one.month, state, text: `${state === "done" ? "✓ " : ""}${t(`states.${state}`)}`, tone: TONE[state] } })} month={month.month} now={answer.now} onPick={(next) => work.choose({ month: next })} testId="month" disabled={work.busy} />
      </section>
      <GuidePanel guide={guide} />
      {month.checks && !before && <div className={cn(BLOCK, "[&>ol]:mb-0")}><StepsBar steps={STEPS.map((key) => ({ key, name: t(`steps.${key}`) }))} at={step} reached={closed || month.ban ? 2 : 1} finished={finished} onGo={(to) => setGone({ of, to })} /></div>}
      <Failed text={work.failed} />
      {/* On a phone the button comes first; on a wide screen what is counted stands on the left of it. */}
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] @[60rem]:grid-rows-[auto_auto_1fr]">
        <div className={cn("min-w-0", before ? "@[60rem]:col-span-2" : "@[60rem]:col-start-2")}><Now work={work} answer={answer} month={month} named={named} /></div>
        {!before && <>
          {month.checks && step === "check" && <div className="min-w-0 @[60rem]:col-start-1 @[60rem]:row-span-3 @[60rem]:row-start-1"><MonthChecks checks={month.checks} month={month} now={answer.now} title={t(closed ? "checks.after" : "checks.before", named)} /></div>}
          {month.checks && step === "ban" && <div className="min-w-0 @[60rem]:col-start-1 @[60rem]:row-span-3 @[60rem]:row-start-1"><BanStep key={of} month={month} now={answer.now} mayClose={answer.mayClose} onDone={work.read} /></div>}
          {step === "ban" && month.checks ? <div className="min-w-0 @[60rem]:col-start-2"><AfterBan /></div> : operations(!month.checks || step === "close")}
          {!(step === "ban" && month.checks) && <Block title={t("mistake")} className="min-w-0 @[60rem]:col-start-2"><p className="-mt-1.5 leading-snug text-muted-foreground">{t("mistakeText")}</p></Block>}
        </>}
      </div>
    </div>
  )
}

/** One operation of the month in words: what it counts, and what came of it. */
function Operation({ one, now, month }: { one: MonthOperationRow; now: string; month: MonthClose }) {
  const t = useTranslations("erpWork.monthClose")
  const { day } = useDays(now.slice(0, 10), true)
  const text = one.state === "repeat" && one.changedFrom ? (one.operation === "repost" ? t("late", { day: day(one.changedFrom) }) : t("checkedAgain")) : one.state === "failed" ? t("refused", { count: one.problems.length }) : t(`operations.${one.operation}.${one.state === "done" ? "done" : "text"}`)
  return (
    <li className={cn("rounded-2xl p-3.5", one.state === "repeat" ? "bg-primary/8" : one.state === "failed" ? "bg-destructive/8" : "bg-muted/60")} data-testid={`operation-${one.operation}`} data-state={one.state}>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <Picture name={OPERATION_PICTURE[one.operation]} size="sm" />
        <div className="min-w-0 flex-1 basis-36"><p className="font-bold leading-snug">{t(`operations.${one.operation}.name`)}</p><p className="text-sm leading-snug text-muted-foreground">{text}</p></div>
        <Tag tone={TAG[one.state]}>{t(`did.${one.state}`)}</Tag>
        {one.operation === "wear" && <Button asChild variant="outline" className="min-h-11 w-full bg-card"><Link href={wearAddress(month.month, month.legalEntityId)} data-testid="operation-wear">{t("see")}</Link></Button>}
        {one.operation === "profit" && <Button asChild variant="outline" className="min-h-11 w-full bg-card"><Link href={profitAddress(month)} data-testid="operation-see-profit">{t("see")}</Link></Button>}
        {one.operation === "output_cost" && <Button asChild variant="outline" className="min-h-11 w-full bg-card"><Link href={outputAddress(month)} data-testid="operation-output">{t("see")}</Link></Button>}
      </div>
      {one.problems.length > 0 && <Problems problems={one.problems} now={now} />}
    </li>
  )
}

/** Where the month stands, and the one thing to do about it. */
function Now({ work, answer, month, named }: { work: MonthWork; answer: MonthAnswer; month: MonthClose; named: Record<"month" | "whom" | "whomFirst" | "of" | "ofFirst" | "at" | "atFirst", string> }) {
  const t = useTranslations("erpWork.monthClose")
  const word = useMonthWords(answer.now)
  const { day, moment } = useDays(answer.now.slice(0, 10), true)
  const { progress } = work
  const run = work.busy ? null : month.run
  if (work.busy) return (
    <Block testId="month-now"><h2 className="flex items-center gap-2.5 text-xl font-extrabold leading-tight" role="status"><Loader2 className="size-5 shrink-0 animate-spin text-primary" aria-hidden /> {t("closing", named)}</h2>
      {progress && progress.total > 0 ? <><Bar {...progress} /><p className="mt-2 text-sm tabular-nums text-muted-foreground" data-testid="month-progress">{progress.month && progress.month !== month.month ? t("progressOf", { ...progress, month: word(progress.month, "name", true) }) : t("progress", { done: progress.done, total: progress.total })}</p></> : <p className="mt-1.5 text-sm text-muted-foreground">{t("closingText")}</p>}</Block>
  )
  if (run && !run.mine) return (
    <Block testId="month-now"><h2 className="text-xl font-extrabold leading-tight">{t("busy", { name: run.authorName })}</h2><Bar done={run.done} total={run.total} /><p className="mt-2 text-sm tabular-nums text-muted-foreground">{t("progress", { done: run.done, total: run.total })}</p>
      <Button variant="outline" className="mt-3.5 min-h-11 w-full" onClick={() => void work.read()} data-testid="month-look-again">{t("lookAgain")}</Button></Block>
  )
  const last = month.operations.reduce((latest: MonthOperationRow | null, one) => ((one.executedAt ?? "") > (latest?.executedAt ?? "") ? one : latest), null)
  if (month.state === "done") return (
    <Block testId="month-now" className="bg-emerald-600/8">
      <div className="flex items-center gap-3.5"><span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span>
        <div className="min-w-0"><h2 className="text-xl font-extrabold leading-tight" data-testid="month-state">{t("isClosed", named)}</h2>{last?.executedAt && <p className="text-sm text-muted-foreground"><b className="font-semibold text-foreground">{last.authorName}</b>, {moment(last.executedAt)}</p>}</div></div>
      {month.checks && <ChecksBar checks={month.checks} />}
      <Button asChild variant="outline" className="mt-4 min-h-11 w-full bg-card"><a href={reportAddress(month)} target="_blank" rel="noreferrer" data-testid="month-report"><Printer className="size-4" aria-hidden /> {t("report")}</a></Button>
    </Block>
  )
  if (shownState(month.state, month.month, answer.now, month.begins) === "before") return <Block testId="month-now"><h2 className="text-xl font-extrabold leading-tight" data-testid="month-state">{t("noBooks", named)}</h2><p className="mt-1.5 leading-snug text-muted-foreground">{month.begins ? t("noBooksText", { month: word(month.begins, "from") }) : t("noBooksYet")}</p></Block>
  const going = month.month >= answer.now.slice(0, 7), ahead = month.month > answer.now.slice(0, 7)
  const others = month.toClose.filter((one) => one !== month.month)
  const from = month.operations.flatMap((one) => one.changedFrom ?? []).sort()[0]
  // Counted to the end, and still not «закрыт»: what a check found is put right where it is, nothing is closed again (rules D-5.10.6, D-5.10.7).
  const counted = month.state === "failed" && month.operations.every((one) => one.state === "done" || one.state === "skipped")
  const found = month.checks?.some((one) => one.state === "stops" || one.state === "error") ? "wrong" : month.checks?.some((one) => one.state === "look") ? "warns" : "allFine"
  return (
    <Block testId="month-now">
      <h2 className="text-xl font-extrabold leading-tight" data-testid="month-state">{t(month.state === "repeat" ? "again" : month.state === "failed" ? "withErrors" : ahead ? "isAhead" : going ? "goesOn" : "isOpen", named)}</h2>
      <p className="mt-1.5 leading-snug text-muted-foreground">{run?.mine ? t("stopped", { done: run.done, total: run.total }) : month.state === "repeat" && from ? t("againText", { day: day(from) }) : t(counted ? "checks.counted" : month.state === "failed" ? "withErrorsText" : ahead ? "isAheadText" : going ? "goesOnText" : month.checks ? `checks.${found}` : "isOpenText", named)}</p>
      {others.length > 0 && <p className="mt-2 leading-snug" data-testid="month-together">{t("together", { count: others.length, months: others.length > 3 ? t("fromTo", { from: word(others[0], "from"), to: word(others[others.length - 1], "name") }) : others.map((one) => word(one, "name")).join(", ") })}</p>}
      {month.checks && <ChecksBar checks={month.checks} />}
      {ahead ? null : counted ? <Button asChild variant="outline" className="mt-4 min-h-11 w-full"><a href={reportAddress(month)} target="_blank" rel="noreferrer" data-testid="month-report"><Printer className="size-4" aria-hidden /> {t("report")}</a></Button> : answer.mayClose
        ? <Button variant={going ? "outline" : "default"} className="mt-4 min-h-12 w-full whitespace-normal text-base font-semibold" onClick={work.close} data-testid="month-run">{t(run?.mine ? "goOn" : month.state === "none" ? "close" : "closeAgain", named)}</Button>
        : <p className="mt-3 text-sm text-muted-foreground" data-testid="month-read-only">{t("readOnly")}</p>}
    </Block>
  )
}

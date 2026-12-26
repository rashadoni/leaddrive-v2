"use client"

/**
 * «Кто нам должен?» / «Кому должны мы?» (ERP card 037, rules T-01–T-03, T-07; the owner's pictures docs/mockups/erp-debts-cash): how much
 * is owed and how much of it is late, how long they have not paid, whom to call — and how a debt changed over a period. «Таблица» is
 * the program's reports with their columns. Every figure is the one the sheet shows.
 */
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, Phone } from "lucide-react"
import { useAskedReport, type AskedReport } from "@/components/erp/asked-report"
import { FlowLine, GOOD, largest, LedgerPage, LINK, monthText, none, OrganizationSelect, PeriodPills, Refused, shareOf, Sum, useSome, Waiting } from "@/components/erp/ledger-parts"
import { REPORTS_PAGE } from "@/components/erp/ledger-state"
import { MINUS } from "@/components/erp/operation-parts"
import { figure, manat } from "@/components/erp/payment-parts"
import { paymentPage } from "@/components/erp/payment-state"
import { ReportDay, ReportFrame } from "@/components/erp/report-frame"
import { useMayPay } from "@/components/erp/use-may-write"
import { Badge, BLOCK, LookSwitch, Picture, Pill, Segments, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { WITHOUT_CONTRACT } from "@/lib/erp/contracts"
import { DEBT_DAYS, debtSpans, readDebtDays, type AgeParty, type DebtFigures, type DebtPartyRow, type DebtSide } from "@/lib/erp/debt-reports"
import type { DebtAgesReport, DebtNames, DebtTurnoverReport } from "@/lib/erp/debt-reports-store"
import { debtAgesSheet, debtTurnoverSheet, type DebtSheetRow } from "@/lib/erp/debt-sheets"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { DEBT_DEPTHS, debtAsked, debtQuery, type DebtAsked } from "@/lib/erp/money-report-request"
import type { Words } from "@/lib/erp/report-sheet"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

interface Answer { ages?: DebtAgesReport; turnover?: DebtTurnoverReport; organizations: { id: string; name: string }[] }
export const DEBTS_PAGE = `${REPORTS_PAGE}/debts`
const minus = (a: string, b: string) => fromUnits(toUnits(a, SCALE.money) - toUnits(b, SCALE.money), SCALE.money)
const GREY = "bg-[#c9c2b8] dark:bg-[#6d665d]"

// The days of the intervals are this person's own choice: the browser keeps them.
const DAYS_KEY = "ld-erp-debt-days", DAYS_CHANGED = "ld-erp-debt-days-changed"
const watchDays = (changed: () => void) => { window.addEventListener(DAYS_CHANGED, changed); return () => window.removeEventListener(DAYS_CHANGED, changed) }
const keptDays = () => { try { return window.localStorage.getItem(DAYS_KEY) ?? "" } catch { return "" } }
const keepDays = (days: readonly number[]) => { try { window.localStorage.setItem(DAYS_KEY, days.join()) } catch { /* the address still says them */ } window.dispatchEvent(new Event(DAYS_CHANGED)) }

const opened = (asked: DebtAsked, answer: Answer): DebtAsked => ({ ...asked, on: answer.ages?.on ?? "", ...(answer.turnover ? answer.turnover.period : {}) })

export function DebtReportPage() {
  const [look, setLook] = useLook()
  const kept = useSyncExternalStore(watchDays, keptDays, () => "")
  const read = useCallback((params: URLSearchParams) => { const asked = debtAsked(params); return asked && !params.get("days") ? { ...asked, days: readDebtDays(kept) ?? [...DEBT_DAYS] } : asked }, [kept])
  const work = useAskedReport<DebtAsked, Answer>({ path: "/reports/debts", read, write: debtQuery, opened, waits: look !== "simple" })
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  return look === "sheet" ? <DebtTable work={work} looks={looks} /> : <DebtSimple work={work} looks={looks} />
}
type Work = AskedReport<DebtAsked, Answer>

// The simple look

function DebtSimple({ work, looks }: { work: Work; looks: ReactNode }) {
  const t = useTranslations("erpWork.debts")
  const locale = useLocale()
  const { asked, formed, busy, failed, go } = work
  const { side, report } = asked
  const answer = formed?.answer
  const today = answer?.ages?.today ?? answer?.turnover?.today ?? ""
  const monthBefore = today && new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10)
  const [other, setOther] = useState<string | null>(null)
  const on = answer?.ages?.on
  const toAges = (day: string) => { setOther(null); go({ report: "ages", on: day, from: "", to: "" }) }
  const over = report === "turnover"
  // An answer of the other side or the other report is still on the way: what is on the screen would be read as this one.
  const [ages, turnover] = [answer?.ages?.side === side && !over ? answer.ages : null, answer?.turnover?.side === side && over ? answer.turnover : null]
  const names = ages ?? turnover
  const told = names?.counterpartyId ? names.companies[names.counterpartyId]?.name || t("nobody") : ""
  return (
    <LedgerPage picture="party" title={t(`titles.${side}`)} text={turnover ? `${t("changed")}, ${monthText(turnover.period, locale)}` : on ? t("onDay", { day: formatDate(`${on}T00:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(/\s?г\.$/, "") }) : ""} guide="debts" looks={looks} busy={busy} testId={`debts-${side}`}
      controls={(
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Segments label={t("whose")} value={side} onPick={(next: DebtSide) => go({ side: next, counterparty: "" })} testId="debts-side" options={[{ key: "customer", name: t("sides.customer") }, { key: "supplier", name: t("sides.supplier") }]} />
            <span className="flex flex-wrap gap-2" role="group" aria-label={t("when")}>
              <Pill on={!over && other === null && on === today} onPress={() => toAges(today)} testId="debts-today">{t("today")}</Pill>
              <Pill on={!over && other === null && Boolean(on) && on === monthBefore} onPress={() => toAges(monthBefore)} testId="debts-month-end">{t("monthEnd")}</Pill>
              <Pill on={!over && (other !== null || Boolean(on) && on !== today && on !== monthBefore)} onPress={() => setOther(other === null ? on ?? today : null)} testId="debts-other">{t("otherDay")}</Pill>
              <Pill on={over} onPress={() => { setOther(null); go({ report: "turnover", on: "" }) }} testId="debts-period">{t("overPeriod")}</Pill>
            </span>
            <OrganizationSelect organizations={answer?.organizations ?? []} value={asked.organization} onPick={(organization) => go({ organization })} />
          </div>
          {other !== null && (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); if (other) toAges(other) }}>
              <label className="grid gap-1 text-sm font-medium">{t("day")}<input type="date" value={other} onChange={(event) => setOther(event.target.value)} data-testid="debts-day" className="h-11 rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
              <Button type="submit" className="min-h-11" disabled={!other} data-testid="debts-day-show">{t("show")}</Button>
            </form>
          )}
          {turnover && <PeriodPills today={turnover.today} value={turnover.period} onPick={(period) => go(period)} />}
        </div>
      )}>
      {failed && <Refused text={failed} />}
      {told && <div className={cn(BLOCK, "flex flex-wrap items-center gap-x-4 gap-y-2 border-2 border-primary/40")} data-testid="debts-told"><span className="min-w-0 flex-1 basis-60">{t("told")} <b className="break-words">{told}</b></span><Button variant="outline" className="min-h-10" onClick={() => go({ counterparty: "" })} data-testid="debts-told-all">{t("tellAll")}</Button></div>}
      {ages ? <Ages key={`${side}|${ages.counterpartyId}`} report={ages} work={work} /> : turnover ? <Turnover key={`${side}|${turnover.counterpartyId}`} report={turnover} work={work} /> : !failed && <Waiting />}
    </LedgerPage>
  )
}

/** «Поступление 14 от 9 декабря»: a paper as a person knows it. */
function usePaper(names: DebtNames, today: string) {
  const t = useTranslations("erpWork.debts")
  const kinds = useTranslations("erpReports.kinds")
  const { day } = useDays(today)
  return useCallback((id: string) => {
    const paper = names.papers[id]
    return paper ? { href: `${BOOK_PAGES[paper.kind]}/${paper.id}`, text: t("paper", { kind: kinds(paper.kind), number: paper.number.replace(/^.*?-?0*(\d+)$/, "$1"), day: day(paper.date) }) } : { href: "", text: t("nobody") }
  }, [day, kinds, names.papers, t])
}

function Ages({ report, work }: { report: DebtAgesReport; work: Work }) {
  const t = useTranslations("erpWork.debts")
  const { day } = useDays(report.today, true)
  const { side, ages } = report
  const customer = side === "customer"
  const list = useRef<HTMLElement>(null)
  /** Only those who are late, or those late by the days of one column. */
  const [only, setOnly] = useState<"late" | number | null>(null)
  const [setting, setSetting] = useState(false)
  const spans = debtSpans(ages.days)
  const found = only === null ? ages.parties : ages.parties.filter((one) => !none(only === "late" ? one.late : one.lateAges[only]))
  const { some, more } = useSome(found, 12)
  const most = largest(ages.parties.map((one) => one.total))
  const highest = largest(ages.total.lateAges)
  const notYet = minus(ages.total.total, ages.total.late)
  const spanName = ({ from, to }: { from: number; to: number | null }) => (to === null ? t("span.over", { days: from - 1 }) : from === 0 ? t("span.upTo", { days: to }) : t("span.between", { from, to }))
  const call = () => { setOnly("late"); list.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }) }
  const tile = (picture: string, sum: string, name: string, tone: string, testId: string, under: ReactNode) => (
    <section className={cn(BLOCK, "flex flex-col gap-3.5")} data-testid={testId}>
      <span className="flex items-center gap-3.5"><Picture name={picture} /><span className="min-w-0"><b className={cn("block whitespace-nowrap text-[1.7rem] font-extrabold leading-tight tabular-nums @max-[72rem]:text-2xl", none(sum) ? "text-muted-foreground" : tone)}>{manat(sum)}</b><span className="block leading-snug text-muted-foreground">{name}</span></span></span>
      <span className="mt-auto block border-t pt-3">{under}</span>
    </section>
  )
  return (
    <>
      <div className="grid gap-4 @[44rem]:grid-cols-3" data-testid="debts-figures">
        {tile("documents/deadline", ages.total.total, t(`${side}.whole`, { count: ages.owing }), "", "debts-whole", <><Split total={ages.total.total} late={ages.total.late} /><span className="mt-2 block text-sm text-muted-foreground">{t("notYet", { sum: figure(notYet) })}</span></>)}
        {tile("negative", ages.total.late, t(`${side}.late`, { count: ages.lateParties }), MINUS, "debts-late", ages.lateParties
          ? <Button variant="outline" className="min-h-11 w-full text-[0.95rem] font-bold" aria-pressed={only === "late"} onClick={call} data-testid="debts-call">{t(`${side}.call`)}</Button>
          : <span className={cn("block py-2 font-semibold", GOOD)}>{t("nobodyLate")}</span>)}
        {tile(customer ? "accounting/in" : "accounting/pay", report.advances, t(`${side}.ahead`), customer ? GOOD : "", "debts-ahead", <span className="block text-sm leading-snug text-muted-foreground">{t("apart")}</span>)}
      </div>
      {!none(ages.total.late) && (
        <section className={cn(BLOCK, "@container")} data-testid="debts-ages">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <h2 className="text-lg font-bold leading-tight">{t(`${side}.howLong`)}</h2>
            <button type="button" className={cn(LINK, "min-h-9 text-sm")} aria-expanded={setting} onClick={() => setSetting(!setting)} data-testid="debts-days-open">{t("changeDays")}</button>
          </div>
          {setting && <DaysForm days={ages.days} onKeep={(days) => { setSetting(false); setOnly(null); keepDays(days); work.go({ days }) }} />}
          <div className="grid grid-cols-2 gap-2.5 @[30rem]:grid-cols-3 @[52rem]:[grid-template-columns:repeat(var(--spans),minmax(0,1fr))]" style={{ ["--spans" as string]: String(spans.length) }}>
            {spans.map((span, index) => {
              const sum = ages.total.lateAges[index]
              return (
                <button key={span.from} type="button" aria-pressed={only === index} disabled={none(sum)} onClick={() => setOnly(only === index ? null : index)} data-testid={`debts-age-${index}`}
                  className={cn("flex h-40 flex-col items-center rounded-2xl border-2 bg-muted/60 px-2 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", only === index ? "border-primary bg-card" : "border-transparent enabled:hover:border-border")}>
                  <b className={cn("whitespace-nowrap tabular-nums", none(sum) && "text-muted-foreground")}>{figure(sum)}</b>
                  <span className="my-2 flex w-full flex-1 items-end justify-center" aria-hidden><span className={cn("w-11 rounded-t-lg rounded-b-sm", none(sum) ? GREY : "bg-primary")} style={{ height: none(sum) ? 3 : `${Math.max(8, shareOf(sum, highest))}%` }} /></span>
                  <span className="text-center text-sm font-semibold leading-tight text-muted-foreground">{spanName(span)}</span>
                </button>
              )
            })}
          </div>
        </section>
      )}
      <section ref={list} className={cn(BLOCK, "scroll-mt-4")} data-testid="debts-parties">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <h2 className="text-lg font-bold leading-tight">{only === null ? t(`${side}.parties`) : only === "late" ? t(`${side}.call`) : t("lateBy", { days: spanName(spans[only]) })}</h2>
          {only !== null ? <Button variant="ghost" className={cn("min-h-9", MINUS)} onClick={() => setOnly(null)} data-testid="debts-all">{t("showAll")}</Button> : ages.parties.length > 0 && (
            <span className="flex flex-wrap gap-x-4 text-sm text-muted-foreground"><span className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-[3px]", GREY)} aria-hidden />{t("inTime")}</span><span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-primary" aria-hidden />{t("late")}</span></span>
          )}
        </div>
        {ages.parties.length === 0 ? <p className="py-6 text-center text-muted-foreground" data-testid="debts-none">{t(`${side}.none`)}</p> : (
          <ul className="divide-y">{some.map((one) => <Party key={one.id} party={one} report={report} most={most} work={work} open={report.counterpartyId === one.id} calls={only !== null} day={day} />)}</ul>
        )}
        {more}
        {ages.parties.length > 0 && !report.counterpartyId && <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">{t(`${side}.press`)}</p>}
      </section>
    </>
  )
}
/** The debt whose day has not come and the late one, as one bar. */
function Split({ total, late, of }: { total: string; late: string; /** The largest debt of the list: the bars are measured by it. */ of?: bigint }) {
  const width = of === undefined ? 100 : shareOf(total, of)
  const share = shareOf(late, total)
  return (
    <span className="flex h-3 gap-0.5" style={{ width: `${Math.max(width, 2)}%` }} aria-hidden>
      {share < 100 && <span className={cn("block h-full flex-1 rounded-full", none(total) ? "bg-muted" : GREY)} />}{share > 0 && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(share, 3)}%` }} />}
    </span>
  )
}

function Party({ party, report, most, work, open: opened, calls, day }: { party: AgeParty; report: DebtAgesReport; most: bigint; work: Work; open: boolean; calls: boolean; day: (iso: string) => string }) {
  const t = useTranslations("erpWork.debts")
  const mayPay = useMayPay()
  const paper = usePaper(report, report.today)
  const [pressed, setPressed] = useState<boolean | null>(null)
  const open = pressed ?? opened
  const { some, more } = useSome(party.documents, 20)
  const { side } = report
  const { name, phone } = report.companies[party.id] ?? { name: "", phone: "" }
  const isLate = !none(party.late)
  const said = t(isLate ? "oldest" : "until", { count: party.documents.length, day: day(isLate ? party.day : party.due) })
  const pay = `${paymentPage(side === "customer" ? "bank_in" : "bank_out")}?${new URLSearchParams({ operation: side === "customer" ? "customer_payment" : "supplier_payment", counterparty: party.id, name, ...(work.asked.organization ? { [ORGANIZATION_PARAM]: work.asked.organization } : {}) })}`
  const call = phone && <Button asChild variant="outline" className="min-h-10 rounded-full px-4 font-semibold tabular-nums"><a href={`tel:${phone.replace(/[^\d+]/g, "")}`} data-testid={`debts-phone-${party.id}`}><Phone className="size-4" aria-hidden /> {phone}</a></Button>
  return (
    <li data-testid={`debts-party-${party.id}`}>
      <button type="button" aria-expanded={open} onClick={() => setPressed(!open)} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2 rounded-xl px-1 py-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[58rem]:grid-cols-[auto_minmax(0,1.2fr)_minmax(0,1fr)_11rem_9.5rem]">
        <Badge name={name || "?"} />
        <span className="min-w-0"><b className="block break-words text-[1.05rem] leading-snug">{name || t("nobody")}</b><span className="block text-sm leading-snug text-muted-foreground">{said}</span></span>
        <span className="min-w-0 @max-[58rem]:order-last @max-[58rem]:col-span-2 @max-[58rem]:col-start-2"><Split total={party.total} late={party.late} of={most} /></span>
        <span className="@max-[58rem]:order-last @max-[58rem]:col-span-2 @max-[58rem]:col-start-2 @[58rem]:text-right">{isLate ? <Tag tone="bad">{t("lateSum", { sum: figure(party.late) })}</Tag> : <Tag tone="good">{t("inTimeTag")}</Tag>}</span>
        <b className="whitespace-nowrap text-right text-lg font-extrabold tabular-nums">{manat(party.total)}</b>
      </button>
      {calls && !open && <div className="flex flex-wrap items-center gap-2.5 pb-3 pl-16 max-sm:pl-1">{call || <span className="text-sm text-muted-foreground">{t("noPhone")}</span>}{mayPay && <Button asChild variant="outline" className="min-h-10 rounded-full px-4"><Link href={pay}>{t(`${side}.pay`)}</Link></Button>}</div>}
      {open && (
        <div className="mb-3 rounded-2xl bg-muted/60 p-3.5" data-testid={`debts-open-${party.id}`}>
          <ul className="divide-y">
            {some.map((one) => { const { href, text } = paper(one.id); return (
              <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 first:pt-0" data-testid={`debts-paper-${one.id}`}>
                <span className="min-w-0 flex-1 basis-52">{href ? <Link href={href} className={LINK}>{text}</Link> : text}<span className="block text-sm text-muted-foreground">{t("payUntil", { day: day(one.due) })}</span></span>
                {one.lateDays > 0 && <Tag tone="bad">{t("lateDays", { days: one.lateDays })}</Tag>}<b className="ml-auto whitespace-nowrap tabular-nums">{manat(one.total)}</b>
              </li>
            ) })}
          </ul>
          {more}
          <div className="mt-2 flex flex-wrap items-center gap-2.5 border-t pt-3">
            {call}
            {mayPay && <Button asChild variant="outline" className="min-h-10 rounded-full px-4"><Link href={pay} data-testid={`debts-pay-${party.id}`}>{t(`${side}.pay`)}</Link></Button>}
            <Button variant="outline" className="min-h-10 rounded-full px-4" onClick={() => work.go({ report: "turnover", on: "", counterparty: party.id })} data-testid={`debts-changed-${party.id}`}>{t("howChanged")}</Button>
            {!report.counterpartyId && <Button variant="outline" className="min-h-10 rounded-full px-4" onClick={() => work.go({ counterparty: party.id })} data-testid={`debts-only-${party.id}`}>{t("onlyThis")}</Button>}
          </div>
        </div>
      )}
    </li>
  )
}

function DaysForm({ days, onKeep }: { days: readonly number[]; onKeep: (days: number[]) => void }) {
  const t = useTranslations("erpWork.debts")
  const [text, setText] = useState(days.join(", "))
  const read = text.trim() ? readDebtDays(text) : null
  return (
    <form className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl bg-muted/60 p-3.5" onSubmit={(event) => { event.preventDefault(); if (read) onKeep(read) }} data-testid="debts-days">
      <label className="grid min-w-0 flex-1 basis-60 gap-1 text-sm font-medium">{t("days")}<input value={text} onChange={(event) => setText(event.target.value)} inputMode="numeric" aria-invalid={!read} data-testid="debts-days-field" className={cn("h-11 min-w-0 rounded-xl border bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", read ? "border-input" : "border-destructive")} /></label>
      <Button type="submit" className="min-h-11" disabled={!read} data-testid="debts-days-keep">{t("keepDays")}</Button>
      <Button type="button" variant="ghost" className="min-h-11" onClick={() => onKeep([...DEBT_DAYS])} data-testid="debts-days-usual">{t("usualDays")}</Button>
      <span className={cn("basis-full text-sm", read ? "text-muted-foreground" : "font-semibold text-red-700 dark:text-red-300")}>{t(read ? "daysHint" : "daysWrong")}</span>
    </form>
  )
}

/** How the debt changed over a period (rules T-01, T-02). A debt and an advance never make one figure. */
function Turnover({ report, work }: { report: DebtTurnoverReport; work: Work }) {
  const t = useTranslations("erpWork.debts")
  const { day } = useDays(report.today)
  const { side, total, period, parties } = report
  const { some, more } = useSome(parties, 12)
  const ahead = [total.openingAdvance, total.received, total.offset, total.closingAdvance].some((sum) => !none(sum))
  const [first, last] = [day(period.from), day(period.to)]
  return (
    <>
      <section className={cn(BLOCK, "space-y-3")} data-testid="debts-turnover">
        <h2 className="text-lg font-bold leading-tight">{t(`${side}.debtOver`)}</h2>
        <FlowLine testId="debts-flow" parts={[{ key: "openingDebt", name: t("was", { day: first }), amount: total.openingDebt }, { key: "charged", name: t(`${side}.charged`), amount: total.charged }, { key: "paid", name: t(`${side}.paid`), amount: total.paid, tone: side === "customer" ? "good" : "plain" }, { key: "closingDebt", name: t("became", { day: last }), amount: total.closingDebt, tone: "end" }]} />
        {ahead && <><h2 className="pt-2 text-lg font-bold leading-tight">{t(`${side}.aheadOver`)}</h2><FlowLine testId="debts-advance" parts={[{ key: "openingAdvance", name: t("was", { day: first }), amount: total.openingAdvance }, { key: "received", name: t(`${side}.received`), amount: total.received }, { key: "offset", name: t("offset"), amount: total.offset }, { key: "closingAdvance", name: t("became", { day: last }), amount: total.closingAdvance, tone: "end" }]} /></>}
      </section>
      <section className={BLOCK} data-testid="debts-parties">
        <h2 className="mb-1.5 text-lg font-bold leading-tight">{t(`${side}.parties`)}</h2>
        {parties.length === 0 ? <p className="py-6 text-center text-muted-foreground" data-testid="debts-none">{t("noMoves")}</p> : <ul className="divide-y">{some.map((one) => <Changed key={one.id} party={one} report={report} work={work} />)}</ul>}
        {more}
      </section>
    </>
  )
}
const FIGURES = ["openingDebt", "charged", "paid", "closingDebt"] as const
function Changed({ party, report, work }: { party: DebtPartyRow; report: DebtTurnoverReport; work: Work }) {
  const t = useTranslations("erpWork.debts")
  const paper = usePaper(report, report.today)
  const { side } = report
  const [pressed, setPressed] = useState<boolean | null>(null)
  const open = pressed ?? report.counterpartyId === party.id
  const name = report.companies[party.id]?.name ?? ""
  const label = { openingDebt: t("wasShort"), charged: t(`${side}.charged`), paid: t(`${side}.paid`), closingDebt: t("becameShort") }
  const ahead = (row: DebtFigures) => !none(row.closingAdvance) && <span className={cn("block text-sm font-semibold", side === "customer" ? GOOD : "text-muted-foreground")}>{t(`${side}.aheadNow`, { sum: figure(row.closingAdvance) })}</span>
  const figures = (row: DebtFigures) => FIGURES.map((key) => (
    <span key={key} className="min-w-0 @[58rem]:text-right"><span className="block text-xs leading-tight text-muted-foreground">{label[key]}</span><Sum amount={row[key]} className={cn("font-semibold", key === "closingDebt" && "text-lg font-extrabold", key === "paid" && !none(row.paid) && side === "customer" && GOOD)} /></span>
  ))
  const GRID = "grid grid-cols-2 gap-x-4 gap-y-1.5 @[34rem]:grid-cols-4"
  return (
    <li data-testid={`debts-changed-of-${party.id}`}>
      <button type="button" aria-expanded={open} onClick={() => setPressed(!open)} className="grid w-full items-center gap-x-4 gap-y-2 rounded-xl px-1 py-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[58rem]:grid-cols-[minmax(0,1fr)_minmax(0,38rem)_auto]">
        <span className="flex min-w-0 items-center gap-3.5"><Badge name={name || "?"} /><span className="min-w-0"><b className="block break-words text-[1.05rem] leading-snug">{name || t("nobody")}</b>{ahead(party)}</span></span>
        <span className={GRID}>{figures(party)}</span>
        <ChevronDown className={cn("size-5 text-muted-foreground transition-transform @max-[58rem]:hidden", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="mb-3 space-y-3 rounded-2xl bg-muted/60 p-3.5" data-testid={`debts-open-${party.id}`}>
          {party.contracts.map((contract) => (
            <div key={contract.id}>
              <b className="mb-1 block text-sm text-muted-foreground">{report.contracts[contract.id] === WITHOUT_CONTRACT ? t("withoutContract") : report.contracts[contract.id]}</b>
              <ul className="divide-y">
                {contract.documents.map((one) => { const { href, text } = paper(one.id); return (
                  <li key={one.id} className="grid items-center gap-x-4 gap-y-1.5 py-2.5 @[58rem]:grid-cols-[minmax(0,1fr)_minmax(0,38rem)]"><span className="min-w-0">{href ? <Link href={href} className={LINK}>{text}</Link> : text}{ahead(one)}</span><span className={GRID}>{figures(one)}</span></li>
                ) })}
              </ul>
            </div>
          ))}
          {!report.counterpartyId && <Button variant="outline" className="min-h-10 rounded-full px-4" onClick={() => work.go({ counterparty: party.id })} data-testid={`debts-only-${party.id}`}>{t("onlyThis")}</Button>}
        </div>
      )}
    </li>
  )
}

// The table

const FIELD = "h-9 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
function DebtTable({ work, looks }: { work: Work; looks: ReactNode }) {
  const t = useTranslations("erpReports")
  const locale = useLocale()
  const { asked, formed } = work
  const [changed, setChanged] = useState<{ of: DebtAsked; draft: DebtAsked; days: string } | null>(null)
  const { draft, days } = changed?.of === asked ? changed : { draft: asked, days: asked.days.join(", ") }
  const change = (patch: Partial<DebtAsked>, text = days) => setChanged({ of: asked, draft: { ...draft, ...patch }, days: text })
  const read = readDebtDays(days)
  const over = draft.report === "turnover"
  const answer = formed?.answer
  const words = t as unknown as Words
  const sheet = useMemo(() => (answer?.turnover ? debtTurnoverSheet(answer.turnover, formed!.asked.depth, words, locale) : answer?.ages ? debtAgesSheet(answer.ages, formed!.asked.depth, words) : null), [answer, formed, locale, words])
  const ready = Boolean(read) && (!over || !draft.from === !draft.to && draft.from <= draft.to)
  const figureOf = (row: DebtSheetRow, text: string) => (row.open && "counterparty" in row.open && !formed!.asked.counterparty && text
    ? <Link href={`${DEBTS_PAGE}?${debtQuery({ ...formed!.asked, counterparty: row.open.counterparty, depth: "document" })}`} className="-mx-1 rounded px-1 hover:bg-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="report-figure">{text}</Link> : text)
  return (
    <ReportFrame title={t(`debts.names.${draft.side}${over ? "" : "Ages"}`)} back={{ href: REPORTS_PAGE, label: t("allReports") }} looks={looks}
      period={(
        <>
          <select value={`${draft.side}|${draft.report}`} onChange={(event) => { const [side, report] = event.target.value.split("|"); change({ side: side as DebtSide, report: report as DebtAsked["report"], counterparty: "" }) }} aria-label={t("debts.report")} className={cn(FIELD, "max-w-full font-medium")} data-testid="report-which">
            {(["customer", "supplier"] as const).flatMap((side) => (["turnover", "ages"] as const).map((one) => <option key={`${side}|${one}`} value={`${side}|${one}`}>{t(`debts.names.${side}${one === "ages" ? "Ages" : ""}`)}</option>))}
          </select>
          {over ? <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label={t("period")}><ReportDay id="report-from" label={t("period")} value={draft.from} onChange={(from) => change({ from })} /><ReportDay id="report-to" label="–" value={draft.to} onChange={(to) => change({ to })} /></span> : <ReportDay id="report-on" label={t("debts.on")} value={draft.on} onChange={(on) => change({ on })} />}
          <label className="inline-flex items-center gap-2 text-sm font-medium">{t("settings.organization")}
            <select value={draft.organization} onChange={(event) => change({ organization: event.target.value })} className={cn(FIELD, "min-w-44")} data-testid="report-organization"><option value="">{t("settings.allOrganizations")}</option>{answer?.organizations.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
          </label>
        </>
      )}
      settings={(
        <>
          <label className="inline-flex items-center gap-2 text-sm font-medium">{t("debts.depth")}
            <select value={draft.depth} onChange={(event) => change({ depth: event.target.value as DebtAsked["depth"] })} className={FIELD} data-testid="report-depth">{DEBT_DEPTHS.filter((one) => over || one !== "contract").map((one) => <option key={one} value={one}>{t(`debts.depths.${one}`)}</option>)}</select>
          </label>
          {!over && <label className="inline-flex items-center gap-2 text-sm font-medium">{t("debts.days")}<input value={days} onChange={(event) => change({ days: readDebtDays(event.target.value) ?? draft.days }, event.target.value)} aria-invalid={!read} className={cn(FIELD, "w-52 tabular-nums", !read && "border-destructive")} data-testid="report-days" /></label>}
          {draft.counterparty && <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => change({ counterparty: "" })} data-testid="report-all-parties">{t("debts.allParties")}</Button>}
        </>
      )}
      ready={ready} sheet={sheet} stale={Boolean(formed && debtQuery(draft) !== debtQuery(formed.asked))} busy={work.busy} failed={work.failed} onForm={() => { if (!over) keepDays(draft.days); work.go(draft) }}
      fileHref={formed ? `/api/v1/accounting/reports/debts/export?${debtQuery(formed.asked)}` : null} figure={figureOf} />
  )
}

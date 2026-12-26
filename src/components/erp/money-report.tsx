"use client"

/**
 * «Куда ушли деньги?» (ERP card 037, rules T-05–T-07; the owner's pictures docs/mockups/erp-debts-cash): what there was, what came and
 * went by articles, what is left and where it lies. Money that only changed its place between our own accounts is told apart: it
 * neither came nor went. «Таблица» is the program's two reports.
 */
import { useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useAskedReport, type AskedReport } from "@/components/erp/asked-report"
import { Bar, FlowLine, GOOD, GREEN, largest, LedgerPage, LINK, monthText, none, ORANGE, OrganizationSelect, PeriodPills, Refused, shareOf, useSome, Waiting } from "@/components/erp/ledger-parts"
import { REPORTS_PAGE } from "@/components/erp/ledger-state"
import { isBelow, MINUS } from "@/components/erp/operation-parts"
import { figure, manat } from "@/components/erp/payment-parts"
import { ReportDay, ReportFrame } from "@/components/erp/report-frame"
import { BLOCK, LookSwitch, Picture, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { bankAccountLabel, shortAccount } from "@/lib/erp/bank-accounts"
import { CASH_PLACE, withoutInside, type MoneyItem, type MoneyPlace, type MoneyWay } from "@/lib/erp/cash-reports"
import type { MoneyFlowReport, MoneyStandingReport } from "@/lib/erp/cash-reports-store"
import { moneyFlowSheet, moneyStandingSheet, type DebtSheetRow } from "@/lib/erp/debt-sheets"
import { BOOK_PAGES } from "@/lib/erp/documents"
import { moneyAsked, moneyQuery, type MoneyAsked } from "@/lib/erp/money-report-request"
import type { Words } from "@/lib/erp/report-sheet"
import { cn } from "@/lib/utils"

interface Answer { flow?: MoneyFlowReport; standing?: MoneyStandingReport; organizations: { id: string; name: string }[] }
type Work = AskedReport<MoneyAsked, Answer>
export const MONEY_PAGE = `${REPORTS_PAGE}/money`
const opened = (asked: MoneyAsked, answer: Answer): MoneyAsked => (answer.flow ? { ...asked, ...answer.flow.period } : { ...asked, on: answer.standing?.on ?? "" })

export function MoneyReportPage() {
  const [look, setLook] = useLook()
  const work = useAskedReport<MoneyAsked, Answer>({ path: "/reports/money", read: moneyAsked, write: moneyQuery, opened, waits: look !== "simple" })
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  return look === "sheet" ? <MoneyTable work={work} looks={looks} /> : <MoneySimple work={work} looks={looks} />
}

function MoneySimple({ work, looks }: { work: Work; looks: ReactNode }) {
  const t = useTranslations("erpWork.moneyFlow")
  const locale = useLocale()
  const { asked, formed, busy, failed, go } = work
  const [report, standing] = [formed?.answer.flow, formed?.answer.standing]
  const { day } = useDays(report?.today ?? standing?.today)
  // The table's «Остатки» has no period: the simple look tells the month of that day.
  const wrong = asked.report === "standing"
  const now = Boolean(report && report.period.to >= report.today)
  // Of all the places together, a transfer between them is neither income nor expense.
  const flow = report && (report.place ? report.flow : withoutInside(report.flow))
  const moved = report && !report.place && /[1-9]/.test(report.flow.inside) ? report.flow.inside : ""
  return (
    <LedgerPage picture="bank" from="accounting" title={t("title")} text={report ? monthText(report.period, locale) : ""} guide="moneyFlow" looks={looks} busy={busy} testId="money-flow"
      controls={(
        <div className="space-y-4">
          {report && (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <PeriodPills today={report.today} value={report.period} onPick={(period) => go({ ...period, article: null })} />
              <OrganizationSelect organizations={formed!.answer.organizations} value={asked.organization} onPick={(organization) => go({ organization, place: "" })} />
            </div>
          )}
          {flow && report && <FlowLine testId="money-line" parts={[{ key: "opening", name: t("was", { day: day(report.period.from) }), amount: flow.opening }, { key: "came", name: t("came"), amount: flow.came, tone: "good" }, { key: "went", name: t("went"), amount: flow.went, tone: "hot" }, { key: "closing", name: now ? t("isNow") : t("leftOn", { day: day(report.period.to) }), amount: flow.closing, tone: "end" }]} />}
          {moved && <p className="text-sm text-muted-foreground" data-testid="money-inside">{t("inside", { sum: figure(moved) })}</p>}
        </div>
      )}>
      {failed && <Refused text={failed} />}
      {wrong ? <Button className="min-h-11" onClick={() => go({ report: "flow", on: "", from: "", to: "" })}>{t("title")}</Button> : !report || !flow ? !failed && <Waiting /> : (
        <>
          {report.place && <Told text={report.place === CASH_PLACE ? t("cash") : report.placeName} onAll={() => go({ place: "", article: null })} />}
          {report.article ? <OneArticle report={report} item={flow.items[0]} onAll={() => go({ article: null })} /> : (
            <div className="grid items-start gap-4 @[52rem]:grid-cols-2">
              {(["in", "out"] as const).map((way) => <Articles key={way} way={way} report={report} items={flow.items.filter((one) => one.way === way)} total={way === "in" ? flow.came : flow.went} onPick={(article) => go({ article })} />)}
            </div>
          )}
          {standing && <Places standing={standing} chosen={report.place} onChoose={(place) => go({ place: place === report.place ? "" : place, article: null })} />}
        </>
      )}
    </LedgerPage>
  )
}
function Told({ text, onAll }: { text: string; onAll: () => void }) {
  const t = useTranslations("erpWork.moneyFlow")
  return <div className={cn(BLOCK, "flex flex-wrap items-center gap-x-4 gap-y-2 border-2 border-primary/40")} data-testid="money-told"><span className="min-w-0 flex-1 basis-60">{t("told")} <b className="break-words">{text}</b></span><Button variant="outline" className="min-h-10" onClick={onAll} data-testid="money-told-all">{t("tellAll")}</Button></div>
}

/** «Откуда пришли», «Куда ушли»: the articles, the largest first; a press tells the documents of one. */
function Articles({ way, report, items, total, onPick }: { way: MoneyWay; report: MoneyFlowReport; items: readonly MoneyItem[]; total: string; onPick: (article: { way: MoneyWay; id: string }) => void }) {
  const t = useTranslations("erpWork.moneyFlow")
  const { some, more } = useSome(items, 8)
  const most = largest(items.map((one) => one.amount))
  return (
    <section className={BLOCK} data-testid={`money-${way}`}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h2 className="text-lg font-bold leading-tight">{t(way === "in" ? "fromWhere" : "toWhere")}</h2><b className={cn("whitespace-nowrap tabular-nums", way === "in" && GOOD)}>{none(total) ? "" : way === "in" ? "+" : "−"}{figure(total)}</b></div>
      {items.length === 0 ? <p className="py-4 text-muted-foreground">{t(way === "in" ? "nothingCame" : "nothingWent")}</p> : (
        <ul>
          {some.map((one) => (
            <li key={`${one.id}|${one.inside}`}>
              <button type="button" onClick={() => onPick({ way, id: one.id })} data-testid={`money-${way}-${one.id || "none"}`} className="block w-full rounded-xl px-2 py-2.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="mb-1.5 flex items-baseline justify-between gap-4"><span className="min-w-0 break-words font-medium leading-snug">{report.articles[one.id]?.name || t("noArticle")}</span><b className={cn("whitespace-nowrap tabular-nums", isBelow(one.amount) && MINUS)}>{figure(one.amount)}</b></span>
                <Bar share={shareOf(one.amount, most)} colour={way === "in" ? GREEN : ORANGE} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {more}
    </section>
  )
}

/** The same report told of one article (rule T-07): what its sum is made of. */
function OneArticle({ report, item, onAll }: { report: MoneyFlowReport; item: MoneyItem | undefined; onAll: () => void }) {
  const t = useTranslations("erpWork.moneyFlow")
  const kinds = useTranslations("erpReports.kinds")
  const { day } = useDays(report.today)
  const documents = item?.documents ?? []
  const { some, more } = useSome(documents, 20)
  const way = report.article!.way
  return (
    <section className={BLOCK} data-testid="money-article">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="min-w-0 flex-1 basis-60 break-words text-lg font-bold leading-tight">{report.articles[report.article!.id]?.name || t("noArticle")}</h2>
        <b className={cn("whitespace-nowrap text-xl font-extrabold tabular-nums", way === "in" && GOOD)}>{way === "in" ? "+" : "−"}{manat(item?.amount ?? "0")}</b>
        <Button variant="outline" className="min-h-10" onClick={onAll} data-testid="money-article-all">{t("allArticles")}</Button>
      </div>
      {documents.length === 0 ? <p className="py-4 text-muted-foreground">{t("noDocuments")}</p> : (
        <ul className="divide-y">
          {some.map((one) => { const paper = report.papers[one.id]; return (
            <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5" data-testid={`money-paper-${one.id}`}>
              <span className="min-w-0 flex-1 basis-52">{paper ? <Link href={`${BOOK_PAGES[paper.kind]}/${paper.id}`} className={LINK}>{paper.party || kinds(paper.kind)}</Link> : "—"}{paper && <span className="block text-sm text-muted-foreground">{[day(paper.date), paper.party && kinds(paper.kind), `№ ${paper.number}`].filter(Boolean).join(" · ")}</span>}</span>
              <b className={cn("ml-auto whitespace-nowrap tabular-nums", isBelow(one.amount) && MINUS)}>{manat(one.amount)}</b>
            </li>
          ) })}
        </ul>
      )}
      {more}
    </section>
  )
}

/** «Где лежат деньги»: each cash desk and account; a press tells the report of it alone. */
function Places({ standing, chosen, onChoose }: { standing: MoneyStandingReport; chosen: string; onChoose: (place: string) => void }) {
  const t = useTranslations("erpWork.moneyFlow")
  const { day } = useDays(standing.today, true)
  const cashOf = standing.cash.length > 1
  // An account that is empty is told of only when nothing else is there to tell of.
  const all = [...standing.cash, ...standing.bank]
  const held = all.filter((one) => /[1-9]/.test(one.amount))
  const { some, more } = useSome(held.length ? held : all, 12)
  if (!all.length) return null
  const tile = (one: MoneyPlace) => {
    const place = one.accountId || CASH_PLACE
    return (
      <button key={`${one.legalEntityId}|${one.accountId}`} type="button" aria-pressed={chosen === place} onClick={() => onChoose(place)} data-testid={`money-place-${place}`}
        className={cn("flex min-h-20 items-center gap-3.5 rounded-2xl border-2 bg-muted/60 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen === place ? "border-primary bg-card" : "border-transparent hover:border-border")}>
        <Picture name={one.accountId ? "bank" : "cash"} from="accounting" />
        <span className="min-w-0"><b className={cn("block whitespace-nowrap text-xl font-extrabold leading-tight tabular-nums", isBelow(one.amount) && MINUS)}>{manat(one.amount)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{one.accountId ? `${one.name} ${shortAccount(one.number)}` : cashOf ? `${t("cash")}, ${one.name}` : t("cash")}</span></span>
      </button>
    )
  }
  return (
    <section className={BLOCK} data-testid="money-places">
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h2 className="text-lg font-bold leading-tight">{t("whereIsIt")}</h2><span className="text-sm text-muted-foreground">{standing.on >= standing.today ? t("now") : t("evening", { day: day(standing.on) })}</span></div>
      <div className="grid gap-2.5 @[34rem]:grid-cols-2 @[58rem]:grid-cols-3">{some.map(tile)}</div>
      {more}
    </section>
  )
}

// The table

const FIELD = "h-9 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
function MoneyTable({ work, looks }: { work: Work; looks: ReactNode }) {
  const t = useTranslations("erpReports")
  const locale = useLocale()
  const { asked, formed } = work
  const [changed, setChanged] = useState<{ of: MoneyAsked; draft: MoneyAsked } | null>(null)
  const draft = changed?.of === asked ? changed.draft : asked
  const change = (patch: Partial<MoneyAsked>) => setChanged({ of: asked, draft: { ...draft, ...patch } })
  const flowing = draft.report === "flow"
  const answer = formed?.answer
  const words = t as unknown as Words
  const sheet = useMemo(() => (answer?.flow ? moneyFlowSheet(answer.flow, words, locale) : answer?.standing ? moneyStandingSheet(answer.standing, words) : null), [answer, locale, words])
  const places = answer?.standing ? [...answer.standing.cash.slice(0, 1).map(() => ({ id: CASH_PLACE, name: t("debts.money.cash") })), ...answer.standing.bank.map((one) => ({ id: one.accountId, name: bankAccountLabel({ accountNumber: one.number, bankName: one.name }) }))] : []
  /** The day of «Остатки» becomes the last day of the month of «Анализ движений», told of the place that was pressed. */
  const leads = (row: DebtSheetRow): MoneyAsked | null => {
    const of = formed!.asked
    if (row.open && "article" in row.open) return of.article ? null : { ...of, article: { way: row.open.way, id: row.open.article } }
    if (row.open && "place" in row.open) { const day = answer!.standing!.on; return { ...of, report: "flow", from: `${day.slice(0, 7)}-01`, to: day, on: "", place: row.open.place } }
    return null
  }
  const figureOf = (row: DebtSheetRow, text: string) => { const next = leads(row); return next ? <Link href={`${MONEY_PAGE}?${moneyQuery(next)}`} className="-mx-1 rounded px-1 hover:bg-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="report-figure">{text}</Link> : text }
  return (
    <ReportFrame title={t(`debts.names.${draft.report}`)} back={{ href: REPORTS_PAGE, label: t("allReports") }} looks={looks}
      period={(
        <>
          <select value={draft.report} onChange={(event) => change({ report: event.target.value as MoneyAsked["report"], article: null })} aria-label={t("debts.report")} className={cn(FIELD, "max-w-full font-medium")} data-testid="report-which">{(["standing", "flow"] as const).map((one) => <option key={one} value={one}>{t(`debts.names.${one}`)}</option>)}</select>
          {flowing ? <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label={t("period")}><ReportDay id="report-from" label={t("period")} value={draft.from} onChange={(from) => change({ from })} /><ReportDay id="report-to" label="–" value={draft.to} onChange={(to) => change({ to })} /></span> : <ReportDay id="report-on" label={t("debts.on")} value={draft.on} onChange={(on) => change({ on })} />}
          <label className="inline-flex items-center gap-2 text-sm font-medium">{t("settings.organization")}
            <select value={draft.organization} onChange={(event) => change({ organization: event.target.value, place: "" })} className={cn(FIELD, "min-w-44")} data-testid="report-organization"><option value="">{t("settings.allOrganizations")}</option>{answer?.organizations.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
          </label>
        </>
      )}
      settings={flowing ? (
        <>
          <label className="inline-flex items-center gap-2 text-sm font-medium">{t("debts.money.place")}<select value={draft.place} onChange={(event) => change({ place: event.target.value })} className={cn(FIELD, "min-w-44 max-w-full")} data-testid="report-place"><option value="">{t("debts.money.all")}</option>{places.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>
          {draft.article && <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => change({ article: null })} data-testid="report-all-articles">{t("debts.money.allArticles")}</Button>}
        </>
      ) : undefined}
      ready={!flowing || !draft.from === !draft.to && draft.from <= draft.to} sheet={sheet} stale={Boolean(formed && moneyQuery(draft) !== moneyQuery(formed.asked))} busy={work.busy} failed={work.failed} onForm={() => work.go(draft)}
      fileHref={formed ? `/api/v1/accounting/reports/money/export?${moneyQuery(formed.asked)}` : null} figure={figureOf} />
  )
}

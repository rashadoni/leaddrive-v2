"use client"

/**
 * The simple look of the accountant's reports (ERP card 028; the owner's pictures docs/mockups/erp-reports): «Что сейчас на
 * счетах», «Из чего состоит счёт», «Откуда пришло и куда ушло», «Всё про одного». The same answer as the program's sheet, told
 * in plain words; a sum opens what it is made of. «Счёт день за днём» is in ledger-days.tsx.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronRight, Search } from "lucide-react"
import {
  AccountOfReport, Bar, BLUE, Code, DrillMenu, drillAt, flowOf, GOOD, GREEN, LedgerActions, LedgerPage, less, LINK, none, ORANGE, OrganizationPick, PeriodPills, Refused, REPORT_PICTURES, shareOf, sideOf, Sum, Told, useAccountName,
  useSome, useWhoWhen, Waiting, type DrillAt, type Flow, type Side,
} from "@/components/erp/ledger-parts"
import { PinnedNote } from "@/components/erp/change-ban"
import { drillLinks, pinnedOf, useLedgerWords, type LedgerWork } from "@/components/erp/ledger-state"
import { isBelow, MINUS, negative, signed } from "@/components/erp/operation-parts"
import { Badge, BLOCK, Picture, Pill, PlacesBar, PlacesLegend, Tag, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { areaOf } from "@/lib/erp/chart"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { aboutKinds, usualGroup, type AnalysisRow, type ReportRow } from "@/lib/erp/ledger-reports"
import { drillOf, subjectText } from "@/lib/erp/ledger-sheet"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

export interface SimpleReport { work: LedgerWork; looks?: ReactNode }

/** The head of every report: what of, the period, the organization; under it — the answer, or why there is none. */
export function SimpleFrame({ work, looks, title, controls, children }: SimpleReport & { title: ReactNode; controls?: ReactNode; children: ReactNode }) {
  const when = useWhoWhen(work)
  const { report, start, draft, formed, failed } = work
  const picture = REPORT_PICTURES[report]
  return (
    <LedgerPage
      picture={picture} title={title} text={when} guide={GUIDE_OF[report]} looks={looks} busy={work.busy && formed !== null} testId={`ledger-${report}`}
      controls={start && draft && <div className="flex flex-wrap items-start gap-3">{controls}<PeriodPills today={start.today} value={draft} onPick={(period) => work.form(period)} /><OrganizationPick work={work} /></div>}
    >
      {failed && <Refused text={failed} />}
      <Told work={work} />
      {start && formed && <PinnedNote until={pinnedOf(start, formed.asked.organization)} from={formed.asked.from} to={formed.asked.to} today={start.today} />}
      {formed ? children : !failed && <Waiting />}
      <LedgerActions work={work} />
    </LedgerPage>
  )
}
const GUIDE_OF = { balance: "ledgerBalance", account: "ledgerAccount", card: "ledgerCard", analysis: "ledgerAnalysis", subkonto: "ledgerOne" } as const

/** A press on a sum: the menu of what it is made of. */
function useDrill(work: LedgerWork) {
  const [at, setAt] = useState<DrillAt | null>(null)
  const close = useCallback(() => setAt(null), [])
  return { open: setAt, menu: at && work.formed && <DrillMenu at={at} from={work.formed.asked} report={work.report} plain accounts={work.chart} onClose={close} /> }
}
const pieces = (quantity: string, unit: string) => `${plainQuantity(quantity).replace("-", "−")}${unit ? ` ${unit}` : ""}`
const isWholeMonth = (from: string, to: string) => from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01") && new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).getUTCDate() === 1
export const spanOf = ({ from, to }: { from: string; to: string }) => (isWholeMonth(from, to) ? "month" : "period")

// «Что сейчас на счетах»

const rowsOf = (rows: readonly ReportRow[]): ReportRow[] => rows.flatMap((row) => [row, ...rowsOf(row.children)])
const codeOf = (row: ReportRow) => (row.subject.type === "account" ? row.subject.code : "")
const accountsUnder = (row: ReportRow) => row.children.filter((one) => one.subject.type === "account")
/** The accounts that stand at the end of a section: what the entries are written on. */
const endsOf = (row: ReportRow): ReportRow[] => { const under = accountsUnder(row); return under.length ? under.flatMap(endsOf) : [row] }
const COLUMNS = "@[52rem]:grid-cols-[minmax(0,1fr)_8.5rem_8.5rem_8.5rem_9rem] @[72rem]:grid-cols-[minmax(0,1fr)_14rem_8.5rem_8.5rem_8.5rem_9rem]"
const FOUR = ["open", "up", "down", "close"] as const
const WIDGETS: readonly { key: "cash" | "goods" | "owed" | "owe"; code: string; side: Side; picture: string; from: PictureFolder }[] = [
  { key: "cash", code: "22", side: 1, picture: "pay", from: "kabinet" }, { key: "goods", code: "20", side: 1, picture: "stock", from: "warehouse" },
  { key: "owed", code: "21", side: 1, picture: "party", from: "warehouse" }, { key: "owe", code: "5", side: -1, picture: "settlement", from: "documents" },
]
const NOTHING: Flow = { open: "0.00", up: "0.00", down: "0.00", close: "0.00" }

export function BalanceSimple({ work, looks }: SimpleReport) {
  const t = useTranslations("erpWork.ledger")
  const nameOf = useAccountName()
  const drill = useDrill(work)
  const [open, setOpen] = useState<readonly string[]>(["2", "5"])
  const table = work.formed?.data.table
  const rows = useMemo(() => (table?.rows ?? []).filter((row) => row.subject.type === "account"), [table])
  const all = useMemo(() => rowsOf(rows), [rows])
  const even = !table || toUnits(table.total.money.debit || "0", SCALE.money) === toUnits(table.total.money.credit || "0", SCALE.money)
  const span = work.formed ? spanOf(work.formed.asked) : "month"
  const figure = (row: ReportRow, amount: string, key: string, strong = false) => (
    <button key={key} type="button" aria-haspopup="menu" onClick={(event) => drill.open(drillAt(drillOf({ account: "", filters: [] }, row.subject), event.currentTarget))} data-testid={`figure-${codeOf(row)}-${key}`}
      className={cn("justify-self-end rounded-md px-1.5 py-0.5 text-right hover:bg-primary/10 hover:outline-2 hover:outline-primary focus-visible:outline-2 focus-visible:outline-primary @max-[52rem]:hidden", strong && "font-extrabold")}><Sum amount={amount} /></button>
  )
  return (
    <SimpleFrame work={work} looks={looks} title={t("titles.balance")}>
      {rows.length === 0 ? <Nothing /> : (
        <>
          <div className="grid grid-cols-2 gap-3 @[30rem]:gap-4 @[64rem]:grid-cols-4" data-testid="ledger-widgets">
            {WIDGETS.map(({ key, code, side, picture, from }) => {
              const row = all.find((one) => codeOf(one) === code)
              const flow = row ? flowOf(row.money, side) : NOTHING
              const change = less(flow.close, flow.open)
              const up = !change.startsWith("-")
              return (
                <section key={key} className={cn(BLOCK, "flex min-w-0 flex-col gap-2 max-sm:p-3.5")} data-testid={`widget-${key}`}>
                  <span className="flex items-center gap-3 max-sm:gap-2"><Picture name={picture} from={from} size="sm" /><span className="min-w-0 leading-snug text-muted-foreground">{t(`widgets.${key}`)}</span></span>
                  <b className="whitespace-nowrap text-xl font-extrabold leading-none tabular-nums sm:text-[1.7rem]"><Sum amount={flow.close} className="font-extrabold text-inherit" /> ₼</b>
                  {none(change) ? <span className="text-sm text-muted-foreground">{t(`same.${span}`)}</span> : (
                    <span className={cn("inline-flex items-center gap-1 text-sm font-semibold", (key === "owe") !== up ? GOOD : MINUS)}>{up ? <ArrowUp className="size-4 shrink-0" aria-label={t("wentUp")} /> : <ArrowDown className="size-4 shrink-0" aria-label={t("wentDown")} />}{t(`changed.${span}`, { sum: signed(up ? change : negative(change)) })}</span>
                  )}
                </section>
              )
            })}
          </div>
          <section className={cn(BLOCK, "@container")} data-testid="ledger-sections">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-extrabold">{t("allAccounts")}</h2>
              {even ? <Tag tone="good" testId="ledger-even"><Check className="size-4" aria-hidden /> {t("even")}</Tag>
                : <Link href="/accounting/not-reflected" className={cn(LINK, "text-sm")} data-testid="ledger-uneven">{t("uneven")}</Link>}
            </div>
            <div className={cn("hidden gap-x-3 px-3 pb-2 text-sm font-semibold text-muted-foreground @[52rem]:grid", COLUMNS)}><span>{t("accountColumn")}</span><span className="hidden @[72rem]:block" />{FOUR.map((key) => <span key={key} className="text-right">{t(`flow.${key}`)}</span>)}</div>
            <div className="grid gap-2.5">
              {rows.map((row) => {
                const code = codeOf(row), side = sideOf(row.kind, row.money), total = flowOf(row.money, side)
                const ends = endsOf(row).filter((one) => one !== row), on = ends.length > 0 && open.includes(code)
                const subject = row.subject as Extract<ReportRow["subject"], { type: "account" }>
                return (
                  <div key={row.key} className="rounded-2xl bg-muted/60 p-1.5" data-testid={`section-${code}`}>
                    <button type="button" aria-expanded={on} disabled={!ends.length} onClick={() => setOpen(on ? open.filter((one) => one !== code) : [...open, code])} data-testid={`section-${code}-open`}
                      className={cn("grid w-full items-center gap-x-3 gap-y-1 rounded-xl p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", COLUMNS)}>
                      <span className="flex items-center gap-2.5"><ChevronRight className={cn("size-5 shrink-0 text-muted-foreground transition-transform", on && "rotate-90", !ends.length && "invisible")} aria-hidden /><Code>{code}</Code><b className="min-w-0 text-[1.05rem] leading-snug">{nameOf(code, subject.name)}</b></span>
                      <span className="hidden @[72rem]:block" />
                      {FOUR.map((key) => <span key={key} className={cn("text-right font-bold @max-[52rem]:hidden", key === "close" && "text-lg font-extrabold")}><Sum amount={total[key]} /></span>)}
                      <b className="pl-8 text-lg font-extrabold tabular-nums @[52rem]:hidden"><Sum amount={total.close} /> ₼</b>
                    </button>
                    {on && (
                      <div className="rounded-xl bg-card">
                        {ends.map((one) => {
                          const own = one.subject as Extract<ReportRow["subject"], { type: "account" }>, flow = flowOf(one.money, side)
                          return (
                            <div key={one.key} className={cn("grid items-center gap-x-3 gap-y-1 border-b px-2 py-2.5 last:border-b-0", COLUMNS)} data-testid={`account-${own.code}`}>
                              <button type="button" aria-haspopup="menu" title={own.name || undefined} onClick={(event) => drill.open(drillAt(drillOf({ account: "", filters: [] }, own), event.currentTarget))} data-testid={`account-${own.code}-open`}
                                className="flex items-center gap-2.5 rounded-lg pl-1.5 text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Code>{own.code}</Code><span className="min-w-0 font-semibold leading-snug">{nameOf(own.code, own.name)}</span></button>
                              <span className="hidden @[72rem]:block"><Bar share={shareOf(flow.close, total.close)} colour={side === 1 ? BLUE : ORANGE} /></span>
                              {FOUR.map((key) => figure(one, flow[key], key, key === "close"))}
                              <span className="flex items-baseline justify-between gap-3 pl-1.5 text-sm text-muted-foreground @[52rem]:hidden"><span>{t("was", { sum: signed(flow.open) })}</span><b className="text-base font-extrabold text-foreground"><Sum amount={flow.close} /> ₼</b></span>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        </>
      )}
      {drill.menu}
    </SimpleFrame>
  )
}
export function Nothing({ children }: { children?: ReactNode }) {
  const t = useTranslations("erpWork.ledger")
  return <section className={cn(BLOCK, "py-10 text-center text-muted-foreground")} data-testid="ledger-nothing">{children ?? t("nothing")}</section>
}

// «Из чего состоит счёт»

const PILLED = ["items", "batches", "counterparties", "contracts"] as const
const PARTS = "@[46rem]:grid-cols-[minmax(0,1fr)_7.5rem_7.5rem_7.5rem_8rem]"

export function AccountSimple({ work, looks }: SimpleReport) {
  const t = useTranslations("erpWork.ledger")
  const { words } = useLedgerWords()
  const nameOf = useAccountName()
  const asked = work.formed?.asked
  const row = work.formed?.data.table?.rows[0] ?? null
  const account = asked?.settings.account ?? ""
  const kinds = account ? aboutKinds(work.chart, account) : []
  const parted = row ? accountsUnder(row).length > 0 : false
  const group = asked ? (asked.settings.group ?? usualGroup(work.chart, "account", account))[0] : undefined
  const list = useSome(row?.children ?? [], 30)
  const side = row ? sideOf(row.kind, row.money) : 1
  const total = row ? flowOf(row.money, side) : NOTHING
  const count = row?.pieces ? flowOf(row.pieces, side, SCALE.quantity) : null
  const change = less(total.close, total.open)
  const top = [...(row?.children ?? [])].map((one) => ({ one, close: flowOf(one.money, side).close })).filter(({ close }) => !none(close) && !isBelow(close)).sort((a, b) => (toUnits(b.close, SCALE.money) > toUnits(a.close, SCALE.money) ? 1 : -1)).slice(0, 4)
  const said = (one: ReportRow) => (one.subject.type === "account" ? nameOf(one.subject.code, one.subject.name) : subjectText(one.subject, words))
  const kindName = (kind: string) => ((PILLED as readonly string[]).includes(kind) ? t(`by.${kind as (typeof PILLED)[number]}`) : words.about(kind))
  const area = areaOf(account)
  const stands = t(`stands.${area === "goods" ? "goods" : area === "money" ? "money" : area === "settlements" ? (side === 1 ? "owed" : "owe") : "other"}`)
  const span = asked ? spanOf(asked) : "month"
  /** What came and went is said of goods and money; of a debt — that it grew and fell. */
  const moves = side === 1 ? "came" : "grew"
  const dayByDay = (one: ReportRow) => drillLinks("account", asked!, drillOf({ account, filters: asked!.settings.filters }, one.subject), true).find((link) => link.report === (one.subject.type === "account" ? "account" : "card"))?.href ?? "#"
  const two = (money: string, quantity: string | null, unit: string, strong = false) => (
    <span className="text-right @max-[46rem]:hidden"><Sum amount={money} className={cn("block", strong ? "text-lg font-extrabold" : "font-semibold")} />{quantity !== null && <span className="block text-sm tabular-nums text-muted-foreground">{none(quantity) ? "—" : pieces(quantity, unit)}</span>}</span>
  )
  return (
    <SimpleFrame work={work} looks={looks} title={t("titles.account")} controls={<AccountOfReport work={work} />}>
      {!row ? <Nothing /> : (
        <>
          <div className="grid gap-4 @[44rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
            <section className={BLOCK} data-testid="account-stands"><span className="text-muted-foreground">{stands}</span><b className="mt-1 block text-[1.7rem] font-extrabold leading-tight"><Sum amount={total.close} className="font-extrabold" /> ₼</b>{count && row.unit && <span className="text-muted-foreground">{pieces(count.close, row.unit)}</span>}</section>
            <section className={BLOCK} data-testid="account-changed"><span className="text-muted-foreground">{t(`over.${span}`)}</span><b className={cn("mt-1 block text-[1.7rem] font-extrabold leading-tight tabular-nums", !none(change) && (change.startsWith("-") === (side === 1) ? MINUS : side === 1 && GOOD))}>{none(change) || change.startsWith("-") ? "" : "+"}{signed(change)} ₼</b><span className="text-muted-foreground">{t(`${moves}.${none(change) ? "same" : change.startsWith("-") ? "less" : "more"}`)}</span></section>
            {top.length > 1 && (
              <section className={cn(BLOCK, "@max-[44rem]:col-span-full")} data-testid="account-largest">
                <span className="mb-3 block text-muted-foreground">{t(area === "goods" ? "mostMoney" : "largest")}</span>
                <PlacesBar places={top.map(({ one, close }) => ({ id: one.key, amount: Number(close) }))} />
                <span className="mt-2 block"><PlacesLegend places={top.map(({ one, close }) => ({ id: one.key, name: said(one), text: `${Math.round(shareOf(close, total.close))}%` }))} /></span>
              </section>
            )}
          </div>
          <section className={cn(BLOCK, "@container")} data-testid="account-parts">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-extrabold">{parted ? t("by.accounts") : group ? kindName(group) : t("noParts")}</h2>
              {(kinds.length > 1 || parted || kinds.length > 0 && !asked!.settings.bySubaccounts) && (
                <span className="flex flex-wrap gap-2">
                  {(parted || !asked!.settings.bySubaccounts) && <Pill on={parted} onPress={() => work.form({ settings: { ...asked!.settings, bySubaccounts: true, group: null } })} testId="by-accounts">{t("by.accounts")}</Pill>}
                  {kinds.map((kind) => <Pill key={kind} on={!parted && group === kind} onPress={() => work.form({ settings: { ...asked!.settings, group: [kind], ...(parted ? { bySubaccounts: false } : {}) } })} testId={`by-${kind}`}>{kindName(kind)}</Pill>)}
                </span>
              )}
            </div>
            {row.children.length === 0 ? <p className="text-muted-foreground">{t("notParted")} <Link className={LINK} href={drillLinks("account", asked!, { account, filters: asked!.settings.filters }, true).find((link) => link.report === "card")!.href}>{t("dayByDay")}</Link></p> : (
              <>
                <div className={cn("hidden gap-x-3 px-3 pb-2 text-sm font-semibold text-muted-foreground @[46rem]:grid", PARTS)}><span />{FOUR.map((key) => <span key={key} className="text-right">{t(`${side === 1 ? "goods" : "flow"}.${key}`)}</span>)}</div>
                <ul className="grid gap-2.5">
                  {list.some.map((one) => {
                    const flow = flowOf(one.money, side), quantities = one.pieces ? flowOf(one.pieces, side, SCALE.quantity) : null
                    const name = said(one)
                    return (
                      <li key={one.key}>
                        <Link href={dayByDay(one)} title={t("dayByDay")} data-testid={`part-${one.key}`} className={cn("grid items-center gap-x-3 gap-y-1 rounded-2xl border-2 border-transparent bg-muted/60 p-3 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", PARTS)}>
                          <span className="flex items-center gap-3">{one.subject.type === "account" ? <Code>{one.subject.code}</Code> : <Badge name={name} round={one.subject.kind === "counterparties"} />}<b className="min-w-0 break-words leading-snug">{name}</b></span>
                          {FOUR.map((key) => <span key={key} className="contents">{two(flow[key], row.pieces ? quantities?.[key] ?? "0" : null, one.unit, key === "close")}</span>)}
                          <span className="flex items-baseline justify-between gap-3 @[46rem]:hidden"><span className="text-sm text-muted-foreground">{quantities ? pieces(quantities.close, one.unit) : t("was", { sum: signed(flow.open) })}</span><b className="text-lg font-extrabold"><Sum amount={flow.close} /> ₼</b></span>
                        </Link>
                      </li>
                    )
                  })}
                  <li className={cn("grid items-center gap-x-3 gap-y-1 p-3", PARTS)} data-testid="parts-total"><b className="text-lg">{t("total")}</b>{FOUR.map((key) => <span key={key} className="contents">{two(total[key], count && row.unit ? count[key] : null, row.unit, key === "close")}</span>)}<b className="text-lg font-extrabold @[46rem]:hidden"><Sum amount={total.close} /> ₼</b></li>
                </ul>
                {list.more}
              </>
            )}
          </section>
        </>
      )}
    </SimpleFrame>
  )
}

// «Откуда пришло и куда ушло»

export function AnalysisSimple({ work, looks }: SimpleReport) {
  const t = useTranslations("erpWork.ledger")
  const nameOf = useAccountName()
  const { day } = useDays()
  const row: AnalysisRow | null = work.formed?.data.analysis?.[0] ?? null
  const side = row ? sideOf(row.kind, row.money) : 1
  const total = row ? flowOf(row.money, side) : NOTHING
  const moves = side === 1 ? "came" : "grew"
  const corr = (up: boolean) => (row?.corr ?? []).map((one) => ({ ...one, amount: ((up === (side === 1)) ? one.debit : one.credit) || "0" })).filter((one) => !none(one.amount)).sort((a, b) => (toUnits(b.amount, SCALE.money) > toUnits(a.amount, SCALE.money) ? 1 : -1))
  const asked = work.formed?.asked
  const last = asked && work.start && work.start.today >= asked.from && work.start.today < asked.to ? work.start.today : asked?.to
  const flow = (up: boolean) => {
    const list = corr(up), sum = up ? total.up : total.down
    return (
      <section className={BLOCK} data-testid={up ? "flow-in" : "flow-out"}>
        <div className="mb-3.5 flex items-baseline justify-between gap-3"><h2 className="text-lg font-bold">{t(`${moves}.${up ? "in" : "out"}`)}</h2><b className={cn("whitespace-nowrap text-xl font-extrabold tabular-nums", none(sum) ? "text-muted-foreground" : side === 1 ? (up ? GOOD : MINUS) : up ? MINUS : GOOD)}>{none(sum) ? "" : up ? "+" : "−"}{signed(sum)}</b></div>
        {list.length === 0 ? <p className="text-muted-foreground">{t(`${moves}.${up ? "noIn" : "noOut"}`)}</p> : (
          <ul className="grid gap-2.5">
            {list.map((one) => (
              <li key={one.code || "none"} className="rounded-2xl bg-muted/60 p-3" data-testid={`corr-${one.code || "none"}`}>
                <span className="flex items-center gap-2.5">{one.code && <Code>{one.code}</Code>}<span title={one.name || undefined} className="min-w-0 flex-1 break-words font-semibold leading-snug">{one.code ? nameOf(one.code, one.name) : t("noAccount")}</span><b className="font-extrabold"><Sum amount={one.amount} /></b></span>
                <span className="mt-2.5 block"><Bar share={shareOf(one.amount, sum)} colour={(side === 1) === up ? GREEN : ORANGE} ground="bg-card" /></span>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }
  const arrow = (good: boolean) => <span className="grid place-items-center"><ArrowRight className={cn("size-8 @max-[60rem]:rotate-90", good ? "text-emerald-600" : "text-orange-600")} aria-hidden /></span>
  return (
    <SimpleFrame work={work} looks={looks} title={t("titles.analysis")} controls={<AccountOfReport work={work} />}>
      {!row || row.subject.type !== "account" || !asked ? <Nothing /> : (
        <div className="grid items-stretch gap-3 @[60rem]:grid-cols-[minmax(0,1fr)_2.25rem_15rem_2.25rem_minmax(0,1fr)]">
          {flow(true)}{arrow(side === 1)}
          <section className={cn(BLOCK, "grid content-center gap-4 border-2 border-primary text-center")} data-testid="flow-account">
            <span className="mx-auto"><Picture name={AREA_PICTURE[areaOf(row.subject.code)][0]} from={AREA_PICTURE[areaOf(row.subject.code)][1]} size="lg" /></span>
            <span><Code>{row.subject.code}</Code><b className="mt-1.5 block text-lg font-extrabold leading-tight">{nameOf(row.subject.code, row.subject.name)}</b></span>
            <span className="rounded-2xl bg-muted/60 p-3"><span className="block text-sm text-muted-foreground">{t("wasOn", { day: day(asked.from) })}</span><b className="block text-lg"><Sum amount={total.open} /></b></span>
            <span className="rounded-2xl bg-primary/10 p-3"><span className="block text-sm text-muted-foreground">{t("isOn", { day: day(last!) })}</span><b className="block text-2xl font-extrabold"><Sum amount={total.close} /></b></span>
            <Link href={drillLinks("analysis", asked, { account: row.subject.code, filters: asked.settings.filters }, true).find((one) => one.report === "card")!.href} className={LINK} data-testid="flow-days">{t("dayByDay")}</Link>
          </section>
          {arrow(side !== 1)}{flow(false)}
        </div>
      )}
    </SimpleFrame>
  )
}
export const AREA_PICTURE: Record<ReturnType<typeof areaOf>, [string, PictureFolder]> = {
  "": ["chart", "warehouse"], goods: ["stock", "warehouse"], money: ["pay", "kabinet"], settlements: ["party", "warehouse"], vat: ["vat", "warehouse"], income_expense: ["cost", "warehouse"],
}

// «Всё про одного»

const ONES = ["counterparties", "contracts", "items"] as const
const isOne = (kind: string): kind is (typeof ONES)[number] => (ONES as readonly string[]).includes(kind)

export function SubkontoSimple({ work, looks }: SimpleReport) {
  const t = useTranslations("erpWork.ledger")
  const { words } = useLedgerWords()
  const nameOf = useAccountName()
  const asked = work.formed?.asked
  const about = asked?.settings.about ?? work.draft?.settings.about ?? ""
  const [search, setSearch] = useState("")
  const [chosen, setChosen] = useState("")
  const beside = useRef<HTMLDivElement>(null)
  /** What a person means by the figure of a counterparty is its debt; of goods — what there is of them. The VAT stands apart. */
  const area = about === "items" ? "goods" : about === "counterparties" || about === "contracts" ? "settlements" : null
  const rows = useMemo(() => {
    const sum = (row: ReportRow) => (area ? fromUnits(row.children.filter((one) => areaOf(codeOf(one)) === area).reduce((all, one) => all + toUnits(one.money.closing, SCALE.money), 0n), SCALE.money) : row.money.closing)
    const size = (text: string) => { const units = toUnits(text, SCALE.money); return units < 0n ? -units : units }
    return (work.formed?.data.table?.rows ?? []).map((row) => ({ row, name: subjectText(row.subject, words), balance: sum(row) })).sort((a, b) => (size(b.balance) > size(a.balance) ? 1 : size(b.balance) < size(a.balance) ? -1 : 0))
  }, [area, words, work.formed])
  const found = search.trim() ? rows.filter((one) => foldWallText(one.name).includes(foldWallText(search.trim()))) : rows
  const list = useSome(found, 12)
  const one = found.find(({ row }) => row.key === chosen) ?? found[0]
  const label = (balance: string) => (area === "settlements" ? t(none(balance) ? "debt.none" : isBelow(balance) ? "debt.owe" : "debt.owed") : area === "goods" ? t("debt.goods") : t("debt.other"))
  const shown = (balance: string) => (area === "settlements" && isBelow(balance) ? negative(balance) : balance)
  const kinds = isOne(about) || !about ? ONES : [...ONES, about]
  const pick = (key: string) => { setChosen(key); if (typeof window !== "undefined" && window.innerWidth < 1024) requestAnimationFrame(() => beside.current?.scrollIntoView?.({ block: "start", behavior: "smooth" })) }
  return (
    <SimpleFrame work={work} looks={looks} title={t("titles.subkonto")}
      controls={<span className="flex flex-wrap gap-2 @[60rem]:mr-auto" role="group" aria-label={t("aboutWhat")}>{kinds.map((kind) => <Pill key={kind} on={about === kind} onPress={() => { setChosen(""); setSearch(""); work.form({ settings: { ...work.draft!.settings, about: kind, filters: [] } }) }} testId={`about-${kind}`}>{isOne(kind) ? t(`ones.${kind}`) : words.about(kind)}</Pill>)}</span>}>
      {rows.length === 0 ? <Nothing /> : (
        <div className="grid items-start gap-4 @[60rem]:grid-cols-[22rem_minmax(0,1fr)]">
          <section className={BLOCK} data-testid="ones">
            <div className="relative mb-3"><Search className="absolute left-3.5 top-3.5 size-5 text-muted-foreground" aria-hidden /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("find")} aria-label={t("find")} className="h-12 rounded-xl pl-11 text-base" data-testid="ones-search" /></div>
            {found.length === 0 && <p className="text-muted-foreground" data-testid="ones-none">{t("notFound")}</p>}
            <ul className="grid gap-1.5">
              {list.some.map(({ row, name, balance }) => (
                <li key={row.key}>
                  <button type="button" aria-pressed={row === one?.row} onClick={() => pick(row.key)} data-testid={`one-${row.key || "none"}`} className={cn("flex w-full items-center gap-3 rounded-2xl border-2 p-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", row === one?.row ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 hover:border-border")}>
                    <Badge name={name} round={about === "counterparties"} size="sm" /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{name}</b><span className="block text-sm text-muted-foreground">{label(balance)}</span></span><b className="font-extrabold"><Sum amount={shown(balance)} /></b>
                  </button>
                </li>
              ))}
            </ul>
            {list.more}
          </section>
          {one && (
            <div ref={beside} className="grid scroll-mt-4 gap-4" data-testid="one">
              <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
                <Badge name={one.name} round={about === "counterparties"} /><div className="min-w-0 flex-1 basis-48"><h2 className="break-words text-xl font-extrabold leading-tight" data-testid="one-name">{one.name}</h2><p className="text-muted-foreground">{t("onAccounts", { count: one.row.children.length })}</p></div>
                <span className="sm:text-right"><span className="block text-sm text-muted-foreground first-letter:uppercase">{label(one.balance)}</span><b className="block text-2xl font-extrabold"><Sum amount={shown(one.balance)} /> ₼</b></span>
              </section>
              {[...one.row.children].sort((a, b) => Number(areaOf(codeOf(b)) === area) - Number(areaOf(codeOf(a)) === area)).map((child) => {
                const code = codeOf(child), side = sideOf(child.kind, child.money), flow = flowOf(child.money, side), quantities = child.pieces ? flowOf(child.pieces, side, SCALE.quantity) : null
                const subject = child.subject as Extract<ReportRow["subject"], { type: "account" }>
                const href = drillLinks("subkonto", asked!, { ...drillOf({ account: code, filters: [] }, one.row.subject), account: code }, true).find((link) => link.report === "card")!.href
                return (
                  <section key={child.key} className={cn(BLOCK, "@container")} data-testid={`one-${code}`}>
                    <div className="mb-3 flex flex-wrap items-center gap-2.5"><Code>{code}</Code><h3 title={subject.name || undefined} className="min-w-0 flex-1 text-lg font-bold">{nameOf(code, subject.name)}</h3></div>
                    <div className="grid grid-cols-2 gap-2.5 @[36rem]:grid-cols-4">
                      {FOUR.map((key) => (
                        <span key={key} className={cn("rounded-2xl p-3", key === "close" ? "bg-primary/10" : "bg-muted/60")}><span className="block text-sm text-muted-foreground">{t(`flow.${key}`)}</span><b className={cn("block", key === "close" ? "text-xl font-extrabold" : "text-lg")}>{!none(flow[key]) && (key === "up" ? "+" : key === "down" ? "−" : "")}<Sum amount={flow[key]} className="text-inherit" /></b>{quantities && !none(quantities[key]) && <span className="block text-sm tabular-nums text-muted-foreground">{pieces(quantities[key], child.unit)}</span>}</span>
                      ))}
                    </div>
                    <p className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">{code.startsWith("241") && about === "counterparties" ? <span>{t("vatOfOne")}</span> : <span />}<Button asChild variant="outline" className="min-h-10"><Link href={href} data-testid={`one-${code}-days`}>{t("dayByDay")}</Link></Button></p>
                  </section>
                )
              })}
            </div>
          )}
        </div>
      )}
    </SimpleFrame>
  )
}

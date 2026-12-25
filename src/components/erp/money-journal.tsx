"use client"

/**
 * «Bank» and «Kassa» (ERP card 031, rules D-01–D-03; the owner's pictures docs/mockups/erp-money): how much there is, what
 * came and what went, day by day with the sum the day began and ended with. «Cədvəl» is the program's journal with every
 * column, its filters and «Начало дня — Поступило — Списано — Конец дня» of the chosen day under it.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2 } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { bankPicture } from "@/components/erp/money-settings"
import { useMonthInside } from "@/components/erp/month-field"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, LookSwitch, Picture, Pill, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { bankAccountLabel, shortAccount } from "@/lib/erp/bank-accounts"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { comesIn, type DayFigures, type MoneyJournal, type MoneyJournalName, type MoneyOperation, type MoneyRow } from "@/lib/erp/money-documents"
import type { MoneyAccount } from "@/lib/erp/money-journal-store"
import { cn } from "@/lib/utils"

interface Data extends MoneyJournal { accounts: MoneyAccount[]; spent: { id: string; name: string; amount: string }[]; legalEntities: { id: string; name: string }[] }
const GO = "text-orange-800 dark:text-orange-300"
const FIRST = 20
const NEXT = 40
const manat = (sum: string) => `${formatFigure(sum, SCALE.money)} ₼`
const OPERATION_PICTURE: Record<MoneyOperation, string> = {
  customer_payment: "in", supplier_refund: "refund", other_settlement: "other", from_own_account: "swap", cash_deposit: "cash", other_in: "in",
  supplier_payment: "pay", customer_refund: "refund", tax: "tax", own_transfer: "swap", cash_withdrawal: "cash", bank_fee: "fee", other_out: "other", from_bank: "bank", to_bank: "bank",
}

export function MoneyJournalPage({ journal, filter }: { journal: MoneyJournalName; /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.money.journal")
  const problemText = useErpProblem()
  const guide = useScreenGuide(journal)
  const [look, setLook] = useLook()
  const [organization] = useLegalEntityFilter()
  const [account, setAccount] = useState("")
  const [party, setParty] = useState("")
  const [day, setDay] = useState("")
  const [data, setData] = useState<{ of: string; read: Data } | null>(null)
  const [failed, setFailed] = useState("")
  const query = useMemo(() => {
    const asked = new URLSearchParams()
    if (organization) asked.set(ORGANIZATION_PARAM, organization)
    if (account) asked.set("account", account)
    if (party) asked.set("counterparty", party)
    if (day) asked.set("day", day)
    return asked.toString()
  }, [account, day, organization, party])
  useEffect(() => {
    let live = true
    erpRequest<Data>(`/money/${journal}${query ? `?${query}` : ""}`).then((read) => { if (live) { setData({ of: query, read }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [journal, problemText, query])
  const read = data?.read ?? null
  const { day: dayText } = useDays(read?.today, true)
  /** What is chosen: one account, or all of them together. */
  const chosen = read?.accounts.find((one) => one.id === account) ?? null
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid={`money-${journal}`}>
      <Link href="/accounting" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={BLOCK}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name={journal} from="accounting" size="lg" />
          <div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t(look === "sheet" ? `${journal}.sheet` : `${journal}.title`)}</h1><p className="max-w-3xl text-muted-foreground">{t(`${journal}.text`)}</p><GuideButton guide={guide} /></div>
          {look && <LookSwitch look={look} onChange={setLook} />}
        </div>
        {read && look === "simple" && (
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-t pt-4">
            <div><span className="text-muted-foreground">{chosen ? t("onAccount", { name: `${chosen.bankName} ${shortAccount(chosen.accountNumber)}`, day: dayText(read.today) }) : t(`${journal}.now`, { day: dayText(read.today) })}</span><b className="block text-4xl font-extrabold leading-tight tabular-nums" data-testid="money-total">{manat(chosen ? chosen.balance : read.total)}</b></div>
            {read.legalEntities.length > 1 && filter}
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="money-failed">{failed}</p>}
      {!read || !look ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t(`${journal}.title`)} /></div> : look === "sheet" ? (
        <JournalTable data={read} journal={journal} account={account} onAccount={setAccount} party={party} onParty={setParty} day={day} onDay={setDay} filter={filter} />
      ) : (
        <>
          {journal === "bank" && <AccountCards accounts={read.accounts} chosen={account} onChoose={setAccount} />}
          <div className={cn("grid items-start gap-4", read.spent.length > 0 && journal === "bank" && "@[64rem]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]")}>
            <Feed data={read} journal={journal} />
            {journal === "bank" && read.spent.length > 0 && <Spent data={read} />}
          </div>
        </>
      )}
    </div>
  )
}

/** Each account with what is on it and how it went; pressed, it alone is shown. */
function AccountCards({ accounts, chosen, onChoose }: { accounts: readonly MoneyAccount[]; chosen: string; onChoose: (id: string) => void }) {
  const t = useTranslations("erpWork.money.journal")
  const kinds = useTranslations("erpWork.money.accounts")
  const shown = accounts.filter((one) => !one.closedOn || one.id === chosen || /[1-9]/.test(one.balance))
  if (!shown.length) {
    return (
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")} data-testid="money-no-accounts">
        <Picture name="bank" from="accounting" /><div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-bold leading-tight">{t("noAccounts")}</h2><p className="text-muted-foreground">{t("noAccountsText")}</p></div>
        <Button asChild className="min-h-11 px-6 max-sm:w-full"><Link href="/accounting/settings/money">{t("addAccount")}</Link></Button>
      </section>
    )
  }
  return (
    <ul className="grid gap-3 @[38rem]:grid-cols-2 @[64rem]:grid-cols-3" data-testid="money-accounts">
      {shown.map((one) => (
        <li key={one.id}>
          <button type="button" aria-pressed={chosen === one.id} onClick={() => onChoose(chosen === one.id ? "" : one.id)} data-testid={`money-account-${one.id}`}
            className={cn("flex h-full w-full flex-col gap-3 rounded-2xl border-2 bg-card p-4 text-left shadow-xs transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen === one.id ? "border-primary" : "border-border")}>
            <span className="flex items-start gap-3.5"><Picture name={bankPicture(one.kind)} from="accounting" /><span className="min-w-0"><b className="block break-words text-[1.05rem] leading-snug">{one.kind === "vat_deposit" ? kinds("vatDeposit") : one.bankName}</b><span className="block text-sm text-muted-foreground">{kinds(`kinds.${one.kind}`)} · {shortAccount(one.accountNumber)}</span></span></span>
            <span className="mt-auto flex items-end justify-between gap-3"><b className="whitespace-nowrap text-2xl font-extrabold tabular-nums">{manat(one.balance)}</b><Line points={one.trend} /></span>
          </button>
        </li>
      ))}
    </ul>
  )
}
/** The ends of the last days as little bars; one day says nothing yet. */
function Line({ points }: { points: readonly number[] }) {
  if (points.length < 2) return null
  const low = Math.min(...points, 0), high = Math.max(...points, 0)
  return <span className="flex h-9 items-end gap-1" aria-hidden>{points.slice(-10).map((point, index) => <span key={index} className="w-1.5 rounded-sm bg-primary/60" style={{ height: `${high === low ? 8 : Math.max(8, ((point - low) / (high - low)) * 100)}%` }} />)}</span>
}

const FIGURES = ["start", "came", "went", "end"] as const
/** «Начало дня + поступило − списано = конец дня» (rule D-02). */
function DayLine({ figures, journal }: { figures: DayFigures; journal: MoneyJournalName }) {
  const t = useTranslations("erpWork.money.journal")
  const box = (key: (typeof FIGURES)[number], tone: string) => <span className={cn("min-w-0 flex-1 basis-32 rounded-2xl px-3.5 py-2.5", tone)} data-testid={`day-${key}`}><span className="block text-sm leading-snug opacity-80">{t(`${journal}.${key}`)}</span><b className="block whitespace-nowrap text-lg font-extrabold tabular-nums">{formatFigure(figures[key], SCALE.money)}</b></span>
  const sign = (text: string) => <span className="self-center font-bold text-muted-foreground @max-[34rem]:hidden" aria-hidden>{text}</span>
  return (
    <div className="flex flex-wrap items-stretch gap-2 @max-[34rem]:grid @max-[34rem]:grid-cols-2" data-testid={`day-figures-${figures.day}`}>
      {box("start", "bg-muted/60")}{sign("+")}{box("came", "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300")}{sign("−")}{box("went", "bg-primary/10 text-orange-800 dark:text-orange-300")}{sign("=")}{box("end", "bg-muted")}
    </div>
  )
}

function Feed({ data, journal }: { data: Data; journal: MoneyJournalName }) {
  const t = useTranslations("erpWork.money.journal")
  const operations = useTranslations("erpWork.money.operations")
  const { day } = useDays(data.today)
  const [only, setOnly] = useState<"in" | "out" | null>(null)
  const [shown, setShown] = useState(FIRST)
  const found = only ? data.rows.filter((row) => comesIn(row.kind) === (only === "in")) : data.rows
  const days = useMemo(() => {
    const parts: { day: string; rows: MoneyRow[] }[] = []
    for (const row of found.slice(0, shown)) {
      const on = row.date.slice(0, 10)
      if (parts.at(-1)?.day !== on) parts.push({ day: on, rows: [] })
      parts.at(-1)!.rows.push(row)
    }
    return parts
  }, [found, shown])
  if (!data.rows.length) {
    return (
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")} data-testid="money-empty">
        <Picture name={journal === "bank" ? "pay" : "cash"} from="accounting" /><div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-bold leading-tight">{t(`${journal}.empty`)}</h2><p className="text-muted-foreground">{t(`${journal}.emptyText`)}</p></div>
      </section>
    )
  }
  return (
    <section className={cn(BLOCK, "@container")} data-testid="money-feed">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold leading-tight">{t(`${journal}.feed`)}</h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("show")}><Pill on={!only} onPress={() => setOnly(null)} testId="show-all">{t("all")}</Pill><Pill on={only === "in"} onPress={() => setOnly("in")} testId="show-in">{t(`${journal}.in`)}</Pill><Pill on={only === "out"} onPress={() => setOnly("out")} testId="show-out">{t(`${journal}.out`)}</Pill></div>
      </div>
      {days.map(({ day: on, rows }, index) => {
        const figures = data.days.find((one) => one.day === on)
        const name = day(on)
        return (
          <div key={on} className={cn(index > 0 && "mt-5 border-t pt-4")} data-testid={`money-day-${on}`}>
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h3 className="font-bold">{name.charAt(0).toUpperCase()}{name.slice(1)}</h3>{index > 0 && figures && <span className="text-sm tabular-nums text-muted-foreground">{t(`${journal}.end`)} {manat(figures.end)}</span>}</div>
            {index === 0 && figures && <div className="mb-3"><DayLine figures={figures} journal={journal} /></div>}
            <ul className="grid gap-2">
              {rows.map((row) => {
                const into = comesIn(row.kind)
                return (
                  <li key={row.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-2xl bg-muted/60 p-3" data-testid={`money-row-${row.id}`}>
                    <Picture name={OPERATION_PICTURE[row.operation]} from="accounting" size="sm" />
                    <span className="min-w-0 flex-1 basis-44"><b className={cn("block break-words leading-snug", row.state === "marked" && "text-muted-foreground line-through")}>{row.counterpartyName || operations(row.operation)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{[row.counterpartyName ? operations(row.operation) : "", row.purpose, row.number].filter(Boolean).join(" · ")}</span></span>
                    {row.state !== "posted" && <Tag>{t(row.state)}</Tag>}
                    <b className={cn("whitespace-nowrap text-lg font-extrabold tabular-nums", row.state !== "posted" ? "text-muted-foreground" : into && "text-emerald-700 dark:text-emerald-300")}>{into ? "+" : "−"}{manat(row.amount)}</b>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
      {found.length > shown && <Button variant="ghost" className={cn("mt-3 min-h-11", GO)} onClick={() => setShown((before) => before + NEXT)} data-testid="show-more">{t("showMore", { count: Math.min(NEXT, found.length - shown) })}</Button>}
      {data.more && found.length <= shown && <p className="mt-3 text-sm text-muted-foreground">{t("onlyNewest", { count: data.rows.length })}</p>}
    </section>
  )
}

/** What the money of this month went to, by articles. */
function Spent({ data }: { data: Data }) {
  const t = useTranslations("erpWork.money.journal")
  const month = useMonthInside()
  const most = Math.max(...data.spent.map((one) => Number(one.amount)), 1)
  return (
    <Block title={t("spent", { month: month(data.today.slice(0, 7)) })} testId="money-spent">
      <ul className="grid gap-3">
        {data.spent.slice(0, 8).map((one) => (
          <li key={one.id || "none"}><span className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="min-w-0 break-words font-semibold leading-snug">{one.name || t("noArticle")}</span><b className="whitespace-nowrap tabular-nums">{manat(one.amount)}</b></span><span className="mt-1.5 block h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(1.5, (Number(one.amount) / most) * 100)}%` }} /></span></li>
        ))}
      </ul>
    </Block>
  )
}

type Column = "date" | "number" | "came" | "went" | "currency" | "purpose" | "party" | "operation" | "paperNumber" | "paperDate" | "account" | "organization"
/** The columns of the two journals in the program's order (rules D-02, D-03). */
const COLUMNS: Record<MoneyJournalName, readonly Column[]> = {
  bank: ["date", "came", "went", "purpose", "party", "operation", "paperNumber", "paperDate", "account"],
  cash: ["date", "number", "came", "went", "currency", "party", "operation"],
}

function JournalTable({ data, journal, account, onAccount, party, onParty, day, onDay, filter }: {
  data: Data; journal: MoneyJournalName; account: string; onAccount: (id: string) => void; party: string; onParty: (id: string) => void; day: string; onDay: (day: string) => void; filter?: ReactNode
}) {
  const t = useTranslations("erpWork.money.journal")
  const operations = useTranslations("erpWork.money.operations")
  const [shown, setShown] = useState(100)
  /** Everyone met in the journal so far: a choice does not shorten its own list. */
  const [parties, setParties] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => { setParties((before) => new Map([...before, ...data.rows.flatMap((row) => (row.counterpartyId ? [[row.counterpartyId, row.counterpartyName] as const] : []))])) }, [data.rows])
  const figures = data.days.find((one) => one.day === (day || data.today))
  const accountName = useCallback((id: string | null) => { const one = data.accounts.find((row) => row.id === id); return one ? bankAccountLabel(one) : "" }, [data.accounts])
  const cell = (row: MoneyRow, column: Column) => {
    switch (column) {
      case "date": return documentDateText(row.date)
      case "number": return row.number
      case "came": return comesIn(row.kind) ? formatFigure(row.amount, SCALE.money) : ""
      case "went": return comesIn(row.kind) ? "" : formatFigure(row.amount, SCALE.money)
      case "currency": return "AZN"
      case "purpose": return row.purpose
      case "party": return row.counterpartyName
      case "operation": return operations(row.operation)
      case "paperNumber": return row.paperNumber
      case "paperDate": return row.paperDate?.split("-").reverse().join(".") ?? ""
      case "account": return accountName(row.bankAccountId)
      case "organization": return row.legalEntityName
    }
  }
  const sum = (column: Column) => column === "came" || column === "went"
  const SELECT = "h-9 min-w-44 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
  return (
    <section className="rounded-xl border bg-card" data-testid="money-sheet">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b p-3 text-sm font-medium">
        {journal === "bank" ? (
          <>
            <label className="inline-flex items-center gap-2">{t("filters.date")}<Input type="date" value={day} onChange={(event) => onDay(event.target.value)} className="h-9 w-40 tabular-nums" data-testid="filter-day" /></label>
            <label className="inline-flex items-center gap-2">{t("filters.account")}<select value={account} onChange={(event) => onAccount(event.target.value)} className={SELECT} data-testid="filter-account"><option value="">{t("filters.any")}</option>{data.accounts.map((one) => <option key={one.id} value={one.id}>{bankAccountLabel(one)}</option>)}</select></label>
          </>
        ) : (
          <label className="inline-flex items-center gap-2">{t("filters.party")}<select value={party} onChange={(event) => onParty(event.target.value)} className={SELECT} data-testid="filter-party"><option value="">{t("filters.any")}</option>{[...parties].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        )}
        {filter}
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm" data-testid="money-table">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">{COLUMNS[journal].map((column) => <th key={column} className={cn("px-3 py-2.5", sum(column) && "text-right")} data-column={column}>{t(`columns.${journal}.${column}` as never)}</th>)}</tr></thead>
          <tbody>
            {!data.rows.length && <tr><td colSpan={COLUMNS[journal].length} className="px-3 py-8 text-center text-muted-foreground" data-testid="table-empty">{t("tableEmpty")}</td></tr>}
            {data.rows.slice(0, shown).map((row) => (
              <tr key={row.id} className={cn("border-b last:border-b-0 hover:bg-muted/30", row.state === "draft" && "text-muted-foreground", row.state === "marked" && "text-muted-foreground line-through")} data-testid={`sheet-row-${row.id}`} data-state={row.state}>
                {COLUMNS[journal].map((column) => <td key={column} className={cn("px-3 py-2", sum(column) ? "whitespace-nowrap text-right tabular-nums" : column === "date" || column === "number" || column === "paperDate" ? "whitespace-nowrap tabular-nums" : "min-w-28")}>{cell(row, column)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.rows.length > shown && <div className="border-t p-3"><Button variant="outline" size="sm" onClick={() => setShown((before) => before + 200)}>{t("showMore", { count: Math.min(200, data.rows.length - shown) })}</Button></div>}
      {figures && journal === "bank" && (
        <dl className="flex flex-wrap gap-x-8 gap-y-1.5 border-t px-3 py-2.5 text-sm" data-testid="day-totals" data-day={figures.day}>
          <div className="flex gap-2"><dt className="text-muted-foreground">{t("totalsOf")}</dt><dd className="font-semibold tabular-nums">{figures.day.split("-").reverse().join(".")}</dd></div>
          {FIGURES.map((key) => <div key={key} className="flex gap-2"><dt className="text-muted-foreground">{t(`bank.${key}`)}</dt><dd className="font-semibold tabular-nums" data-testid={`total-${key}`}>{formatFigure(figures[key], SCALE.money)}</dd></div>)}
        </dl>
      )}
    </section>
  )
}

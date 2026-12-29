"use client"

/**
 * «Bank» and «Kassa» (ERP card 031, rules D-01–D-03; the owner's pictures docs/mockups/erp-money): how much there is, what
 * came and what went, day by day with the sum the day began and ended with. «Cədvəl» is the program's journal with every
 * column, its filters and «Начало дня — Поступило — Списано — Конец дня» of the chosen day under it.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, BookOpen, Loader2, Plus } from "lucide-react"
import { CASH_BOOK_PAGE } from "@/components/erp/cash-book"
import { currencyPaymentAddress, sumIn } from "@/components/erp/currency-parts"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { bankPicture } from "@/components/erp/money-settings"
import { useMonthName } from "@/components/erp/month-field"
import { OPERATION_DRAWING, useOperationName } from "@/components/erp/payment-parts"
import { paymentPage } from "@/components/erp/payment-state"
import { PrintCommand } from "@/components/erp/print-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, Block, BLOCK, LookSwitch, Picture, Pill, Tag, Tile, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { bankAccountLabel, shortAccount } from "@/lib/erp/bank-accounts"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { comesIn, MONEY_JOURNALS, type DayFigures, type MoneyJournal, type MoneyJournalName, type MoneyKind, type MoneyRow } from "@/lib/erp/money-documents"
import type { MoneyAccount } from "@/lib/erp/money-journal-store"
import { rowWay } from "@/lib/erp/payments"
import type { OwedParty } from "@/lib/erp/payments-store"
import { cn } from "@/lib/utils"

interface Owed { parties: OwedParty[]; total: string; owed: number }
interface Data extends MoneyJournal { accounts: MoneyAccount[]; spent: { id: string; name: string; amount: string }[]; owed: Record<"customer" | "supplier", Owed>; legalEntities: { id: string; name: string }[] }
const GO = "text-orange-800 dark:text-orange-300"
const FIRST = 20
const NEXT = 40
const manat = (sum: string) => `${formatFigure(sum, SCALE.money)} ₼`
const kindsOf = (journal: MoneyJournalName): readonly [MoneyKind, MoneyKind] => MONEY_JOURNALS[journal]
/** Where a new payment opens: the organization and the account that are looked at go along. */
const newPayment = (kind: MoneyKind, asked: Record<string, string>) => { const query = new URLSearchParams(Object.entries(asked).filter(([, value]) => value)); return `${paymentPage(kind)}${query.size ? `?${query}` : ""}` }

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
  const beside = Boolean(read && (read.owed.customer.owed || read.owed.supplier.owed || (journal === "bank" && read.spent.length)))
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
        {read && look === "simple" && (journal === "cash" || read.mayWrite && read.accounts.length > 0) && (
          <div className={cn("mt-4 grid gap-2.5", read.mayWrite && "@[34rem]:grid-cols-2 @[62rem]:grid-cols-3")} data-testid="money-new">
            {read.mayWrite && kindsOf(journal).map((kind) => <WayTile key={kind} journal={journal} into={comesIn(kind)} href={newPayment(kind, { [ORGANIZATION_PARAM]: organization, account })} />)}
            {journal === "bank" ? <StatementTile organization={organization} /> : <CashBookTile organization={organization} />}
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="money-failed">{failed}</p>}
      {!read || !look ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t(`${journal}.title`)} /></div> : look === "sheet" ? (
        <JournalTable data={read} journal={journal} organization={organization} account={account} onAccount={setAccount} party={party} onParty={setParty} day={day} onDay={setDay} filter={filter} />
      ) : (
        <>
          {journal === "bank" && <AccountCards accounts={read.accounts} chosen={account} onChoose={setAccount} />}
          <div className={cn("grid items-start gap-4", beside && "@[64rem]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]")}>
            <Feed data={read} journal={journal} account={account} />
            {beside && <div className="grid gap-4"><Debts data={read} side="customer" journal={journal} organization={organization} /><Debts data={read} side="supplier" journal={journal} organization={organization} />{journal === "bank" && <Tile picture="vat" name={t("advanceInvoices")} href="/accounting/advance-invoices" testId="money-advance-invoices" />}{journal === "bank" && read.spent.length > 0 && <Spent data={read} />}</div>}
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
    <ul className="grid grid-cols-1 gap-3 @[38rem]:grid-cols-2 @[64rem]:grid-cols-3" data-testid="money-accounts">
      {shown.map((one) => (
        <li key={one.id}>
          <button type="button" aria-pressed={chosen === one.id} onClick={() => onChoose(chosen === one.id ? "" : one.id)} data-testid={`money-account-${one.id}`}
            className={cn("flex h-full w-full flex-col gap-3 rounded-2xl border-2 bg-card p-4 text-left shadow-xs transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen === one.id ? "border-primary" : "border-border")}>
            <span className="flex items-start gap-3.5"><Picture name={bankPicture(one.kind)} from="accounting" /><span className="min-w-0"><b className="block break-words text-[1.05rem] leading-snug">{one.kind === "vat_deposit" ? kinds("vatDeposit") : one.bankName}</b><span className="block text-sm text-muted-foreground">{kinds(`kinds.${one.kind}`)} · {shortAccount(one.accountNumber)}</span></span></span>
            <span className="mt-auto flex items-end justify-between gap-3"><b className="whitespace-nowrap text-2xl font-extrabold tabular-nums">{one.currencyBalance === undefined ? manat(one.balance) : sumIn(one.currencyBalance, one.currency)}{one.currencyBalance !== undefined && <span className="block text-sm font-normal text-muted-foreground">{manat(one.balance)}</span>}</b><Line points={one.trend} /></span>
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

function Feed({ data, journal, account }: { data: Data; journal: MoneyJournalName; account: string }) {
  const t = useTranslations("erpWork.money.journal")
  const operationName = useOperationName()
  const { day } = useDays(data.today)
  const [only, setOnly] = useState<"in" | "out" | null>(null)
  const [shown, setShown] = useState(FIRST)
  const found = only ? data.rows.filter((row) => rowWay(journal, row, account) === only) : data.rows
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
                const way = rowWay(journal, row, account)
                return (
                  <li key={row.id} data-testid={`money-row-${row.id}`} data-way={way}><Link href={row.currency ? currencyPaymentAddress(row.id) : paymentPage(row.kind, row.id)} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-2xl border-2 border-transparent bg-muted/60 p-3 transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Picture name={OPERATION_DRAWING[row.operation][1]} from={OPERATION_DRAWING[row.operation][0]} size="sm" />
                    <span className="min-w-0 flex-1 basis-44"><b className={cn("block break-words leading-snug", row.state === "marked" && "text-muted-foreground line-through")}>{row.counterpartyName || operationName(row.kind, row.operation)}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{[row.counterpartyName ? operationName(row.kind, row.operation) : "", way === "none" ? t(row.operation === "from_own_account" ? "ofOther" : "recordOnly") : row.purpose, row.number].filter(Boolean).join(" · ")}</span></span>
                    {row.state !== "posted" && <Tag>{t(row.state)}</Tag>}
                    <b className={cn("whitespace-nowrap text-lg font-extrabold tabular-nums", row.state !== "posted" || way === "within" || way === "none" ? "text-muted-foreground" : way === "in" && "text-emerald-700 dark:text-emerald-300")}>{way === "in" ? "+" : way === "out" ? "−" : ""}{row.currency ? sumIn(row.currencyAmount ?? "0", row.currency) : manat(row.amount)}{row.currency && <span className="block text-right text-sm font-normal text-muted-foreground" data-testid={`manats-${row.id}`}>{manat(row.amount)}</span>}{row.whole && <span className="block text-right text-sm font-normal text-muted-foreground" data-testid={`part-${row.id}`}>{t("ofWhole", { sum: manat(row.whole) })}</span>}</b>
                  </Link></li>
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

/** «Pul gəldi», «Pul göndərdik»: the two things a person comes here to write. */
function WayTile({ journal, into, href }: { journal: MoneyJournalName; into: boolean; href: string }) {
  const t = useTranslations("erpWork.money.journal")
  return (
    <Link href={href} data-testid={into ? "new-in" : "new-out"} className={cn("flex min-h-24 items-center gap-4 rounded-2xl border-2 p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", into ? "border-transparent bg-emerald-600/12 hover:border-emerald-600/40" : "border-transparent bg-primary/10 hover:border-primary/40")}>
      <Picture name={into ? "in" : "pay"} from="accounting" size="lg" /><span className="min-w-0"><b className="block text-xl font-extrabold leading-tight">{t(`${journal}.${into ? "moneyIn" : "moneyOut"}`)}</b><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{t(`${journal}.${into ? "moneyInText" : "moneyOutText"}`)}</span></span>
    </Link>
  )
}

/** The bank's file: the payments of the day prepared at once (card 034a). */
function StatementTile({ organization }: { organization: string }) {
  const t = useTranslations("erpWork.money.journal.statement")
  return (
    <Link href={`/accounting/bank/statement${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`} data-testid="money-statement" className="flex min-h-24 items-center gap-4 rounded-2xl border-2 border-transparent bg-muted/60 p-4 transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[34rem]:col-span-2 @[62rem]:col-span-1">
      <Picture name="bank" from="accounting" size="lg" /><span className="min-w-0"><b className="block text-xl font-extrabold leading-tight">{t("name")}</b><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{t("text")}</span></span>
    </Link>
  )
}

const bookOf = (organization: string) => `${CASH_BOOK_PAGE}${organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""}`
/** «Кассовая книга» (card 037, rule D-39). */
function CashBookTile({ organization }: { organization: string }) {
  const t = useTranslations("erpWork.cashBook")
  return (
    <Link href={bookOf(organization)} data-testid="money-cash-book" className="flex min-h-24 items-center gap-4 rounded-2xl border-2 border-transparent bg-muted/60 p-4 transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[34rem]:col-span-full @[62rem]:col-span-1">
      <Picture name="manual" size="lg" /><span className="min-w-0"><b className="block text-xl font-extrabold leading-tight">{t("title")}</b><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{t("text")}</span></span>
    </Link>
  )
}

/** Who owes us and whom we owe, the nearest day first: a press opens the payment already with them. */
function Debts({ data, side, journal, organization }: { data: Data; side: "customer" | "supplier"; journal: MoneyJournalName; organization: string }) {
  const t = useTranslations("erpWork.money.journal")
  const { day } = useDays(data.today, true)
  const { parties, total, owed } = data.owed[side]
  if (!owed) return null
  const kind = kindsOf(journal)[side === "customer" ? 0 : 1]
  const late = (due: string) => Math.round((Date.parse(data.today) - Date.parse(due)) / 86_400_000)
  return (
    <Block title={t(side === "customer" ? "owedToUs" : "weOwe")} side={<span className="text-sm tabular-nums text-muted-foreground">{t("inAll", { sum: manat(total) })}</span>} testId={`debts-${side}`}>
      <ul className="grid gap-2">
        {parties.slice(0, 5).map((one) => {
          const over = one.due && one.due < data.today
          return (
            <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl bg-muted/60 p-2.5" data-testid={`debt-${one.id}`}>
              <Badge name={one.name} round size="sm" />
              <span className="min-w-0 flex-1 basis-32"><b className="block break-words leading-snug">{one.name}</b>{one.due && <span className={cn("block text-sm leading-snug", over ? "font-semibold text-orange-800 dark:text-orange-300" : "text-muted-foreground")}>{over ? t("debtLate", { days: late(one.due) }) : t("debtUntil", { day: day(one.due) })}</span>}</span>
              <b className="whitespace-nowrap tabular-nums">{manat(one.debt)}</b>
              {data.mayWrite && <Button asChild variant="outline" size="sm" className="min-h-9"><Link href={newPayment(kind, { operation: side === "customer" ? "customer_payment" : "supplier_payment", counterparty: one.id, name: one.name, [ORGANIZATION_PARAM]: organization })} data-testid={`debt-pay-${one.id}`}>{t(side === "customer" ? "cameButton" : "payButton")}</Link></Button>}
            </li>
          )
        })}
      </ul>
      {owed > 5 && <Link href="/accounting/contracts" className={cn("mt-2.5 inline-flex min-h-9 items-center text-sm font-semibold hover:underline", GO)}>{t("all")}: {owed}</Link>}
    </Block>
  )
}

/** What the money of this month went to, by articles. */
function Spent({ data }: { data: Data }) {
  const t = useTranslations("erpWork.money.journal")
  const month = useMonthName()
  const most = Math.max(...data.spent.map((one) => Number(one.amount)), 1)
  return (
    <Block title={t("spent")} side={<Tag>{month(data.today.slice(0, 7))}</Tag>} testId="money-spent">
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

function JournalTable({ data, journal, organization, account, onAccount, party, onParty, day, onDay, filter }: {
  data: Data; journal: MoneyJournalName; organization: string; account: string; onAccount: (id: string) => void; party: string; onParty: (id: string) => void; day: string; onDay: (day: string) => void; filter?: ReactNode
}) {
  const t = useTranslations("erpWork.money.journal")
  const book = useTranslations("erpWork.cashBook")
  const print = useTranslations("erpWork.print")
  const operationName = useOperationName()
  const [shown, setShown] = useState(100)
  /** The program's journal lists its own documents only: cash taken to the bank stands in the journal of the cash desk. */
  const rows = useMemo(() => data.rows.filter((row) => (MONEY_JOURNALS[journal] as readonly MoneyKind[]).includes(row.kind)), [data.rows, journal])
  const figures = data.days.find((one) => one.day === (day || data.today))
  const accountName = useCallback((id: string | null) => { const one = data.accounts.find((row) => row.id === id); return one ? bankAccountLabel(one) : "" }, [data.accounts])
  const cell = (row: MoneyRow, column: Column) => {
    switch (column) {
      case "date": return documentDateText(row.date)
      case "number": return row.number
      case "came": return comesIn(row.kind) ? formatFigure(row.amount, SCALE.money) : ""
      case "went": return comesIn(row.kind) ? "" : formatFigure(row.currencyAmount ?? row.amount, SCALE.money)
      case "currency": return row.currency ?? "AZN"
      case "purpose": return row.purpose
      case "party": return row.counterpartyName
      case "operation": return operationName(row.kind, row.operation)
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
      {(data.mayWrite || journal === "cash") && <div className="flex flex-wrap gap-2 border-b p-3" data-testid="sheet-new">{data.mayWrite && kindsOf(journal).map((kind) => <Button key={kind} asChild variant="outline" size="sm" className="min-h-9"><Link href={newPayment(kind, { account })}><Plus className="size-4" aria-hidden /> {t(`${journal}.${comesIn(kind) ? "createIn" : "createOut"}`)}</Link></Button>)}{journal === "cash" && <Button asChild variant="outline" size="sm" className="min-h-9"><Link href={bookOf(organization)} data-testid="sheet-cash-book"><BookOpen className="size-4" aria-hidden /> {book("title")}</Link></Button>}</div>}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b p-3 text-sm font-medium">
        {journal === "bank" ? (
          <>
            <label className="inline-flex items-center gap-2">{t("filters.date")}<Input type="date" value={day} onChange={(event) => onDay(event.target.value)} className="h-9 w-40 tabular-nums" data-testid="filter-day" /></label>
            <label className="inline-flex items-center gap-2">{t("filters.account")}<select value={account} onChange={(event) => onAccount(event.target.value)} className={SELECT} data-testid="filter-account"><option value="">{t("filters.any")}</option>{data.accounts.map((one) => <option key={one.id} value={one.id}>{bankAccountLabel(one)}</option>)}</select></label>
          </>
        ) : (
          <label className="inline-flex items-center gap-2">{t("filters.party")}<select value={party} onChange={(event) => onParty(event.target.value)} className={SELECT} data-testid="filter-party"><option value="">{t("filters.any")}</option>{data.parties.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>
        )}
        {filter}
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm" data-testid="money-table">
          <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">{COLUMNS[journal].map((column) => <th key={column} className={cn("px-3 py-2.5", sum(column) && "text-right")} data-column={column}>{t(`columns.${journal}.${column}` as never)}</th>)}{journal === "cash" && <th className="px-3 py-2.5"><span className="sr-only">{print("print")}</span></th>}</tr></thead>
          <tbody>
            {!rows.length && <tr><td colSpan={COLUMNS[journal].length + (journal === "cash" ? 1 : 0)} className="px-3 py-8 text-center text-muted-foreground" data-testid="table-empty">{t("tableEmpty")}</td></tr>}
            {rows.slice(0, shown).map((row) => (
              <tr key={row.id} className={cn("border-b last:border-b-0 hover:bg-muted/30", row.state === "draft" && "text-muted-foreground", row.state === "marked" && "text-muted-foreground line-through")} data-testid={`sheet-row-${row.id}`} data-state={row.state}>
                {COLUMNS[journal].map((column) => <td key={column} className={cn("px-3 py-2", sum(column) ? "whitespace-nowrap text-right tabular-nums" : column === "date" || column === "number" || column === "paperDate" ? "whitespace-nowrap tabular-nums" : "min-w-28")}>{column === "date" ? <Link href={row.currency ? currencyPaymentAddress(row.id) : paymentPage(row.kind, row.id)} className="font-medium text-orange-800 hover:underline dark:text-orange-300" title={t("open")}>{cell(row, column)}</Link> : cell(row, column)}</td>)}
                {journal === "cash" && <td className="whitespace-nowrap px-3 py-2 text-right">{row.state !== "marked" && <PrintCommand kind={row.kind} id={row.id} plain />}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > shown && <div className="border-t p-3"><Button variant="outline" size="sm" onClick={() => setShown((before) => before + 200)}>{t("showMore", { count: Math.min(200, rows.length - shown) })}</Button></div>}
      {figures && journal === "bank" && (
        <dl className="flex flex-wrap gap-x-8 gap-y-1.5 border-t px-3 py-2.5 text-sm" data-testid="day-totals" data-day={figures.day}>
          <div className="flex gap-2"><dt className="text-muted-foreground">{t("totalsOf")}</dt><dd className="font-semibold tabular-nums">{figures.day.split("-").reverse().join(".")}</dd></div>
          {FIGURES.map((key) => <div key={key} className="flex gap-2"><dt className="text-muted-foreground">{t(`bank.${key}`)}</dt><dd className="font-semibold tabular-nums" data-testid={`total-${key}`}>{formatFigure(figures[key], SCALE.money)}</dd></div>)}
        </dl>
      )}
    </section>
  )
}

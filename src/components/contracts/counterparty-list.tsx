"use client"

/**
 * «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): everyone the organization has
 * a contract with — companies and private persons together. The figures are counted by the server
 * (/api/v1/contracts/counterparties, src/lib/clm/counterparties.ts); this screen filters and draws them.
 *
 * A company checked in the tax registry carries a mark under its name: when, and how many questions the check raised.
 *
 * A counterparty is never added by hand — it comes with a contract. An organization with none yet sees how that
 * happens, in three steps, and the one button that starts it (owner 2026-12-05, mock «Договоры: четыре экрана»); the
 * filled list says the same in a line under it.
 *
 * Debt is drawn only when the server says it is shown (Finance on, the reader sees invoices). On a phone each line is
 * a card and the filter is one list beside the search; from md it is a table of the same fields.
 */
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import { AlertTriangle, Info, Loader2, Plus, Search, ShieldCheck } from "lucide-react"
import { checkPermission, type Role } from "@/lib/permissions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { moneyText } from "@/lib/clm/contract-documents"
import { counterpartyMatches, type CounterpartyFilter, type CounterpartyKind, type CounterpartyNext } from "@/lib/clm/counterparties"
import { checkIsOld } from "@/lib/clm/counterparty-check"

type Translate = (key: string, values?: Record<string, string | number>) => string

export interface CounterpartyLine {
  kind: CounterpartyKind
  id: string
  name: string
  voen: string | null
  finTail: string | null
  live: number
  total: number
  pending: number
  monthly: Array<{ currency: string; amount: number }>
  debt: Array<{ currency: string; debt: number }> | null
  next: CounterpartyNext | null
  lastEnded: string | null
  /** The last check of the company's VÖEN in the tax registry (2026-12-04); null — never checked, or a person. */
  taxCheck?: { checkedAt: string; questions: number } | null
}

const FILTERS: CounterpartyFilter[] = ["all", "companies", "people", "debt", "notLive"]
const FILTER_KEYS: Record<CounterpartyFilter, string> = {
  all: "filterAll",
  companies: "filterCompanies",
  people: "filterPeople",
  debt: "filterDebt",
  notLive: "filterNotLive",
}

export const counterpartyHref = (line: { kind: CounterpartyKind; id: string }) =>
  `/contracts/counterparties/${line.kind === "company" ? "company" : "person"}/${encodeURIComponent(line.id)}`

const ROW_GRID = "md:grid-cols-[minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1.3fr)]"
const ROW_GRID_NO_DEBT = "md:grid-cols-[minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1.3fr)]"

function initials(name: string): string {
  const words = name.replace(/[«»"']/g, " ").split(/\s+/).filter((word) => word && !/^(MMC|ASC|QSC|LLC|OOO|ООО|ИП)$/i.test(word))
  return words.slice(0, 2).map((word) => word.charAt(0).toLocaleUpperCase()).join("") || "—"
}

export function CounterpartyList() {
  const t = useTranslations("counterparties") as unknown as Translate
  const locale = useLocale()
  const router = useRouter()
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role ?? null
  // a contract is made by whoever edits contracts; a reader is not offered the button the wizard would refuse
  const canWrite = Boolean(role && checkPermission(role as Role, "contracts", "write"))
  const [query, setQuery] = useState("")
  const [asked, setAsked] = useState("")
  const [filter, setFilter] = useState<CounterpartyFilter>("all")
  const [state, setState] = useState<{ lines: CounterpartyLine[]; debtShown: boolean } | "loading" | "failed">("loading")

  // A search is asked of the server: a whole FİN finds a person by the blind index, which no screen can do.
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query.trim()), 300)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let alive = true
    fetch(`/api/v1/contracts/counterparties${asked ? `?q=${encodeURIComponent(asked)}` : ""}`)
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => null) }))
      .catch(() => ({ ok: false, json: null }))
      .then(({ ok, json }) => {
        if (!alive) return
        if (!ok || !json?.success) return setState("failed")
        setState({ lines: json.data.counterparties ?? [], debtShown: json.data.debtShown === true })
      })
    return () => { alive = false }
  }, [asked])

  const lines = useMemo(() => (state === "loading" || state === "failed" ? [] : state.lines), [state])
  const debtShown = state !== "loading" && state !== "failed" && state.debtShown
  const filters = FILTERS.filter((id) => id !== "debt" || debtShown)
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((id) => [id, lines.filter((line) => counterpartyMatches(line, id)).length])), [lines])
  const shown = lines.filter((line) => counterpartyMatches(line, filter))
  /** Nobody at all — not a search that found nobody: the page explains itself instead of drawing an empty table. */
  const none = state !== "loading" && state !== "failed" && lines.length === 0 && !asked && !query.trim()
  const tools = state !== "loading" && !none

  const day = (value: string) => formatDate(value, locale, { day: "2-digit", month: "2-digit", year: "numeric" })
  const money = (amount: number, currency: string) => `${moneyText(amount)} ${currency}`

  const contractsCell = (line: CounterpartyLine) =>
    line.live > 0 ? (
      <>
        <span className="font-semibold">{t("liveCount", { count: line.live })}</span>
        <span className="block text-xs text-muted-foreground">{t("totalCount", { count: line.total })}</span>
      </>
    ) : (
      <>
        <span className="inline-flex rounded-md border bg-muted px-1.5 py-px text-xs font-semibold text-muted-foreground">{t("noneLive")}</span>
        <span className="block text-xs text-muted-foreground">
          {line.pending > 0 ? t("pendingCount", { count: line.pending }) : line.lastEnded ? t("endedOn", { date: day(line.lastEnded) }) : t("totalCount", { count: line.total })}
        </span>
      </>
    )

  const monthlyCell = (line: CounterpartyLine) =>
    line.monthly.length === 0 ? <span className="text-muted-foreground">—</span> : (
      <span className="whitespace-nowrap tabular-nums">
        {line.monthly.map((entry) => <span key={entry.currency} className="block">{money(entry.amount, entry.currency)}</span>)}
      </span>
    )

  const debtCell = (line: CounterpartyLine) => {
    const owed = (line.debt ?? []).filter((entry) => entry.debt > 0)
    // Nothing owed: «0,00» in the currency it was invoiced in; nothing invoiced at all is «—», not «0,00 AZN» — a USD
    // contract read as a zero in manats (prod walk 2026-12-04).
    if (owed.length === 0) {
      const invoiced = line.debt ?? []
      return <span className="tabular-nums text-muted-foreground">{invoiced.length > 0 ? invoiced.map((entry) => money(0, entry.currency)).join(" · ") : "—"}</span>
    }
    return (
      <span className="whitespace-nowrap font-semibold tabular-nums text-red-700 dark:text-red-400" data-testid={`counterparty-debt-${line.id}`}>
        {owed.map((entry) => <span key={entry.currency} className="block">{money(entry.debt, entry.currency)}</span>)}
      </span>
    )
  }

  const nextCell = (line: CounterpartyLine) => {
    const next = line.next
    if (!next) return <span className="text-muted-foreground">—</span>
    if (next.kind === "end") {
      return (
        <>
          <span className="tabular-nums">{day(next.date)}</span>
          <span className="block text-xs text-muted-foreground">{t("nextEnd", { number: next.contractNumber ?? "—" })}</span>
        </>
      )
    }
    return (
      <>
        <span className={cn("tabular-nums", next.overdue && "font-semibold text-red-700 dark:text-red-400")}>{day(next.date)}</span>
        <span className="block text-xs text-muted-foreground">
          {next.label}
          {next.contractNumber ? ` · ${next.contractNumber}` : ""}
          {next.overdue ? ` · ${t("overdueShort")}` : ""}
        </span>
      </>
    )
  }

  return (
    <div className="space-y-5" data-testid="counterparties-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {tools && canWrite && (
          <Button asChild>
            <Link href="/contracts/new" data-testid="counterparties-new-contract"><Plus className="mr-1 h-4 w-4" />{t("newContract")}</Link>
          </Button>
        )}
      </div>

      {tools && <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_16rem]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("search")} className="pl-8" data-testid="counterparties-search" aria-label={t("search")} />
        </div>
        {/* On a phone the filter is one list beside the search; from md the buttons. */}
        <select
          className="h-9 rounded-md border border-input bg-background px-2 text-sm font-semibold md:hidden"
          value={filter}
          onChange={(event) => setFilter(event.target.value as CounterpartyFilter)}
          aria-label={t("filterLabel")}
          data-testid="counterparties-filter-select"
        >
          {filters.map((id) => <option key={id} value={id}>{`${t(FILTER_KEYS[id])} · ${counts[id] ?? 0}`}</option>)}
        </select>
        <div className="hidden flex-wrap gap-1 md:flex" role="group" aria-label={t("filterLabel")}>
          {filters.map((id) => (
            <Button key={id} type="button" size="sm" variant={filter === id ? "selected" : "outline"} aria-pressed={filter === id} onClick={() => setFilter(id)} data-testid={`counterparties-filter-${id}`}>
              {t(FILTER_KEYS[id])} <span className="ml-1 opacity-70">{counts[id] ?? 0}</span>
            </Button>
          ))}
        </div>
      </div>}

      {state === "loading" ? (
        <div className="flex justify-center py-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
      ) : state === "failed" ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-destructive">{t("loadFailed")}</p>
      ) : none ? (
        <section className="flex flex-col items-center gap-5 rounded-xl border bg-card px-5 py-8 text-center" data-testid="counterparties-first">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight">{t("firstTitle")}</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">{t("firstText")}</p>
          </div>
          <ol className="grid w-full max-w-4xl gap-4 text-left sm:grid-cols-3 sm:gap-0 sm:divide-x">
            {([["step1", "step1Text"], ["step2", "step2Text"], ["step3", debtShown ? "step3Text" : "step3TextNoDebt"]] as const).map(([title, text], index) => (
              <li key={title} className="flex gap-3 sm:block sm:px-5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{index + 1}</span>
                <span className="min-w-0 sm:mt-2 sm:block">
                  <span className="block text-[15px] font-bold">{t(title)}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{t(text)}</span>
                </span>
              </li>
            ))}
          </ol>
          {canWrite ? (
            <div className="flex flex-col items-center gap-1.5">
              <Button asChild size="lg">
                <Link href="/contracts/new" data-testid="counterparties-first-contract"><Plus className="mr-1 h-4 w-4" />{t("firstButton")}</Link>
              </Button>
              <span className="text-xs text-muted-foreground">{t("firstNote")}</span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t("firstReader")}</p>
          )}
        </section>
      ) : lines.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground" data-testid="counterparties-empty">
          {t("emptySearch")}
        </div>
      ) : (
        <div className="rounded-xl border bg-card">
          <div className={cn(debtShown ? ROW_GRID : ROW_GRID_NO_DEBT, "hidden gap-x-4 border-b px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:grid")}>
            <span>{t("colParty")}</span>
            <span>{t("colContracts")}</span>
            <Hint text={t("monthlyHint")}><span className="w-fit cursor-help underline decoration-dotted underline-offset-2">{t("colMonthly")}</span></Hint>
            {debtShown && <span>{t("colDebt")}</span>}
            <span>{t("colNext")}</span>
          </div>
          {shown.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">{t("emptyFilter")}</p>}
          {shown.map((line) => (
            <div
              key={`${line.kind}:${line.id}`}
              role="link"
              tabIndex={0}
              onClick={() => router.push(counterpartyHref(line))}
              onKeyDown={(event) => { if (event.key === "Enter") router.push(counterpartyHref(line)) }}
              className={cn(debtShown ? ROW_GRID : ROW_GRID_NO_DEBT, "grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-b px-4 py-3 text-sm last:border-b-0 hover:bg-muted/50 md:items-start")}
              data-testid={`counterparty-${line.kind}-${line.id}`}
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center border bg-muted text-xs font-bold text-muted-foreground", line.kind === "person" ? "rounded-full" : "rounded-lg")}>{initials(line.name)}</span>
                <span className="min-w-0">
                  <Link href={counterpartyHref(line)} className="font-semibold hover:underline" onClick={(event) => event.stopPropagation()}>{line.name}</Link>
                  <span className="block text-xs text-muted-foreground">
                    {line.kind === "company" ? `${line.voen ? `VÖEN ${line.voen} · ` : ""}${t("kindCompany")}` : `${line.finTail ? `FİN ${line.finTail} · ` : ""}${t("kindPerson")}`}
                  </span>
                  {line.taxCheck && <TaxMark check={line.taxCheck} day={day} />}
                </span>
              </div>
              {/* phone: how many live, on the right of the name */}
              <span className="justify-self-end md:hidden">
                <span className={cn("rounded-md px-1.5 py-px text-xs font-semibold", line.live > 0 ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>{line.live}</span>
              </span>
              <div className="hidden md:block">{contractsCell(line)}</div>
              <div className="col-span-2 flex flex-wrap gap-x-3 text-xs md:col-span-1 md:block md:text-sm">
                <span className="md:hidden text-muted-foreground">{t("colMonthly")}:</span>
                {monthlyCell(line)}
              </div>
              {debtShown && (
                <div className="col-span-2 flex flex-wrap gap-x-3 text-xs md:col-span-1 md:block md:text-sm">
                  <span className="md:hidden text-muted-foreground">{t("colDebt")}:</span>
                  {debtCell(line)}
                </div>
              )}
              <div className="col-span-2 text-xs md:col-span-1 md:text-sm">{nextCell(line)}</div>
            </div>
          ))}
        </div>
      )}

      {lines.length > 0 && (
        <div className="space-y-1.5 text-xs text-muted-foreground">
          <p className="flex items-start gap-1.5" data-testid="counterparties-origin"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t(canWrite ? "footOrigin" : "footOriginReader")}</p>
          <p>
            {t("footCurrencies")}
            {debtShown ? ` ${t("footDebt")}` : ""}
          </p>
        </div>
      )}
    </div>
  )
}

/** The last tax check, under the company's name: green — no questions; amber — some; grey — older than 30 days. */
function TaxMark({ check, day }: { check: { checkedAt: string; questions: number }; day: (iso: string) => string }) {
  const t = useTranslations("taxCheck") as unknown as Translate
  const old = checkIsOld(check.checkedAt)
  const date = day(check.checkedAt)
  const Icon = check.questions > 0 ? AlertTriangle : ShieldCheck
  return (
    <Hint text={t("listHint")}>
      <span
        className={cn(
          "mt-1 inline-flex w-fit items-center gap-1 rounded-md px-1.5 py-px text-xs font-medium",
          check.questions > 0
            ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
            : old
              ? "bg-muted text-muted-foreground"
              : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
        )}
        data-testid="counterparty-tax-mark"
      >
        <Icon className="h-3 w-3" aria-hidden />
        {check.questions > 0 ? t("listAsk", { count: check.questions, date }) : old ? t("listOld", { date }) : t("listOk", { date })}
      </span>
    </Hint>
  )
}

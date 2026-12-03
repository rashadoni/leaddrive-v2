"use client"

/**
 * «Договоры» on the company card (owner 2026-12-02, mock «Договор после подписи», «Давай»): every
 * contract of this client, what it owes on them and what ends soon. The figures are per currency —
 * currencies are never added together (src/lib/contract-lifecycle/list-stats.ts).
 *
 * The tab shows only for someone who reads contracts: the component reads the list first and
 * tells the page whether there is anything to show (`onAvailable`).
 *
 * The same tab stands on a private person's contact card (owner 2026-12-02, «Договор с физлицом по FİN»):
 * the contracts made with them by FİN, their debt, and «Новый договор» for them.
 */
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { moneyText } from "@/lib/clm/contract-documents"
import { contractListStats, currencyFiguresText, isContractLive } from "@/lib/contract-lifecycle/list-stats"
import { contractTypeLabel } from "@/lib/clm/contract-type-label"

type Translate = (key: string, values?: Record<string, string | number>) => string

interface Row {
  id: string
  contractNumber: string | null
  title: string | null
  type: string | null
  status: string
  valueAmount: number | string | null
  currency: string | null
  startDate: string | null
  endDate: string | null
  autoRenew?: boolean | null
}

export const STATUS_KEYS: Record<string, string> = {
  draft: "statusDraft",
  pending_approval: "statusPendingApproval",
  approved: "statusApproved",
  rejected: "statusRejected",
  cancelled: "statusCancelled",
  active: "statusActive",
  expired: "statusExpired",
  renewed: "statusRenewed",
  renewing: "statusRenewing",
  terminated: "statusTerminated",
}

const ROW_GRID = "md:grid-cols-[minmax(0,1.4fr)_9rem_minmax(0,1.2fr)_9rem]"

/** Whose contracts these are: a company's, or a private person's (a contact). */
export type ContractParty = { kind: "company" | "contact"; id: string }

const partyQuery = (party: ContractParty) => `${party.kind === "company" ? "companyId" : "contactId"}=${encodeURIComponent(party.id)}`

/** Read whether this person may see the party's contracts, and how many there are. */
export function usePartyContracts(party: ContractParty) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [available, setAvailable] = useState(false)
  const query = partyQuery(party)
  useEffect(() => {
    let alive = true
    fetch(`/api/v1/contracts?${query}&limit=200`)
      .then(async (res) => {
        if (!alive) return
        if (!res.ok) { setAvailable(false); setRows([]); return }
        const json = await res.json().catch(() => null)
        setRows(Array.isArray(json?.data?.contracts) ? json.data.contracts : [])
        setAvailable(true)
      })
      .catch(() => { if (alive) { setAvailable(false); setRows([]) } })
    return () => { alive = false }
  }, [query])
  return { rows, available }
}

/** The company card's tab. */
export function useCompanyContracts(companyId: string) {
  return usePartyContracts({ kind: "company", id: companyId })
}

export function CompanyContracts({ companyId, rows }: { companyId: string; rows: Row[] | null }) {
  return <PartyContracts party={{ kind: "company", id: companyId }} rows={rows} />
}

export function PartyContracts({ party, rows }: { party: ContractParty; rows: Row[] | null }) {
  const t = useTranslations("companyContracts") as unknown as Translate
  const tc = useTranslations("contracts") as unknown as Translate
  const locale = useLocale()
  const [debt, setDebt] = useState<Array<{ currency: string; debt: number }> | null | undefined>(undefined)

  const query = partyQuery(party)
  useEffect(() => {
    fetch(`/api/v1/contracts/debt?${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setDebt(json?.data ? json.data.debt : null))
      .catch(() => setDebt(null))
  }, [query])

  const list = useMemo(() => (rows ?? []).map((row) => ({ ...row, valueAmount: row.valueAmount === null ? null : Number(row.valueAmount) })), [rows])
  const stats = useMemo(() => contractListStats(list), [list])
  const nextEnd = useMemo(() => {
    const ends = list.filter((row) => isContractLive(row) && row.endDate && !row.autoRenew).map((row) => row.endDate!).sort()
    return ends[0] ?? null
  }, [list])
  const day = (value: string) => formatDate(value, locale, { day: "2-digit", month: "2-digit", year: "numeric" })
  // Sums as the card and the list write them («9 300,00 AZN»), not «9 300 ₼» (audit 2026-12-03).
  const money = (amount: number, currency: string) => `${moneyText(amount)} ${currency}`

  if (rows === null) return <div className="flex justify-center py-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>

  return (
    <div className="space-y-4" data-testid="company-contracts">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border bg-card p-3">
          <div className="text-xs font-semibold text-muted-foreground">{t("live")}</div>
          <div className="mt-1 text-lg font-bold">{stats.activeCount}</div>
        </div>
        <div className="rounded-xl border bg-card p-3">
          <div className="text-xs font-semibold text-muted-foreground">{t("debt")}</div>
          <div className="mt-1 text-lg font-bold" data-testid="company-contracts-debt">
            {debt === undefined ? "…" : debt === null ? "—" : debt.length === 0 ? money(0, "AZN") : debt.map((d) => money(d.debt, d.currency)).join(" · ")}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-3">
          <div className="text-xs font-semibold text-muted-foreground">{t("monthly")}</div>
          <div className="mt-1 text-lg font-bold">{currencyFiguresText(stats.byCurrency, "mrr")}</div>
          {/* A one-time sale spread over its months read as a monthly payment: say how the figure is made. */}
          <div className="mt-0.5 text-xs text-muted-foreground" data-testid="company-contracts-monthly-hint">{t("monthlyHint")}</div>
        </div>
        <div className="rounded-xl border bg-card p-3">
          <div className="text-xs font-semibold text-muted-foreground">{t("nextEnd")}</div>
          <div className="mt-1 text-lg font-bold">{nextEnd ? day(nextEnd) : "—"}</div>
        </div>
      </div>

      <div className="flex justify-end">
        <Button asChild size="sm"><Link href={`/contracts/new?${party.kind === "company" ? "company" : "contact"}=${encodeURIComponent(party.id)}`}><Plus className="mr-1 h-4 w-4" />{t("new")}</Link></Button>
      </div>

      {list.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">{t(party.kind === "company" ? "empty" : "emptyPerson")}</p>
      ) : (
        // On a phone each contract is a card of two lines (number · status, term · amount), so no
        // figure is cut and nothing scrolls sideways; from md it is a table of the same fields.
        <div className="rounded-xl border bg-card">
          <div className={cn(ROW_GRID, "hidden gap-x-3 border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:grid")}>
            <span>{t("colContract")}</span>
            <span>{t("colStatus")}</span>
            <span>{t("colTerm")}</span>
            <span className="text-right">{t("colAmount")}</span>
          </div>
          {list.map((row) => (
            <div key={row.id} className={cn(ROW_GRID, "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b px-3 py-2.5 text-sm last:border-b-0")} data-testid={`company-contract-${row.id}`}>
              <div className="min-w-0">
                <Link href={`/contracts/${row.id}`} className="font-semibold text-primary hover:underline">{row.contractNumber || row.title || "—"}</Link>
                <div className="text-xs text-muted-foreground">{contractTypeLabel(tc, row.type)}</div>
              </div>
              <span className={cn("justify-self-end rounded-md px-1.5 py-px text-xs font-semibold md:justify-self-start", isContractLive(row) ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
                {STATUS_KEYS[row.status] ? tc(STATUS_KEYS[row.status]) : row.status}
              </span>
              <span className="text-xs text-muted-foreground md:text-foreground">
                {row.endDate ? t(row.autoRenew ? "untilRenews" : "until", { date: day(row.endDate) }) : t("noEnd")}
              </span>
              <span className="whitespace-nowrap text-right tabular-nums">
                {row.valueAmount === null ? "—" : money(Number(row.valueAmount), row.currency || "AZN")}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

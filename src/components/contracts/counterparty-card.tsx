"use client"

/**
 * A counterparty's card in «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): four
 * figures, the contracts, the requisites (a company) or the identity document (a private person), and the open
 * deadlines of their contracts. A company also shows its last check in the tax registry, with «Проверить снова»
 * (2026-12-04, mock «Проверка, реквизиты, документы»).
 *
 * Built from what the contracts module already answers: the contracts list by `companyId` / `contactId`, the debt
 * route, the deadlines route — the same figures as the «Договоры» tab of a CRM company card. Debt is drawn only with
 * Finance on: without it there are no invoices to owe on. With CRM on, «Открыть в CRM» leads to the CRM's card.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronLeft, Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { PersonDocumentPanel } from "@/components/contacts/person-document-panel"
import { CounterpartyRequisites } from "@/components/contracts/counterparty-requisites"
import { TaxCheckPanel, type TaxCheckState } from "@/components/contracts/tax-check-panel"
import type { StoredTaxCheck } from "@/lib/clm/counterparty-check-store"
import { STATUS_KEYS, usePartyContracts } from "@/components/contracts/company-contracts"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { moneyText } from "@/lib/clm/contract-documents"
import { contractListStats, currencyFiguresText, isContractLive } from "@/lib/contract-lifecycle/list-stats"
import { contractTypeLabel } from "@/lib/clm/contract-type-label"
import { useOrgModules } from "@/lib/client/use-org-modules"

type Translate = (key: string, values?: Record<string, string | number>) => string

interface Deadline {
  id: string
  contractId: string
  contractNumber: string | null
  label: string
  dueAt: string | null
  isOverdue: boolean
  party: string | null
  ownerName: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

export function CounterpartyCard({ kind, id }: { kind: "company" | "person"; id: string }) {
  const t = useTranslations("counterparties") as unknown as Translate
  const tc = useTranslations("contracts") as unknown as Translate
  const locale = useLocale()
  const modules = useOrgModules()
  const financeOn = modules.has("finance")
  const crmOn = modules.has("crm")
  const party = useMemo(() => ({ kind: kind === "company" ? ("company" as const) : ("contact" as const), id }), [kind, id])
  const { rows } = usePartyContracts(party)

  const [header, setHeader] = useState<{ name: string; phone?: string | null; email?: string | null } | "loading" | "missing">("loading")
  // «через N дней» counts from when the card opened, not from each render.
  const [now] = useState(() => Date.now())
  const [editing, setEditing] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [debt, setDebt] = useState<Array<{ currency: string; debt: number }> | null | undefined>(undefined)
  const [deadlines, setDeadlines] = useState<Deadline[] | null>(null)
  // The last check of the company's VÖEN in the tax registry; null — the card has no VÖEN to check.
  const [voen, setVoen] = useState<string | null>(null)
  const [canCheck, setCanCheck] = useState(false)
  const [taxCheck, setTaxCheck] = useState<TaxCheckState>({ state: "idle" })

  const partyParam = `${kind === "company" ? "companyId" : "contactId"}=${encodeURIComponent(id)}`

  useEffect(() => {
    let alive = true
    const url = kind === "company"
      ? `/api/v1/contracts/counterparties/companies/${encodeURIComponent(id)}`
      : `/api/v1/contracts/counterparties/people/${encodeURIComponent(id)}`
    fetch(url)
      .then(async (res) => ({ ok: res.ok, json: await res.json().catch(() => null) }))
      .catch(() => ({ ok: false, json: null }))
      .then(({ ok, json }) => {
        if (!alive) return
        if (!ok || !json?.success) return setHeader("missing")
        if (kind === "company") {
          setHeader({ name: json.data.company?.name ?? "—" })
          setCanEdit(json.data.canEdit === true)
          setVoen(typeof json.data.company?.voen === "string" && /^\d{10}$/.test(json.data.company.voen) ? json.data.company.voen : null)
          setCanCheck(json.data.canCheck === true)
          setTaxCheck(json.data.taxCheck ? { state: "done", check: json.data.taxCheck as StoredTaxCheck } : { state: "idle" })
        } else {
          const person = json.data.person ?? {}
          setHeader({ name: person.fullName ?? "—", phone: person.phone ?? null, email: person.email ?? null })
        }
      })
    return () => { alive = false }
  }, [kind, id])

  useEffect(() => {
    // Without Finance the tile is not drawn, and the debt is not asked.
    if (!financeOn) return
    fetch(`/api/v1/contracts/debt?${partyParam}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setDebt(json?.data ? json.data.debt : null))
      .catch(() => setDebt(null))
  }, [partyParam, financeOn])

  useEffect(() => {
    fetch(`/api/v1/contract-milestones?open=1&pageSize=50&${partyParam}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setDeadlines(Array.isArray(json?.data) ? json.data : []))
      .catch(() => setDeadlines([]))
  }, [partyParam])

  const recheck = async () => {
    if (!voen) return
    setTaxCheck({ state: "busy" })
    const res = await fetch("/api/v1/contracts/wizard/registry-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voen }),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    if (res?.ok && json?.success && json.data.check) setTaxCheck({ state: "done", check: json.data.check as StoredTaxCheck })
    else setTaxCheck(json?.code === "NOT_FOUND" ? { state: "notfound" } : { state: "unavailable" })
  }

  // A person's own contracts: the list by `contactId` also names the ones where they stood for a company.
  const list = useMemo(
    () =>
      (rows ?? [])
        .filter((row) => kind === "company" || !(row as { companyId?: string | null }).companyId)
        .map((row) => ({ ...row, valueAmount: row.valueAmount === null ? null : Number(row.valueAmount) })),
    [rows, kind],
  )
  const stats = useMemo(() => contractListStats(list), [list])
  const nextEnd = useMemo(() => list.filter((row) => isContractLive(row) && row.endDate && !row.autoRenew).map((row) => row.endDate!).sort()[0] ?? null, [list])
  const firstDeadline = (deadlines ?? []).find((d) => d.dueAt) ?? null

  const day = (value: string) => formatDate(value, locale, { day: "2-digit", month: "2-digit", year: "numeric" })
  const money = (amount: number, currency: string) => `${moneyText(amount)} ${currency}`
  const daysTo = (value: string) => Math.ceil((new Date(value).getTime() - now) / DAY_MS)

  if (header === "missing") {
    return (
      <div className="space-y-4">
        <Link href="/contracts/counterparties" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />{t("title")}</Link>
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground" data-testid="counterparty-missing">{t("notFound")}</p>
      </div>
    )
  }

  const name = header === "loading" ? "" : header.name
  const newContractHref = `/contracts/new?${kind === "company" ? "company" : "contact"}=${encodeURIComponent(id)}`
  const crmHref = kind === "company" ? `/companies/${encodeURIComponent(id)}?tab=contracts` : `/contacts/${encodeURIComponent(id)}?tab=contracts`
  const tile = "min-w-0 rounded-xl border bg-card p-3"
  const panel = "flex min-w-0 flex-col rounded-xl border bg-card"
  const panelHead = (title: string, hint: string, action?: ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
      <div className="min-w-0">
        <h2 className="text-base font-bold">{title}</h2>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {action}
    </div>
  )

  return (
    <div className="space-y-4" data-testid={`counterparty-card-${kind}`}>
      <Link href="/contracts/counterparties" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground" data-testid="counterparty-back"><ChevronLeft className="h-4 w-4" />{t("title")}</Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            <span className="break-words" data-testid="counterparty-name">{name || <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}</span>
            <span className="rounded-md border bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{t(kind === "company" ? "chipCompany" : "chipPerson")}</span>
          </h1>
          {crmOn && <Link href={crmHref} className="text-sm text-primary hover:underline" data-testid="counterparty-crm-link">{t("openInCrm")}</Link>}
        </div>
        <div className="flex flex-wrap gap-2">
          {kind === "company" && canEdit && !editing && (
            <Button type="button" variant="outline" onClick={() => setEditing(true)} data-testid="counterparty-edit">{t("editRequisites")}</Button>
          )}
          <Button asChild><Link href={newContractHref} data-testid="counterparty-new-contract"><Plus className="mr-1 h-4 w-4" />{t("newContract")}</Link></Button>
        </div>
      </div>

      <div className={cn("grid grid-cols-2 gap-3", financeOn ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
        <div className={tile}>
          <div className="text-xs font-semibold text-muted-foreground">{t("tileLive")}</div>
          <div className="mt-1 text-lg font-bold">{rows === null ? "…" : stats.activeCount}</div>
          <div className="text-xs text-muted-foreground">{t("totalCount", { count: list.length })}</div>
        </div>
        <div className={tile}>
          <Hint text={t("monthlyHint")}><span className="w-fit cursor-help text-xs font-semibold text-muted-foreground underline decoration-dotted underline-offset-2">{t("colMonthly")}</span></Hint>
          <div className="mt-1 text-lg font-bold">{rows === null ? "…" : stats.byCurrency.some((figures) => figures.mrr > 0) ? currencyFiguresText(stats.byCurrency.filter((figures) => figures.mrr > 0), "mrr") : "—"}</div>
        </div>
        {financeOn && (
          <div className={tile} data-testid="counterparty-debt">
            <div className="text-xs font-semibold text-muted-foreground">{t("colDebt")}</div>
            <div className={cn("mt-1 text-lg font-bold", (debt ?? []).some((d) => d.debt > 0) && "text-red-700 dark:text-red-400")}>
              {debt === undefined ? "…" : debt === null ? "—" : debt.length === 0 ? "—" : debt.map((d) => money(d.debt, d.currency)).join(" · ")}
            </div>
          </div>
        )}
        <div className={tile} data-testid="counterparty-next">
          <div className="text-xs font-semibold text-muted-foreground">{t(firstDeadline ? "tileNext" : "tileNextEnd")}</div>
          {firstDeadline?.dueAt ? (
            <>
              <div className={cn("mt-1 text-lg font-bold", firstDeadline.isOverdue && "text-red-700 dark:text-red-400")}>{day(firstDeadline.dueAt)}</div>
              <div className="truncate text-xs text-muted-foreground">{firstDeadline.label}{firstDeadline.isOverdue ? ` · ${t("overdueShort")}` : ""}</div>
            </>
          ) : (
            <div className="mt-1 text-lg font-bold">{nextEnd ? day(nextEnd) : "—"}</div>
          )}
        </div>
      </div>

      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <section className={panel} data-testid="counterparty-contracts">
          {panelHead(t("contracts"), t("contractsHint"))}
          <div className="flex-1 px-4 py-2">
            {rows === null ? (
              <div className="flex justify-center py-6 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
            ) : list.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">{t("noContracts")}</p>
            ) : (
              list.map((row) => (
                <div key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b py-2.5 text-sm last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                  <div className="min-w-0">
                    <Link href={`/contracts/${row.id}`} className="font-semibold text-primary hover:underline">{row.contractNumber || row.title || "—"}</Link>
                    <span className="text-muted-foreground"> · {contractTypeLabel(tc, row.type)}</span>
                    <div className="text-xs text-muted-foreground">
                      {row.startDate ? day(row.startDate) : "—"} — {row.endDate ? day(row.endDate) : t("noEnd")}
                      {row.autoRenew && isContractLive(row) ? ` · ${t("renewsItself")}` : ""}
                    </div>
                  </div>
                  <span className="hidden whitespace-nowrap text-right font-semibold tabular-nums sm:block">
                    {row.valueAmount === null ? "—" : money(Number(row.valueAmount), row.currency || "AZN")}
                  </span>
                  <span className={cn("justify-self-end rounded-md px-1.5 py-px text-xs font-semibold", isContractLive(row) ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
                    {STATUS_KEYS[row.status] ? tc(STATUS_KEYS[row.status]) : row.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        {kind === "company" ? (
          <section className={panel}>
            {panelHead(t("requisites"), t("requisitesHint"))}
            <div className="flex-1 p-4">
              <CounterpartyRequisites
                companyId={id}
                editing={editing}
                onEditingChange={setEditing}
                onSaved={(next) => setHeader((current) => (current === "loading" || current === "missing" ? current : { ...current, name: next }))}
              />
            </div>
          </section>
        ) : (
          <section className={panel}>
            {panelHead(t("person"), t("personHint"))}
            <div className="flex-1 space-y-3 p-4">
              {header !== "loading" && (
                <PersonDocumentPanel contactId={id} contactName={header.name} endpoint={`/api/v1/contracts/counterparties/people/${encodeURIComponent(id)}/identity`} />
              )}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">{t("field_mobile")}</dt>
                <dd className="font-medium" data-testid="counterparty-phone">{header !== "loading" && header.phone ? header.phone : "—"}</dd>
                <dt className="text-muted-foreground">{t("field_email")}</dt>
                <dd className="min-w-0 break-words font-medium">{header !== "loading" && header.email ? header.email : "—"}</dd>
              </dl>
              <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{t("personSigns")}</p>
            </div>
          </section>
        )}
      </div>

      {kind === "company" && voen && (
        <div data-testid="counterparty-tax-check">
          <TaxCheckPanel value={taxCheck} layout="wide" where="card" onRecheck={canCheck ? recheck : undefined} />
        </div>
      )}

      <section className={panel} data-testid="counterparty-deadlines">
        {panelHead(t("deadlines"), t("deadlinesHint"))}
        <div className="px-4 py-2">
          {deadlines === null ? (
            <div className="flex justify-center py-6 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : deadlines.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">{t("noDeadlines")}</p>
          ) : (
            deadlines.map((d) => {
              const left = d.dueAt ? daysTo(d.dueAt) : null
              return (
                <div key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b py-2.5 text-sm last:border-b-0" data-testid={`counterparty-deadline-${d.id}`}>
                  <div className="min-w-0">
                    <span className="font-semibold">{d.dueAt ? `${day(d.dueAt)} · ` : ""}{d.label}</span>
                    <div className="text-xs text-muted-foreground">
                      <Link href={`/contracts/${d.contractId}`} className="hover:underline">{d.contractNumber ?? "—"}</Link>
                      {" · "}
                      {t(d.party === "counterparty" ? "partyTheirs" : "partyOurs")}
                      {d.ownerName ? ` · ${t("ownerWatches", { name: d.ownerName })}` : ""}
                    </div>
                  </div>
                  <span className={cn(
                    "whitespace-nowrap rounded-md px-1.5 py-px text-xs font-semibold",
                    d.isOverdue ? "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300" : left !== null && left <= 7 ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300" : "bg-muted text-muted-foreground",
                  )}>
                    {d.isOverdue ? t("overdue") : left === null ? t("byEvent") : left <= 0 ? t("today") : t("inDays", { count: left })}
                  </span>
                </div>
              )
            })
          )}
        </div>
      </section>
    </div>
  )
}

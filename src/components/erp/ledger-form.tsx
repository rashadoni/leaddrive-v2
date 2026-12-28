"use client"

/**
 * The standard reports in the program's own form (ERP card 028, rules D-7.1–D-7.9): the period with its quick choice, the
 * organization, the account; «Показать настройки» with «Группировка», «Отбор», «Показатели»; the settings kept under a
 * name; from a sum — into the report that says what it is made of.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react"
import { DrillMenu, drillAt, type DrillAt } from "@/components/erp/ledger-parts"
import { SavedActions, SavedDialogs, useSavedSettings, type SavedOpen } from "@/components/erp/ledger-saved"
import { PinnedNote } from "@/components/erp/change-ban"
import { pinnedOf, quickPeriods, REPORTS_PAGE, useLedgerWords, type LedgerDraft, type LedgerWork, type QuickPeriod } from "@/components/erp/ledger-state"
import { SearchChoice } from "@/components/erp/operation-parts"
import { ReportDay, ReportFrame } from "@/components/erp/report-frame"
import { erpRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import type { ChartAccount } from "@/lib/erp/chart"
import { aboutKinds, FILTER_OPS, ofOneAccount, usualGroup, type FilterOp, type ReportFilter } from "@/lib/erp/ledger-reports"
import { aboutText, ledgerSheet, type LedgerSheetRow } from "@/lib/erp/ledger-sheet"
import type { AboutChoice } from "@/lib/erp/operation-about-store"
import { formatDate } from "@/lib/format-date"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

const FIELD = "h-9 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
const FOUND = 12

/** «Декабрь 2026», «4-й квартал 2026», «2026 год». */
export function usePeriodName(): (one: QuickPeriod) => string {
  const t = useTranslations("erpReports.quick")
  const locale = useLocale()
  return (one) => (one.kind === "month" ? formatDate(`${one.from}T00:00:00Z`, locale, { month: "long", year: "numeric", timeZone: "UTC" }) : t(one.kind, { year: String(one.year), part: one.part }))
}

/** «Счет»: typed by its number or its name, a parent account offers its subaccounts. */
export function AccountPick({ accounts, value, onPick, id, small = true, testId = "report-account" }: { accounts: readonly ChartAccount[]; value: string; onPick: (code: string) => void; id?: string; small?: boolean; testId?: string }) {
  const t = useTranslations("erpReports.settings")
  const [search, setSearch] = useState("")
  const found = useMemo(() => {
    const typed = search.trim(), words = foldWallText(typed)
    const own = accounts.filter((one) => one.code.length > 2 || one.offBalance)
    return words ? [...own.filter((one) => one.code.startsWith(typed)), ...own.filter((one) => !one.code.startsWith(typed) && foldWallText(one.name).includes(words))] : own.filter((one) => value && one.code.startsWith(value.split(".")[0]))
  }, [accounts, search, value])
  const chosen = accounts.find((one) => one.code === value)
  return (
    <SearchChoice id={id} label={t("account")} placeholder={t("pickAccount")} find={t("findAccount")} small={small} testId={testId} more={found.length > FOUND} onSearch={setSearch} onPick={onPick}
      options={found.slice(0, FOUND).map((one) => ({ key: one.code, lead: one.code, name: one.name }))} chosen={chosen && <><b className="tabular-nums">{chosen.code}</b> {chosen.name}</>} />
  )
}

export function LedgerForm({ work, looks }: { work: LedgerWork; looks?: ReactNode }) {
  const t = useTranslations("erpReports")
  const { words, locale } = useLedgerWords()
  const { report, start, draft, formed, chart } = work
  const nameOf = usePeriodName()
  const quick = useMemo(() => (start ? quickPeriods(start.today) : []), [start])
  const [menu, setMenu] = useState<DrillAt | null>(null)
  const kept = useSavedSettings(work)
  const [saved, setSaved] = useState<SavedOpen>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const sheet = useMemo(() => (formed ? ledgerSheet(formed.data, words, locale) : null), [formed, locale, words])
  const kinds = useMemo(() => [...new Set((start?.accounts ?? []).flatMap((one) => one.subkonto.map((about) => about.kind)))].sort((a, b) => words.about(a).localeCompare(words.about(b))), [start, words])
  const at = quick.findIndex((one) => one.from === draft?.from && one.to === draft?.to)
  const figure = (row: LedgerSheetRow, text: string) => (row.drill?.account && report !== "card"
    ? <button type="button" className="rounded px-1 hover:bg-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-haspopup="menu" data-testid="report-figure"
      onClick={(event) => setMenu(drillAt(row.drill!, event.currentTarget))}>{text}</button> : text)
  return (
    <>
      <ReportFrame
        title={t(`names.${report}`)} back={{ href: REPORTS_PAGE, label: t("allReports") }} looks={looks}
        period={(
          <>
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label={t("period")}>
              <ReportDay id="report-from" label={t("period")} value={draft?.from ?? ""} onChange={(from) => work.change({ from })} />
              <ReportDay id="report-to" label="–" value={draft?.to ?? ""} onChange={(to) => work.change({ to })} />
              <select value={at < 0 ? "" : String(at)} onChange={(event) => { const one = quick[Number(event.target.value)]; if (one && event.target.value) work.change({ from: one.from, to: one.to }) }} aria-label={t("quick.label")} className={FIELD} data-testid="report-quick">
                <option value="">{t("quick.label")}</option>
                {quick.map((one, index) => <option key={`${one.kind}|${one.from}`} value={index}>{nameOf(one)}</option>)}
              </select>
            </span>
            {ofOneAccount(report) && <span className="inline-flex items-center gap-2 text-sm font-medium"><label htmlFor="report-account-field">{t("settings.account")}</label><span className="block w-72 max-w-[70vw]"><AccountPick id="report-account-field" accounts={start?.accounts ?? []} value={draft?.settings.account ?? ""} onPick={(account) => work.set({ account, group: null, filters: [] })} /></span></span>}
            {report === "subkonto" && (
              <label className="inline-flex items-center gap-2 text-sm font-medium">{t("settings.about")}
                <select value={draft?.settings.about ?? ""} onChange={(event) => work.set({ about: event.target.value, filters: [] })} className={cn(FIELD, "min-w-44")} data-testid="report-about">
                  <option value="">{t("settings.pickAbout")}</option>{kinds.map((one) => <option key={one} value={one}>{words.about(one)}</option>)}
                </select>
              </label>
            )}
            <label className="inline-flex items-center gap-2 text-sm font-medium">{t("settings.organization")}
              <select value={draft?.organization ?? ""} onChange={(event) => work.change({ organization: event.target.value })} className={cn(FIELD, "min-w-44")} data-testid="report-organization">
                <option value="">{t("settings.allOrganizations")}</option>{start?.organizations.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </select>
            </label>
          </>
        )}
        above={start && work.formed && <PinnedNote until={pinnedOf(start, work.formed.asked.organization)} from={work.formed.asked.from} to={work.formed.asked.to} today={start.today} />}
        settings={draft && <LedgerSettings work={work} draft={draft} />}
        actions={<SavedActions kept={kept} onOpen={setSaved} />}
        ready={work.ready} sheet={sheet} stale={work.stale} busy={work.busy} failed={work.failed} onForm={() => work.form()} fileHref={work.file} figure={figure}
      />
      <SavedDialogs work={work} kept={kept} open={saved} onClose={() => setSaved(null)} />
      {menu && formed && <DrillMenu at={menu} from={formed.asked} report={report} accounts={chart} onClose={closeMenu} />}
    </>
  )
}

// «Показать настройки»

const TABS = ["group", "filter", "measures"] as const
function LedgerSettings({ work, draft }: { work: LedgerWork; draft: LedgerDraft }) {
  const t = useTranslations("erpReports.options")
  const { words } = useLedgerWords()
  const { report, chart, start } = work
  const { settings } = draft
  const [tab, setTab] = useState<(typeof TABS)[number]>(report === "card" ? "filter" : "group")
  /** What the account may be told apart by, and what is ticked, in its order. */
  const offered = ofOneAccount(report) && settings.account ? aboutKinds(chart, settings.account) : []
  const group = settings.group ?? (settings.account ? usualGroup(chart, report, settings.account) : [])
  const listed = [...group.filter((one) => offered.includes(one)), ...offered.filter((one) => !group.includes(one))]
  const quantity = report === "balance" ? false : [...chart.values()].some((one) => one.quantity && (!settings.account || one.code === settings.account || one.code.startsWith(`${settings.account}.`)))
  const move = (kind: string, by: number) => { const next = [...group]; const from = next.indexOf(kind); const to = from + by; if (from < 0 || to < 0 || to >= next.length) return; next.splice(from, 1); next.splice(to, 0, kind); work.set({ group: next }) }
  const tick = (id: string, checked: boolean, onChange: (checked: boolean) => void, label: string) => <label className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="size-4" data-testid={id} /> {label}</label>
  return (
    <div className="w-full">
      <div className="flex flex-wrap gap-1 border-b" role="tablist">
        {TABS.filter((one) => !(one === "group" && report === "card")).map((one) => (
          <button key={one} type="button" role="tab" aria-selected={tab === one} onClick={() => setTab(one)} data-testid={`settings-${one}`} className={cn("rounded-t-lg px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", tab === one ? "border border-b-0 bg-card" : "text-muted-foreground hover:text-foreground")}>{t(one)}</button>
        ))}
      </div>
      <div className="space-y-3 rounded-b-lg border border-t-0 bg-card p-4">
        {tab === "group" && (
          <>
            {tick("group-subaccounts", settings.bySubaccounts, (bySubaccounts) => work.set({ bySubaccounts }), t("bySubaccounts"))}
            {report === "analysis" && tick("group-corr", settings.corrBySubaccounts, (corrBySubaccounts) => work.set({ corrBySubaccounts }), t("corrBySubaccounts"))}
            {listed.length > 0 && (
              <ul className="max-w-md divide-y rounded-lg border" data-testid="group-about">
                {listed.map((kind) => { const place = group.indexOf(kind); return (
                  <li key={kind} className="flex items-center gap-2 px-3 py-1">
                    <span className="flex-1">{tick(`group-${kind}`, place >= 0, (on) => work.set({ group: on ? [...group, kind].slice(0, 3) : group.filter((one) => one !== kind) }), words.about(kind))}</span>
                    <Button type="button" variant="ghost" size="icon" className="size-8" disabled={place <= 0} onClick={() => move(kind, -1)} title={t("up")} data-testid={`group-${kind}-up`}><ArrowUp className="size-4" aria-hidden /><span className="sr-only">{t("up")}</span></Button>
                    <Button type="button" variant="ghost" size="icon" className="size-8" disabled={place < 0 || place === group.length - 1} onClick={() => move(kind, 1)} title={t("down")} data-testid={`group-${kind}-down`}><ArrowDown className="size-4" aria-hidden /><span className="sr-only">{t("down")}</span></Button>
                  </li>
                ) })}
              </ul>
            )}
            {report === "balance" && <DetailAccounts work={work} accounts={start?.accounts ?? []} />}
            {report !== "balance" && <label className="flex items-center gap-2 text-sm">{t("order")}<select value={settings.order} onChange={(event) => work.set({ order: event.target.value as "name" | "sum" })} className={FIELD} data-testid="group-order"><option value="name">{t("orderName")}</option><option value="sum">{t("orderSum")}</option></select></label>}
          </>
        )}
        {tab === "filter" && (report === "balance" ? tick("filter-offBalance", settings.offBalance, (offBalance) => work.set({ offBalance }), t("offBalance"))
          : <Filters work={work} fields={report === "subkonto" ? [...new Set([...(settings.about ? [settings.about] : []), ...[...chart.values()].filter((one) => one.subkonto.some((about) => about.kind === settings.about)).flatMap((one) => one.subkonto.map((about) => about.kind))])] : offered} draft={draft} />)}
        {tab === "measures" && (
          <>
            {tick("measure-amount", settings.measures.includes("amount") || !quantity, (on) => work.set({ measures: on ? ["amount", ...settings.measures.filter((one) => one === "quantity")] : ["quantity"] }), t("amount"))}
            {quantity ? tick("measure-quantity", settings.measures.includes("quantity"), (on) => work.set({ measures: on ? [...settings.measures.filter((one) => one === "amount"), "quantity"] : ["amount"] }), t("quantity")) : <p className="text-sm text-muted-foreground">{t("noQuantity")}</p>}
          </>
        )}
      </div>
    </div>
  )
}

/** «Группировка» of «Оборотно-сальдовая ведомость»: the accounts that are shown with what they are made of. */
function DetailAccounts({ work, accounts }: { work: LedgerWork; accounts: readonly ChartAccount[] }) {
  const t = useTranslations("erpReports.options")
  const names = useTranslations("erpReports.columns")
  const { words } = useLedgerWords()
  const detail = work.draft?.settings.detail ?? []
  const free = accounts.filter((one) => !detail.some((other) => other.account === one.code) && aboutKinds(work.chart, one.code).length > 0)
  return (
    <div className="max-w-2xl space-y-2" data-testid="group-detail">
      <p className="text-sm font-medium">{t("detail")}</p>
      {detail.length > 0 && (
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs font-semibold text-muted-foreground"><th className="w-8 py-1.5" /><th className="py-1.5 pr-4">{names("account")}</th><th className="py-1.5">{t("byAbout")}</th></tr></thead>
          <tbody>
            {detail.map((one) => (
              <tr key={one.account} className="border-b align-top last:border-0">
                <td className="py-2"><input type="checkbox" checked onChange={() => work.set({ detail: detail.filter((other) => other !== one) })} title={t("remove")} aria-label={`${one.account}: ${t("remove")}`} className="size-4" data-testid={`detail-${one.account}`} /></td>
                <td className="py-2 pr-4 font-semibold tabular-nums">{one.account}</td>
                <td className="py-2"><span className="flex flex-wrap gap-x-4 gap-y-1">
                  {aboutKinds(work.chart, one.account).map((kind) => (
                    <label key={kind} className="flex items-center gap-1.5"><input type="checkbox" className="size-4" checked={one.group.includes(kind)} data-testid={`detail-${one.account}-${kind}`}
                      onChange={(event) => { const group = event.target.checked ? [...one.group, kind].slice(0, 3) : one.group.filter((other) => other !== kind); work.set({ detail: group.length ? detail.map((other) => (other === one ? { ...one, group } : other)) : detail.filter((other) => other !== one) }) }} /> {words.about(kind)}</label>
                  ))}
                </span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="w-72 max-w-full"><AccountPick accounts={free} value="" testId="detail-add" onPick={(account) => work.set({ detail: [...detail, { account, group: usualGroup(work.chart, "account", account).slice(0, 1).concat(usualGroup(work.chart, "account", account).length ? [] : aboutKinds(work.chart, account).slice(0, 1)) }] })} /></div>
    </div>
  )
}

/** «Отбор»: «Поле», «Вид сравнения», «Значение». */
function Filters({ work, fields, draft }: { work: LedgerWork; fields: readonly string[]; draft: LedgerDraft }) {
  const t = useTranslations("erpReports")
  const own = useTranslations("erpReports.options")
  const { words } = useLedgerWords()
  const { filters } = draft.settings
  const put = (index: number, next: ReportFilter) => work.set({ filters: filters.map((one, at) => (at === index ? next : one)) })
  return (
    <div className="space-y-2" data-testid="filters">
      {filters.length > 0 && <div className="hidden gap-2 text-xs font-semibold text-muted-foreground md:grid md:grid-cols-[13rem_10rem_minmax(0,1fr)_2.25rem]"><span>{own("field")}</span><span>{own("op")}</span><span>{own("value")}</span></div>}
      {filters.map((one, index) => (
        <div key={index} className="grid gap-2 md:grid-cols-[13rem_10rem_minmax(0,1fr)_2.25rem]" data-testid={`filter-${index}`}>
          <select aria-label={own("field")} value={one.field} onChange={(event) => put(index, { field: event.target.value, op: one.op, values: [] })} className={FIELD}>{[...new Set([...fields, one.field])].map((field) => <option key={field} value={field}>{words.about(field)}</option>)}</select>
          <select aria-label={own("op")} value={one.op} onChange={(event) => { const op = event.target.value as FilterOp; put(index, { ...one, op, values: op === "filled" || op === "empty" ? [] : op === "equal" || op === "notEqual" ? one.values.slice(0, 1) : one.values }) }} className={FIELD} data-testid={`filter-${index}-op`}>{FILTER_OPS.map((op) => <option key={op} value={op}>{t(`ops.${op}`)}</option>)}</select>
          {one.op === "filled" || one.op === "empty" ? <span /> : <FilterValues filter={one} organization={draft.organization} onChange={(values) => put(index, { ...one, values })} testId={`filter-${index}-value`} />}
          <Button type="button" variant="ghost" size="icon" className="size-9" onClick={() => work.set({ filters: filters.filter((_, at) => at !== index) })} title={own("remove")} data-testid={`filter-${index}-remove`}><X className="size-4" aria-hidden /><span className="sr-only">{own("remove")}</span></Button>
        </div>
      ))}
      {fields.length ? <Button type="button" variant="outline" size="sm" disabled={filters.length >= 10} onClick={() => work.set({ filters: [...filters, { field: fields[0], op: "equal", values: [] }] })} data-testid="filter-add"><Plus className="size-4" aria-hidden /> {own("add")}</Button>
        : <p className="text-sm text-muted-foreground">{own("noFields")}</p>}
    </div>
  )
}
function FilterValues({ filter, organization, onChange, testId }: { filter: ReportFilter; organization: string; onChange: (values: ReportFilter["values"]) => void; testId: string }) {
  const t = useTranslations("erpReports.options")
  const { words } = useLedgerWords()
  const [found, setFound] = useState<{ choices: AboutChoice[]; more: boolean; listed: boolean } | null>(null)
  const [search, setSearch] = useState<string | null>(null)
  useEffect(() => {
    if (search === null) return
    let live = true
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ kind: filter.field, search, ...(organization ? { organization } : {}) })
      erpRequest<{ choices: AboutChoice[]; more: boolean; listed: boolean }>(`/operations/about?${query}`).then((answer) => { if (live) setFound(answer) }).catch(() => { if (live) setFound({ choices: [], more: false, listed: true }) })
    }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [filter.field, organization, search])
  const said = (one: AboutChoice) => aboutText({ kind: filter.field, id: one.id, text: one.text, ...(one.document ? { document: one.document } : {}) }, words)
  const many = filter.op === "inList" || filter.op === "notInList"
  const add = (value: { id?: string; text: string }) => onChange(many ? [...filter.values.filter((one) => (one.id ?? one.text) !== (value.id ?? value.text)), value] : [value])
  const options = found?.choices.map((one, index) => ({ key: String(index), name: said(one) })) ?? null
  return (
    <span className="grid gap-1.5">
      {many && filter.values.length > 0 && <span className="flex flex-wrap gap-1.5">{filter.values.map((one) => <span key={one.id ?? one.text} className="inline-flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pl-2 pr-1 text-sm">{one.text}<button type="button" onClick={() => onChange(filter.values.filter((other) => other !== one))} title={t("remove")} className="rounded p-0.5 hover:bg-muted"><X className="size-3.5" aria-hidden /><span className="sr-only">{t("remove")}</span></button></span>)}</span>}
      <SearchChoice small label={t("value")} placeholder={t("pickValue")} find={t("findValue")} testId={testId} options={options} more={found?.more} onSearch={setSearch}
        chosen={!many && filter.values[0]?.text} onClear={many ? undefined : () => onChange([])} onWords={found && !found.listed ? (text) => add({ text }) : undefined}
        onPick={(key) => { const one = found?.choices[Number(key)]; if (one) add({ ...(one.id ? { id: one.id } : {}), text: said(one) }) }} />
    </span>
  )
}

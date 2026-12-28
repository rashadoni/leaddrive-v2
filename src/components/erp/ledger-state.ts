"use client"

/**
 * One report of the accountant as both looks have it (ERP card 028): what it is asked for lives in the address — a sum
 * leads into the next report by a link, and «Back» returns to the one before (rule D-7.8); what is being changed is a
 * draft until «Сформировать».
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { byCode, type ChartAccount } from "@/lib/erp/chart"
import { chartOf, NO_SETTINGS, ofOneAccount, reportSettingsSchema, type AccountReport, type Chart, type ReportSettings, type SavedSettings } from "@/lib/erp/ledger-reports"
import type { LedgerPeriod, LedgerReportData } from "@/lib/erp/ledger-reports-store"
import type { Drill, LedgerWords } from "@/lib/erp/ledger-sheet"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { Words } from "@/lib/erp/report-sheet"

export const REPORTS_PAGE = "/accounting/reports"
export interface LedgerStart { today: string; /** By the organization: up to which day its figures stand; null — nothing is pinned. */ pinned?: Record<string, string | null>; accounts: ChartAccount[]; organizations: { id: string; name: string }[]; saved: SavedSettings[]; costFrom: string | null; maySave: boolean }
/** Of one organization — its own day; of all of them — the day every one of them is pinned to. */
export function pinnedOf(start: LedgerStart, organization: string): string | null {
  const days = organization ? [start.pinned?.[organization] ?? null] : start.organizations.map((one) => start.pinned?.[one.id] ?? null)
  return days.length && days.every((one) => one !== null) ? [...days].sort()[0] : null
}
export interface LedgerDraft extends LedgerPeriod { organization: string; settings: ReportSettings }

/** Only what differs from the usual goes into the address. */
function shortSettings(settings: ReportSettings): Partial<ReportSettings> {
  return Object.fromEntries(Object.entries(settings).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(NO_SETTINGS[key as keyof ReportSettings])))
}
export function ledgerQuery({ from, to, organization, settings }: LedgerDraft): string {
  const short = shortSettings(settings)
  return new URLSearchParams({ from, to, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(Object.keys(short).length ? { settings: JSON.stringify(short) } : {}) }).toString()
}
export const ledgerAddress = (report: AccountReport, draft: LedgerDraft) => `${REPORTS_PAGE}/${report}?${ledgerQuery(draft)}`
/**
 * Which reports a sum opens (rule D-7.8): the same account and period, told by the value it stands at. `plain` — the simple
 * look: the largest first, the accounts on the other side by their own names.
 */
export function drillLinks(report: AccountReport, from: LedgerDraft, drill: Drill, plain = false): { report: "account" | "card" | "analysis"; href: string }[] {
  const settings: ReportSettings = { ...from.settings, account: drill.account, about: "", group: null, detail: [], filters: drill.filters.slice(0, 10), ...(plain ? { order: "sum", corrBySubaccounts: true } : {}) }
  return (["account", "card", "analysis"] as const).filter((one) => one !== report || drill.account !== from.settings.account).map((one) => ({ report: one, href: ledgerAddress(one, { ...from, settings }) }))
}
export function settingsFrom(text: string | null): ReportSettings {
  try {
    const read = reportSettingsSchema.safeParse(JSON.parse(text || "{}"))
    return read.success ? read.data : NO_SETTINGS
  } catch {
    return NO_SETTINGS
  }
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
const two = (month: number) => String(month).padStart(2, "0")
export const monthOf = (year: number, month: number): LedgerPeriod => ({ from: `${year}-${two(month)}-01`, to: lastDay(year, month) })
export const quarterOf = (year: number, quarter: number): LedgerPeriod => ({ from: `${year}-${two(quarter * 3 - 2)}-01`, to: lastDay(year, quarter * 3) })
export const thisMonth = (today: string): LedgerPeriod => monthOf(Number(today.slice(0, 4)), Number(today.slice(5, 7)))
export interface QuickPeriod extends LedgerPeriod { kind: "month" | "quarter" | "year"; year: number; part: number }
/** The quick choice of a period (rule D-7.2): the months of a year back from today, its quarters, the year itself. */
export function quickPeriods(today: string): QuickPeriod[] {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  const back = (steps: number, size: number, at: number) => { const all = year * size + at - 1 - steps; return [Math.floor(all / size), all % size + 1] as const }
  return [
    ...Array.from({ length: 12 }, (_, steps): QuickPeriod => { const [y, m] = back(steps, 12, month); return { kind: "month", year: y, part: m, ...monthOf(y, m) } }),
    ...Array.from({ length: 5 }, (_, steps): QuickPeriod => { const [y, q] = back(steps, 4, Math.ceil(month / 3)); return { kind: "quarter", year: y, part: q, ...quarterOf(y, q) } }),
    ...[year, year - 1].map((y): QuickPeriod => ({ kind: "year", year: y, part: 0, from: `${y}-01-01`, to: `${y}-12-31` })),
  ]
}

/** The words the sheets are written in, on the screen. */
export function useLedgerWords(): { words: LedgerWords; locale: string } {
  const t = useTranslations("erpReports")
  const about = useTranslations("erpChart.subkonto")
  const locale = useLocale()
  return { words: useMemo(() => ({ t: t as unknown as Words, about: (kind: string) => (about.has(kind as never) ? about(kind as never) : kind) }), [about, t]), locale }
}

export function useLedgerStart(): { start: LedgerStart | null; chart: Chart; failed: string; setSaved: (saved: SavedSettings[]) => void } {
  const problemText = useErpProblem()
  const [start, setStart] = useState<LedgerStart | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<LedgerStart>("/reports").then((answer) => { if (live) setStart({ ...answer, accounts: [...answer.accounts].sort(byCode) }) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText])
  return { start, chart: useMemo(() => chartOf(start?.accounts ?? []), [start]), failed, setSaved: useCallback((saved: SavedSettings[]) => setStart((before) => before && { ...before, saved }), []) }
}

export interface LedgerWork {
  report: AccountReport
  start: LedgerStart | null
  chart: Chart
  draft: LedgerDraft | null
  change: (patch: Partial<LedgerDraft>) => void
  set: (patch: Partial<ReportSettings>) => void
  /** Everything the report needs is chosen: an account, a kind of analytics. */
  ready: boolean
  form: (next?: Partial<LedgerDraft>) => void
  /** null — not formed yet. `asked` — what it was formed for. */
  formed: { data: LedgerReportData; asked: LedgerDraft } | null
  stale: boolean
  busy: boolean
  failed: string
  /** The address of the file of the report on the screen. */
  file: string | null
  setSaved: (saved: SavedSettings[]) => void
}
/**
 * `auto` — the simple look: the report opens by itself with `usual` for this month and every choice forms it at once. The
 * program's form waits for «Сформировать», unless the address already says what to show.
 */
export function useLedgerReport(report: AccountReport, { auto, usual }: { auto: boolean; usual: (start: LedgerStart) => Partial<ReportSettings> }): LedgerWork {
  const params = useSearchParams()
  const problemText = useErpProblem()
  const { start, chart, failed: startFailed, setSaved } = useLedgerStart()
  const wantedOrganization = params.get(ORGANIZATION_PARAM) ?? ""
  const query = params.get("to") ? ledgerQuery({ from: params.get("from") ?? "", to: params.get("to") ?? "", organization: wantedOrganization, settings: settingsFrom(params.get("settings")) }) : ""
  /** What the address asks for; without a period — nothing yet. */
  const asked = useMemo((): LedgerDraft | null => {
    if (!query) return null
    const from = new URLSearchParams(query)
    return { from: from.get("from")!, to: from.get("to")!, organization: from.get(ORGANIZATION_PARAM) ?? "", settings: settingsFrom(from.get("settings")) }
  }, [query])
  const usualRef = useRef(usual)
  useEffect(() => {
    if (!auto || !start || query) return
    // The address says what is on the screen from the first minute: a link to it, «Back» and the other look show the same.
    const opening: LedgerDraft = { ...thisMonth(start.today), organization: wantedOrganization, settings: { ...NO_SETTINGS, ...usualRef.current(start) } }
    window.history.replaceState(null, "", `?${ledgerQuery(opening)}`)
  }, [auto, query, start, wantedOrganization])
  const [changed, setChanged] = useState<{ of: LedgerDraft | null; draft: LedgerDraft } | null>(null)
  const opening = useMemo((): LedgerDraft | null => asked ?? (start && { ...thisMonth(start.today), organization: wantedOrganization, settings: NO_SETTINGS }), [asked, start, wantedOrganization])
  // The changes are of the report they were begun over: another address starts from its own.
  const draft = changed && changed.of === asked ? changed.draft : opening
  const change = useCallback((patch: Partial<LedgerDraft>) => { if (draft) setChanged({ of: asked, draft: { ...draft, ...patch } }) }, [asked, draft])
  const set = useCallback((patch: Partial<ReportSettings>) => { if (draft) change({ settings: { ...draft.settings, ...patch } }) }, [change, draft])
  const enough = (one: LedgerDraft | null) => Boolean(one && one.from && one.to && one.from <= one.to && (!ofOneAccount(report) || one.settings.account) && (report !== "subkonto" || one.settings.about))

  const [formed, setFormed] = useState<LedgerWork["formed"]>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  /** The answer of an earlier press does not take the place of a later one. */
  const presses = useRef(0)
  const load = useCallback(async (of: LedgerDraft) => {
    const press = ++presses.current
    setBusy(true)
    try {
      const { report: data } = await erpRequest<{ report: LedgerReportData }>(`/reports/${report}?${ledgerQuery(of)}`)
      if (press === presses.current) { setFormed({ data, asked: of }); setFailed("") }
    } catch (error) {
      if (press === presses.current) setFailed(problemText(error))
    } finally {
      if (press === presses.current) setBusy(false)
    }
  }, [problemText, report])
  const wanted = asked && enough(asked) ? ledgerQuery(asked) : ""
  // eslint-disable-next-line react-hooks/exhaustive-deps -- by what is asked, not by the object that says it
  useEffect(() => { if (wanted && asked) void load(asked) }, [wanted, load])
  const form = useCallback((next: Partial<LedgerDraft> = {}) => {
    if (!draft) return
    const of = { ...draft, ...next }
    // The address changes without a trip to the server; the same one is formed again.
    if (ledgerQuery(of) === query) void load(of)
    else window.history.pushState(null, "", `?${ledgerQuery(of)}`)
  }, [draft, load, query])
  return {
    report, start, chart, draft, change, set, ready: enough(draft), form, formed, stale: Boolean(formed && draft && ledgerQuery(formed.asked) !== ledgerQuery(draft)), busy, failed: failed || startFailed,
    file: formed ? `/api/v1/accounting/reports/${report}/export?${ledgerQuery(formed.asked)}` : null, setSaved,
  }
}

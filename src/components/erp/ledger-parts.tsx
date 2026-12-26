"use client"

/**
 * The pieces of the simple look of the accountant's reports (ERP card 028; the owner's pictures docs/mockups/erp-reports): the
 * head with the period in pills, an account by its plain name, what stood, what was added, what was taken and what is left —
 * read from the side the account is kept on — and the menu «из чего состоит» of a sum. The figures are the ones the
 * program's sheet shows; nothing is counted here but their side.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, ChevronDown, FileSpreadsheet, Loader2, Printer, Save } from "lucide-react"
import { toast } from "sonner"
import { printHtml } from "@/components/erp/chart-print"
import { usePlainAccount } from "@/components/erp/document-entries"
import { SaveSettings, useSavedSettings } from "@/components/erp/ledger-saved"
import { drillLinks, REPORTS_PAGE, thisMonth, monthOf, quarterOf, useLedgerWords, type LedgerDraft, type LedgerWork } from "@/components/erp/ledger-state"
import { isBelow, MINUS, SearchChoice, signed } from "@/components/erp/operation-parts"
import { GuideButton, GuidePanel, useScreenGuide, type GuideId } from "@/components/erp/screen-guide"
import { BLOCK, Picture, Pill, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { AccountKind } from "@/lib/erp/chart"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { aboutKinds, type AccountReport, type Figures } from "@/lib/erp/ledger-reports"
import type { LedgerPeriod } from "@/lib/erp/ledger-reports-store"
import { ledgerSheet, type Drill } from "@/lib/erp/ledger-sheet"
import { periodText, sheetHtml } from "@/lib/erp/report-sheet"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

export const REPORT_PICTURES: Record<AccountReport | "journal", string> = { balance: "cost", account: "stock", card: "eqaime", analysis: "transfer", subkonto: "party", journal: "manual" }
export const LINK = "font-semibold text-orange-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300"
export const GOOD = "text-emerald-700 dark:text-emerald-300"

// Figures

/** An account is looked at from the side it is kept on: 1 — what we have and what was spent, −1 — what we owe and what was earned. */
export type Side = 1 | -1
const units = (text: string, scale: number = SCALE.money) => toUnits(text, scale)
/** An account of both kinds is on the side its balance is on. */
export function sideOf(kind: AccountKind | null, figures: Figures): Side {
  if (kind === "A") return 1
  if (kind === "P") return -1
  const first = [figures.closing, figures.opening].map((one) => units(one)).find((one) => one !== 0n) ?? units(figures.debit) - units(figures.credit)
  return first < 0n ? -1 : 1
}
export interface Flow { open: string; up: string; down: string; close: string }
export function flowOf(figures: Figures, side: Side, scale: number = SCALE.money): Flow {
  const turned = (text: string) => (side === 1 ? text : fromUnits(-units(text, scale), scale))
  return { open: turned(figures.opening), up: side === 1 ? figures.debit : figures.credit, down: side === 1 ? figures.credit : figures.debit, close: turned(figures.closing) }
}
export const none = (amount: string) => !/[1-9]/.test(amount)
export const less = (a: string, b: string) => fromUnits(units(a) - units(b), SCALE.money)
/** How much of the whole a part is, for a bar: 0–100. */
export const shareOf = (part: string, whole: string | bigint): number => {
  const [one, all] = [units(part), typeof whole === "string" ? units(whole) : whole]
  return all <= 0n || one <= 0n ? 0 : Math.min(100, Number((one * 10_000n) / all) / 100)
}
export const largest = (amounts: readonly string[]): bigint => amounts.reduce((most, one) => { const now = units(one); const size = now < 0n ? -now : now; return size > most ? size : most }, 0n)
/** A sum in a column: nothing is pale, below zero is orange with a real minus. */
export const Sum = ({ amount, className }: { amount: string; className?: string }) => (
  <span className={cn("whitespace-nowrap tabular-nums", none(amount) ? "font-normal text-muted-foreground/70" : isBelow(amount) && MINUS, className)}>{signed(amount)}</span>
)
export const Bar = ({ share, colour, ground = "bg-muted" }: { share: number; colour: string; ground?: string }) => (
  <span className={cn("block h-2.5 overflow-hidden rounded-full", ground)} aria-hidden><span className="block h-full rounded-full" style={{ width: `${share > 0 ? Math.max(share, 1.5) : 0}%`, background: colour }} /></span>
)
export const BLUE = "#3f9fe0", ORANGE = "#ea580c", GREEN = "#2ea160"

export const Code = ({ children }: { children: ReactNode }) => <span className="shrink-0 whitespace-nowrap rounded-lg border bg-card px-2 py-0.5 text-sm font-bold tabular-nums">{children}</span>
/** The sections of the chart by plain words: «Деньги, товар и кто нам должен». */
export function useAccountName(): (code: string, name: string) => string {
  const t = useTranslations("erpWork.ledger.sections")
  const plain = usePlainAccount()
  return useCallback((code, name) => (/^[1-9]$/.test(code) ? t(code as "1") : plain(code, name)), [plain, t])
}

// The head

export function LedgerPage({ picture, from, title, text, guide, looks, controls, back = { href: REPORTS_PAGE }, side, busy = false, testId, children }: {
  picture: string; from?: PictureFolder; title: ReactNode; text?: ReactNode; guide: GuideId; looks?: ReactNode; controls?: ReactNode
  back?: { href: string; label?: string }; side?: ReactNode; /** Another answer is being read: the one on the screen is pale. */ busy?: boolean; testId: string; children: ReactNode
}) {
  const t = useTranslations("erpWork.ledger")
  const help = useScreenGuide(guide)
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid={testId}>
      <Link href={back.href} className={cn(LINK, "inline-flex min-h-8 items-center gap-1.5 text-sm")}><ArrowLeft className="size-4" aria-hidden /> {back.label ?? t("back")}</Link>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name={picture} from={from} size="lg" />
          <div className="min-w-0 flex-1 basis-60">
            <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{title}</h1>
            {text && <p className="max-w-3xl text-muted-foreground" data-testid="ledger-of">{text}</p>}
            <GuideButton guide={help} />
          </div>
          {side}{looks}
        </div>
        {controls}
      </section>
      <GuidePanel guide={help} />
      <div className={cn("space-y-4 transition-opacity", busy && "opacity-60")} aria-busy={busy}>{children}</div>
    </div>
  )
}
export const Refused = ({ text, children }: { text: string; children?: ReactNode }) => (
  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/40 bg-card p-4" data-testid="ledger-failed"><span className="min-w-0 flex-1 basis-60">{text}</span>{children}</div>
)
export function Waiting() {
  const t = useTranslations("erpReports")
  return <p className={cn(BLOCK, "flex items-center gap-2 py-10 text-muted-foreground")}><Loader2 className="size-5 animate-spin" aria-hidden /> {t("forming")}</p>
}

/** «Этот месяц · Прошлый месяц · Квартал · Год · Другой период». */
export function PeriodPills({ today, value, onPick, until }: { today: string; value: LedgerPeriod; onPick: (period: LedgerPeriod) => void; /** A paper is signed for what has happened: no period of it ends after this day. */ until?: string }) {
  const t = useTranslations("erpWork.ledger.periods")
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  const offered = ([
    ["month", thisMonth(today)], ["before", month === 1 ? monthOf(year - 1, 12) : monthOf(year, month - 1)], ["quarter", quarterOf(year, Math.ceil(month / 3))], ["year", { from: `${year}-01-01`, to: `${year}-12-31` }],
  ] as [string, LedgerPeriod][]).map(([key, one]): [string, LedgerPeriod] => [key, until && one.to > until ? { ...one, to: until } : one])
  const at = offered.find(([, one]) => one.from === value.from && one.to === value.to)?.[0]
  const [other, setOther] = useState<LedgerPeriod | null>(null)
  const open = other !== null
  const wrong = open && (!other.from || !other.to || other.from > other.to)
  const day = (part: "from" | "to") => (
    <label className="grid gap-1 text-sm font-medium">{t(part)}
      <input type="date" value={other?.[part] ?? ""} onChange={(event) => setOther((before) => before && { ...before, [part]: event.target.value })} data-testid={`period-${part}`} className="h-11 rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
    </label>
  )
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("label")} data-testid="periods">
        {offered.map(([key, one]) => <Pill key={key} on={!open && at === key} onPress={() => { setOther(null); onPick(one) }} testId={`period-${key}`}>{t(key)}</Pill>)}
        <Pill on={open || !at} onPress={() => setOther(open ? null : value)} testId="period-other">{t("other")}</Pill>
      </div>
      {open && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); if (!wrong) { onPick(other); setOther(null) } }}>
          {day("from")}{day("to")}<Button type="submit" className="min-h-11" disabled={wrong} data-testid="period-show">{t("show")}</Button>
        </form>
      )}
    </div>
  )
}

/** «Организация:» — asked only of a company that keeps the books of several. */
export function OrganizationSelect({ organizations, value, onPick, every = true }: { organizations: readonly { id: string; name: string }[]; value: string; onPick: (id: string) => void; /** Whether all of them together are a choice. */ every?: boolean }) {
  const t = useTranslations("erpWork.ledger")
  if (organizations.length < 2) return null
  return (
    <select value={value} onChange={(event) => onPick(event.target.value)} aria-label={t("organization")} data-testid="ledger-organization"
      className="min-h-10 max-w-full rounded-full border border-input bg-card px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {every && <option value="">{t("allOrganizations")}</option>}{organizations.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
    </select>
  )
}
export const OrganizationPick = ({ work }: { work: LedgerWork }) => <OrganizationSelect organizations={work.start?.organizations ?? []} value={work.draft?.organization ?? ""} onPick={(organization) => work.form({ organization })} />
/** «Nümunə Ticarət MMC · декабрь 2026» — of what is on the screen. */
export function useWhoWhen(work: LedgerWork): string {
  const t = useTranslations("erpWork.ledger")
  const locale = useLocale()
  const of = work.formed?.asked ?? work.draft
  if (!of || !work.start) return ""
  const { organizations } = work.start
  const name = organizations.find((one) => one.id === of.organization)?.name ?? (organizations.length === 1 ? organizations[0].name : t("allOrganizations"))
  return `${name} · ${monthText(of, locale)}`
}
/** «декабрь 2026», without the «г.» of the program's titles. */
export const monthText = (period: { from: string | null; to: string }, locale: string) => periodText(period, locale).replace(/\s?г\.$/, "")

/** The account the report is of, by its plain name; a press searches the chart. */
export function AccountOfReport({ work }: { work: LedgerWork }) {
  const t = useTranslations("erpWork.ledger")
  const nameOf = useAccountName()
  const [search, setSearch] = useState("")
  const accounts = work.start?.accounts ?? []
  const [typed, words] = [search.trim(), foldWallText(search.trim())]
  const own = accounts.filter((one) => one.code.length > 2)
  const usual = USUAL.flatMap((code) => own.find((one) => one.code === code) ?? [])
  const found = words ? [...own.filter((one) => one.code.startsWith(typed)), ...own.filter((one) => !one.code.startsWith(typed) && foldWallText(`${nameOf(one.code, one.name)} ${one.name}`).includes(words))] : usual
  const chosen = accounts.find((one) => one.code === work.draft?.settings.account)
  return (
    <div className="w-full @[60rem]:w-96">
      <SearchChoice label={t("account")} placeholder={t("pickAccount")} find={t("findAccount")} testId="ledger-pick" more={found.length > SEEN} onSearch={setSearch}
        options={found.slice(0, SEEN).map((one) => { const name = nameOf(one.code, one.name); return { key: one.code, lead: one.code, name, ...(name !== one.name ? { text: one.name } : {}) } })}
        onPick={(account) => work.form({ settings: { ...work.draft!.settings, account, group: null, filters: [] } })}
        chosen={chosen && <span className="flex items-center gap-2.5"><Code>{chosen.code}</Code><b className="min-w-0 break-words">{nameOf(chosen.code, chosen.name)}</b></span>} />
    </div>
  )
}
const USUAL = ["223.01", "221.01", "205.01", "211.01", "531.01", "521.02", "241.03", "533.01", "601.01.1", "701.01"]
const SEEN = 10

/** The filters a link brought along: said in words, one press takes them away. */
export function Told({ work }: { work: LedgerWork }) {
  const t = useTranslations("erpWork.ledger")
  const { words } = useLedgerWords()
  const filters = work.formed?.asked.settings.filters ?? []
  if (!filters.length) return null
  return (
    <div className={cn(BLOCK, "flex flex-wrap items-center gap-x-4 gap-y-2 border-2 border-primary/40")} data-testid="ledger-told">
      <span className="min-w-0 flex-1 basis-60">{t("told")} <b>{filters.map((one) => `${words.about(one.field)}: ${one.op === "empty" ? words.t("noValue") : one.values.map((value) => value.text).join(", ")}`).join("; ")}</b></span>
      <Button variant="outline" className="min-h-10" onClick={() => work.form({ settings: { ...work.formed!.asked.settings, filters: [] } })} data-testid="ledger-told-all">{t("tellAll")}</Button>
    </div>
  )
}

/** «Напечатать», «Excel», «Сохранить в «Мои отчёты»»: the program's sheet of what is on the screen. */
export function LedgerActions({ work }: { work: LedgerWork }) {
  const t = useTranslations("erpWork.ledger")
  const reports = useTranslations("erpReports")
  const { words, locale } = useLedgerWords()
  const kept = useSavedSettings(work)
  const [saving, setSaving] = useState(false)
  if (!work.formed) return null
  const print = () => { const sheet = ledgerSheet(work.formed!.data, words, locale); if (!printHtml(sheet.title, sheetHtml(sheet))) toast.error(reports("printBlocked")) }
  return (
    <div className="flex flex-wrap gap-2.5" data-testid="ledger-actions">
      <Button className="min-h-12 px-6 text-base font-semibold" onClick={print} data-testid="ledger-print"><Printer className="size-4.5" aria-hidden /> {t("print")}</Button>
      <Button asChild variant="outline" className="min-h-12 px-5 text-base"><a href={work.file ?? undefined} data-testid="ledger-file"><FileSpreadsheet className="size-4.5" aria-hidden /> Excel</a></Button>
      {kept.may && <Button variant="outline" className="min-h-12 px-5 text-base" onClick={() => setSaving(true)} data-testid="ledger-keep"><Save className="size-4.5" aria-hidden /> {t("keep")}</Button>}
      {saving && <SaveSettings work={work} kept={kept} onClose={() => setSaving(false)} />}
    </div>
  )
}

// What a sum is made of (rule D-7.8)

export interface DrillAt { drill: Drill; /** The sum that was pressed: the menu stands by it while the page is scrolled. */ anchor: Element }
export const drillAt = (drill: Drill, anchor: Element): DrillAt => ({ drill, anchor })
const MENU = { width: 320, height: 200 }
/** The reports a sum opens. In the simple look — by plain words with a drawing, in the sheet — by the program's names. */
export function DrillMenu({ at, from, report, plain = false, accounts, onClose }: { at: DrillAt; from: LedgerDraft; report: AccountReport; plain?: boolean; accounts: LedgerWork["chart"]; onClose: () => void }) {
  const t = useTranslations("erpReports.drill")
  const words = useTranslations("erpWork.ledger.drill")
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  const { anchor } = at
  useLayoutEffect(() => {
    const put = () => {
      const by = anchor.getBoundingClientRect()
      // The sum has left the screen: the menu goes with it.
      if (by.bottom < 0 || by.top > window.innerHeight) { onClose(); return }
      setPlace({ left: Math.max(8, Math.min(by.right - MENU.width, window.innerWidth - MENU.width - 8)), top: by.bottom + 6 + MENU.height > window.innerHeight && by.top > MENU.height ? by.top - 6 - MENU.height : by.bottom + 6 })
    }
    put()
    window.addEventListener("scroll", put, true)
    window.addEventListener("resize", put)
    return () => { window.removeEventListener("scroll", put, true); window.removeEventListener("resize", put) }
  }, [anchor, onClose])
  useEffect(() => {
    box.current?.querySelector("a")?.focus({ preventScroll: true })
    const away = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) onClose() }
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", away)
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", away) }
  }, [onClose])
  const kinds = aboutKinds(accounts, at.drill.account)
  const made = kinds.includes("items") ? "items" : kinds.includes("counterparties") ? "counterparties" : "parts"
  const links = drillLinks(report, from, at.drill, plain)
  return (
    <div ref={box} role="menu" className="fixed z-40 rounded-2xl border bg-popover p-1.5 shadow-lg" data-testid="report-drill"
      style={{ width: MENU.width, ...(place ?? { left: 0, top: 0, visibility: "hidden" }) }}>
      {links.map((one) => (
        <Link key={one.report} role="menuitem" href={one.href} onClick={onClose} className="flex items-center gap-3 rounded-xl p-2 text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none" data-testid={`drill-${one.report}`}>
          {plain ? <><Picture name={REPORT_PICTURES[one.report]} size="sm" /><span className="min-w-0"><b className="block text-base leading-snug">{words(`${one.report}.name`)}</b><span className="block text-muted-foreground">{words(one.report === "account" ? `account.${made}` : `${one.report}.text`)}</span></span></> : t(one.report, { account: at.drill.account })}
        </Link>
      ))}
    </div>
  )
}

/** «Было + пришло − ушло = осталось»: four figures of one sentence, on a phone two in a row. */
export function FlowLine({ parts, testId }: { parts: readonly { key: string; name: string; amount: string; tone?: "plain" | "good" | "hot" | "end" }[]; testId: string }) {
  const SIGNS = ["", "+", "−", "="]
  return (
    <div className="flex flex-wrap items-stretch gap-2.5 @max-[44rem]:grid @max-[44rem]:grid-cols-2" data-testid={testId}>
      {parts.map(({ key, name, amount, tone = "plain" }, index) => (
        <span key={key} className="contents">
          {index > 0 && <span className="self-center text-2xl font-bold text-muted-foreground @max-[44rem]:hidden" aria-hidden>{SIGNS[index]}</span>}
          <span className={cn("min-w-0 flex-1 basis-36 rounded-2xl px-4 py-3", tone === "end" ? "bg-emerald-600/12" : "bg-muted/60")} data-testid={`${testId}-${key}`}>
            <span className="block text-sm leading-snug text-muted-foreground">{name}</span>
            <b className={cn("block whitespace-nowrap text-xl font-extrabold leading-tight tabular-nums @max-[44rem]:text-lg", none(amount) && "text-muted-foreground", tone === "good" && !none(amount) && GOOD, tone === "hot" && !none(amount) && MINUS, isBelow(amount) && MINUS)}>{signed(amount)}</b>
          </span>
        </span>
      ))}
    </div>
  )
}

/** «Показать ещё» of a long list. */
export function useSome<T>(all: readonly T[], first: number): { some: readonly T[]; more: ReactNode } {
  const t = useTranslations("erpWork.ledger")
  const [shown, setShown] = useState(first)
  return {
    some: all.slice(0, shown),
    more: all.length > shown && <div className="mt-3 text-center"><Button variant="outline" className="min-h-10" onClick={() => setShown(shown + first)} data-testid="ledger-more"><ChevronDown className="size-4" aria-hidden /> {t("more", { left: all.length - shown })}</Button></div>,
  }
}

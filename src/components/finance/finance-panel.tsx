"use client"

/**
 * The «Finance» panel (owner 2026-12-21, mockup docs/mockups/finance-panel: «Давай»). The module opens on it instead of
 * seven tabs: three figures, what waits for a person, and the sections as tiles that say what they are for and what is
 * in them now — the way «Все модули» lays the product out.
 *
 * What waits never grows the page: the few most urgent first, the rest by kind with a count, the whole list in the
 * section of that kind. Every figure is the server's (lib/finance/panel).
 */
import { useState, type ElementType, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import {
  ArrowDownToLine, ArrowUpFromLine, Banknote, BarChart3, Check, FileSpreadsheet, Landmark, PiggyBank, Repeat, Receipt, RefreshCw, ShieldCheck, TrendingUp,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useAutoTour } from "@/components/tour/tour-provider"
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import { useConfirmSureLines, useFinanceAccess, useFinancePanel } from "@/lib/finance/hooks"
import type { AttentionGroup, AttentionKind, AttentionRow, FinancePanel as PanelData } from "@/lib/finance/panel-types"
import { checkPermission, type Role } from "@/lib/permissions"
import { CurrencySwitch } from "./finance-shared"
import { useVatQuestionTitle } from "./vat-dashboard"

const TONE = {
  red: "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300",
  orange: "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300",
  green: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
  sand: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  calm: "bg-muted text-muted-foreground",
} as const
type Tone = keyof typeof TONE
const KIND: Record<AttentionKind, { icon: ElementType; tone: Tone; section: string }> = {
  late: { icon: ArrowDownToLine, tone: "red", section: "receivables" },
  pay: { icon: ArrowUpFromLine, tone: "orange", section: "payables" },
  vat: { icon: Receipt, tone: "orange", section: "vat" },
  bank: { icon: Landmark, tone: "sand", section: "bank" },
}
/** How many rows the panel itself shows: on top, of a kind among the others, of a kind chosen alone. */
const TOP = 3
const OF_KIND = 3

function Icon({ icon: Glyph, tone, small }: { icon: ElementType; tone: Tone; small?: boolean }) {
  return <span className={`grid shrink-0 place-items-center ${small ? "h-9 w-9 rounded-lg" : "h-11 w-11 rounded-xl"} ${TONE[tone]}`}><Glyph className={small ? "h-4 w-4" : "h-5 w-5"} aria-hidden /></span>
}

export function FinancePanel({ onOpen }: { onOpen: (section: string) => void }) {
  const t = useTranslations("finance.panel")
  const locale = useLocale()
  const [currency, setCurrency] = useState<string | null>(null)
  const { data, isLoading, isError } = useFinancePanel(currency)
  useAutoTour("finance")

  if (isError) return <p className="p-8 text-center text-muted-foreground">{t("loadFailed")}</p>
  if (isLoading || !data) return <p className="p-8 text-center text-muted-foreground">{t("loading")}</p>
  const sign = getCurrencySymbol(data.currency)
  const sum = (amount: number) => `${new Intl.NumberFormat(locale === "en" ? "en-US" : "ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount).replace(/\u202f/g, "\u00a0")}\u00a0${sign}`
  const day = (iso: string) => formatDate(iso, locale, { timeZone: "UTC" })
  const vatDue = data.tiles.vat && data.currency === "AZN" && data.tiles.vat.state !== "sent" && data.tiles.vat.sum > 0 ? data.tiles.vat.sum / 100 : 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{formatDate(data.today, locale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" })}</p>
        <CurrencySwitch currencies={data.currencies} value={data.currency} onChange={setCurrency} />
      </div>

      <div className="grid gap-3 sm:grid-cols-3" data-tour-id="finance-figures" data-testid="panel-figures">
        <Figure label={t("cash")} value={data.cash?.amount == null ? "—" : sum(data.cash.amount)}
          note={data.cash?.amount == null ? t("cashNone") : [data.cash.on ? t("cashOn", { day: day(data.cash.on) }) : "", data.cash.unknown ? t("cashUnknown", { count: data.cash.unknown }) : ""].filter(Boolean).join(" · ")} />
        <Figure label={t("owedToUs")} value={sum(data.receivables.total)} bad={data.receivables.overdueTotal > 0}
          note={data.receivables.overdueTotal > 0 ? t("owedLate", { sum: sum(data.receivables.overdueTotal) }) : t("owedFine")} />
        <Figure label={t("weOwe")} value={sum(data.payables.total)} bad={data.payables.overdueTotal > 0}
          note={data.payables.overdueTotal > 0 ? t("weOweLate", { sum: sum(data.payables.overdueTotal) }) : vatDue ? t("weOweVat", { sum: sum(vatDue) }) : t("weOweFine")} />
      </div>

      <Attention data={data} onOpen={onOpen} />
      <Wall data={data} onOpen={onOpen} sum={sum} day={day} />
    </div>
  )
}

function Figure({ label, value, note, bad }: { label: string; value: string; note: string; bad?: boolean }) {
  return (
    <Card><CardContent className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="whitespace-nowrap text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      <p className={`text-xs ${bad ? "text-red-700 dark:text-red-400" : "text-muted-foreground"}`}>{note}</p>
    </CardContent></Card>
  )
}

// ─── What waits ──────────────────────────────────────────────────────────────

function Attention({ data, onOpen }: { data: PanelData; onOpen: (section: string) => void }) {
  const t = useTranslations("finance.panel")
  const { canWrite } = useFinanceAccess()
  const confirm = useConfirmSureLines()
  const [kind, setKind] = useState<AttentionKind | "all">("all")
  const [more, setMore] = useState(false)
  const groups = data.attention
  const total = groups.reduce((count, group) => count + group.count, 0)

  if (total === 0) {
    return (
      <Card data-tour-id="finance-attention" data-testid="panel-calm"><CardContent className="flex items-center gap-4 p-5">
        <Icon icon={Check} tone="green" />
        <div><h2 className="text-base font-semibold">{t("calmTitle")}</h2><p className="text-sm text-muted-foreground">{t("calmText")}</p></div>
      </CardContent></Card>
    )
  }
  const chosen = kind === "all" ? null : groups.find((group) => group.kind === kind) ?? null
  // The first of each kind, then the second of each: the most urgent kinds come first from the server.
  const top: AttentionRow[] = []
  for (let i = 0; top.length < TOP && groups.some((group) => group.rows[i]); i++) for (const group of groups) if (group.rows[i] && top.length < TOP) top.push(group.rows[i])

  const confirmBank = async (ids: string[]) => {
    try {
      const result = await confirm.mutateAsync(ids)
      toast.success(t("bulkBankDone", { count: result.done }))
    } catch { toast.error(t("bulkFailed")) }
  }
  const group = (one: AttentionGroup, rows: number) => (
    <section key={one.kind} className="rounded-xl border border-border/70 px-3 pb-2" data-testid={`panel-group-${one.kind}`}>
      <div className="flex flex-wrap items-center gap-3 py-2.5">
        <Icon icon={KIND[one.kind].icon} tone={KIND[one.kind].tone} small />
        <h3 className="min-w-0 flex-1 text-sm font-semibold">{t(`kind.${one.kind}`)} · {one.count}</h3>
        {one.kind === "bank" && canWrite && one.sure.length > 0 && <Button size="sm" disabled={confirm.isPending} onClick={() => confirmBank(one.sure)}>{t("bulkBank", { count: one.sure.length })}</Button>}
        {one.kind === "vat" && one.sure.length > 1 && <Button size="sm" onClick={() => onOpen("vat")}>{t("bulkVat", { count: one.sure.length })}</Button>}
      </div>
      {one.rows.slice(0, rows).map((row) => <Row key={`${row.kind}:${row.id}`} row={row} onOpen={onOpen} />)}
      {one.count > Math.min(rows, one.rows.length) && (
        <button type="button" className="py-2 text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => onOpen(KIND[one.kind].section)}>
          {t("attRest", { count: one.count - Math.min(rows, one.rows.length) })} →
        </button>
      )}
    </section>
  )

  return (
    <Card data-tour-id="finance-attention" data-testid="panel-attention"><CardContent className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t("attTitle", { count: total })}</h2>
          <p className="text-sm text-muted-foreground">{t(kind === "all" && !more ? "attTop" : "attKinds")}</p>
        </div>
        <div className="flex flex-wrap gap-2" role="group">
          {[{ id: "all" as const, count: total }, ...groups.map((one) => ({ id: one.kind, count: one.count }))].map((chip) => (
            <button key={chip.id} type="button" data-crm-filter data-state={kind === chip.id ? "active" : "inactive"} aria-pressed={kind === chip.id} onClick={() => setKind(chip.id)} className="h-9 px-3 text-sm">
              {chip.id === "all" ? t("all") : t(`kind.${chip.id}`)} <b className="tabular-nums">{chip.count}</b>
            </button>
          ))}
        </div>
      </div>
      {chosen ? group(chosen, chosen.rows.length)
        : more ? <div className="space-y-3">{groups.map((one) => group(one, OF_KIND))}</div>
          : <div>{top.map((row) => <Row key={`${row.kind}:${row.id}`} row={row} onOpen={onOpen} />)}</div>}
      {kind === "all" && total > top.length && (
        <button type="button" aria-expanded={more} className="block w-full pt-1 text-center text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setMore((on) => !on)}>
          {more ? t("attLess") : t("attMore", { count: total - top.length })}
        </button>
      )}
    </CardContent></Card>
  )
}

function Row({ row, onOpen }: { row: AttentionRow; onOpen: (section: string) => void }) {
  const t = useTranslations("finance.panel")
  const tv = useTranslations("finance.vat")
  const locale = useLocale()
  const vatTitle = useVatQuestionTitle()
  const sum = (amount: number, currency: string) => `${new Intl.NumberFormat(locale === "en" ? "en-US" : "ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount).replace(/\u202f/g, "\u00a0")}\u00a0${getCurrencySymbol(currency)}`
  const left = (days: number): [string, Tone] => days < 0 ? [t("row.daysLate", { count: -days }), "red"] : days === 0 ? [t("row.today"), "orange"] : [t("row.daysLeft", { count: days }), "orange"]
  const { icon, tone, section } = KIND[row.kind]
  let title: string, sub: string, pill: [string, Tone] | null, action: ReactNode
  const openSection = (label: string) => <Button size="sm" variant="outline" onClick={() => onOpen(section)}>{label}</Button>
  if (row.kind === "late") {
    title = [row.name || t("row.noName"), row.number].join(" · ")
    sub = t("row.lateSub", { sum: sum(row.amount, row.currency), count: row.days })
    pill = [t("row.latePill"), "red"]
    action = <Button size="sm" variant="outline" asChild><Link href={`/invoices/${row.id}`}>{t("open")}</Link></Button>
  } else if (row.kind === "pay") {
    title = t("row.payTitle", { name: row.name, number: row.number })
    sub = t("row.paySub", { sum: sum(row.amount, row.currency) })
    pill = left(row.days)
    action = <Button size="sm" variant="outline" asChild><Link href={`/finance/pay/bill-${row.id}`}>{t("open")}</Link></Button>
  } else if (row.kind === "vat") {
    title = vatTitle(row.question, row.month)
    sub = t("row.vatSub", { month: tv(`months.${Number(row.month.slice(5))}`) })
    pill = left(row.days)
    action = openSection(t("answer"))
  } else {
    title = `${row.name || row.purpose || t("row.noName")} · ${row.direction === "out" ? "−" : "+"}${sum(row.amount, row.currency)}`
    sub = row.sure ? t("row.bankSure") : row.name && row.purpose ? row.purpose : t("row.bankAsk")
    pill = null
    action = openSection(t("look"))
  }
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 border-t border-border/60 py-2.5 first:border-t-0 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]" data-testid="panel-row">
      <Icon icon={icon} tone={tone} small />
      <div className="min-w-0"><p className="truncate text-sm font-medium">{title}</p><p className="truncate text-xs text-muted-foreground">{sub}</p></div>
      <span className="max-sm:col-start-2 max-sm:justify-self-start">{pill && <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE[pill[1]]}`}>{pill[0]}</span>}</span>
      <span className="max-sm:col-start-2 max-sm:justify-self-start">{action}</span>
    </div>
  )
}

// ─── The sections ────────────────────────────────────────────────────────────

interface Tile { id: string; icon: ElementType; tone: Tone; figure?: string; note: ReactNode; href?: string; fresh?: boolean }

function Wall({ data, onOpen, sum, day }: { data: PanelData; onOpen: (section: string) => void; sum: (amount: number) => string; day: (iso: string) => string }) {
  const t = useTranslations("finance.panel")
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const { tiles } = data
  const bad = (text: string) => <span className="text-red-700 dark:text-red-400">{text}</span>
  const warm = (text: string) => <span className="text-orange-700 dark:text-orange-400">{text}</span>
  const good = (text: string) => <span className="text-emerald-700 dark:text-emerald-400">{text}</span>
  const vat = tiles.vat
  const vatDays = vat?.due ? Math.round((Date.parse(vat.due) - Date.parse(data.today)) / 86_400_000) : 0
  const vatNote = !vat ? null : !vat.setUp ? t("fig.vatStart")
    : vat.state === "questions" ? warm(t("fig.vatQuestions", { count: vat.questions, days: vatDays }))
      : vat.state === "ready" ? good(t("fig.vatReady")) : vat.state === "sent" ? good(t("fig.vatSent")) : vat.state === "running" ? t("fig.vatRunning") : bad(t("fig.vatCheck"))

  const blocks: [string, Tile[]][] = [
    ["money", [
      { id: "bank", icon: Landmark, tone: "sand", figure: data.cash?.amount == null ? undefined : sum(data.cash.amount), note: tiles.bank.accounts === 0 ? t("fig.bankNone") : tiles.bank.waiting ? warm(t("fig.bankWaiting", { count: tiles.bank.waiting })) : t("fig.bankDone") },
      { id: "forecast", icon: TrendingUp, tone: "orange", fresh: true, href: "/finance/forecast", note: t("fig.forecast") },
      { id: "payments", icon: Banknote, tone: "calm", href: "/finance?tab=payments&view=registry", note: t("fig.payments", { count: tiles.payments.thisMonth }) },
      { id: "funds", icon: PiggyBank, tone: "green", figure: tiles.funds.count ? sum(tiles.funds.total) : undefined, note: t("fig.funds", { count: tiles.funds.count }) },
    ]],
    ["tax", [
      { id: "e-qaime", icon: FileSpreadsheet, tone: "calm", figure: tiles.eqaime.count ? t("fig.eqaime", { count: tiles.eqaime.count }) : undefined, note: tiles.eqaime.readAt ? t("fig.eqaimeRead", { day: day(tiles.eqaime.readAt) }) : t("fig.eqaimeNone") },
      { id: "risks", icon: ShieldCheck, tone: "sand", fresh: true, href: "/finance?tab=e-qaime&view=risks", note: "" },
      ...(vat ? [{ id: "vat", icon: Receipt, tone: "orange" as const, fresh: true, figure: vat.setUp && vat.month ? `${(vat.sum / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0₼` : undefined, note: vatNote }] : []),
    ]],
    ["in", [
      { id: "receivables", icon: ArrowDownToLine, tone: "red", figure: sum(data.receivables.total), note: data.receivables.overdueCount ? bad(t("fig.lateCount", { count: data.receivables.overdueCount })) : t("fig.noLate") },
      ...(checkPermission(role, "invoices", "read") ? [{ id: "recurring", icon: RefreshCw, tone: "calm" as const, href: "/invoices/recurring", note: t("fig.recurring", { count: tiles.recurring.count }) }] : []),
    ]],
    ["out", [
      { id: "payables", icon: ArrowUpFromLine, tone: "orange", figure: sum(data.payables.total), href: "/finance/pay", note: tiles.pay.toAgree ? warm(t("fig.toAgree", { count: tiles.pay.toAgree })) : data.payables.dueSoon ? warm(t("fig.dueSoon", { count: data.payables.dueSoon })) : t("fig.noDue") },
      { id: "monthly", icon: Repeat, tone: "calm", href: "/finance/pay?view=monthly", note: tiles.pay.monthly ? t("fig.monthly", { count: tiles.pay.monthly }) : t("fig.noMonthly") },
    ]],
  ]
  const tile = (one: Tile) => {
    const key = one.id === "e-qaime" ? "eqaime" : one.id
    const body = (
      <>
        <Icon icon={one.icon} tone={one.tone} />
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{t(`tile.${key}.name`)}{one.fresh && <span className="ml-2 rounded bg-primary px-1.5 py-px align-[2px] text-[10px] font-bold uppercase tracking-wide text-primary-foreground">{t("new")}</span>}</span>
          <span className="block text-xs text-muted-foreground">{t(`tile.${key}.what`)}</span>
        </span>
        <span className="text-right max-sm:col-start-2 max-sm:text-left">
          {one.figure && <span className="block whitespace-nowrap text-sm font-semibold tabular-nums">{one.figure}</span>}
          <span className="block text-xs text-muted-foreground">{one.note}</span>
        </span>
      </>
    )
    const look = "grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-1 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-primary sm:grid-cols-[auto_minmax(0,1fr)_auto]"
    return one.href
      ? <Link key={one.id} href={one.href} className={look} data-testid={`panel-tile-${one.id}`}>{body}</Link>
      : <button key={one.id} type="button" className={look} data-testid={`panel-tile-${one.id}`} onClick={() => onOpen(one.id)}>{body}</button>
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-tour-id="finance-wall" data-testid="panel-wall">
      {blocks.map(([block, list]) => (
        <Card key={block}><CardContent className="p-3">
          <h2 className="px-2 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t(`block.${block}`)}</h2>
          <div className="divide-y divide-border/60">{list.map(tile)}</div>
        </CardContent></Card>
      ))}
      <Card className="lg:col-span-2"><CardContent className="p-3">
        <h2 className="px-2 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t("block.whole")}</h2>
        {tile({ id: "overview", icon: BarChart3, tone: "green", note: "" })}
      </CardContent></Card>
    </div>
  )
}

"use client"

/**
 * «Panel» of «Təchizat» (docs/module-plans/procurement-merge.md, stage 7): first what waits for this person, then what is on its way
 * and what the buying costs. Every tile opens the place where it is dealt with.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowDown, ArrowUp, Check, ChevronRight, Loader2, RotateCw } from "lucide-react"
import { BLOCK, Badge, Block, Picture, Pill, Tag, Tile } from "@/components/erp/work-parts"
import { HelpButton } from "@/components/help/help-button"
import { tenderRequest } from "@/components/procurement/tender/parts"
import { HERO, LIGHT, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/format-date"
import { PANEL_DAYS, type PanelDays, type PanelMoney, type PanelView, type WaitKind, type Waiting } from "@/lib/procurement/panel/rules"
import { cn } from "@/lib/utils"

const PICTURE: Record<WaitKind, string> = { approve: "documents/signed", late: "documents/deadline", answer: "documents/mail", sale: "documents/sealed", changed: "documents/change", take: "kabinet/ask", choose: "warehouse/price", rejected: "documents/exit", send: "kabinet/approvals", papers: "documents/certificate", draft: "warehouse/draft" }
const LINK = "font-semibold underline-offset-4 hover:underline [overflow-wrap:anywhere]"

export function ProcurementPanel() {
  const t = useTranslations("procurement.panel")
  const [view, setView] = useState<PanelView | null>(null), [days, setDays] = useState<PanelDays>(90), [failed, setFailed] = useState(false), reads = useRef(0)
  const load = useCallback(() => {
    const read = ++reads.current
    tenderRequest<PanelView>(`panel?days=${days}`).then((next) => { if (read === reads.current) { setView(next); setFailed(false) } }, () => { if (read === reads.current) setFailed(true) })
  }, [days])
  useEffect(() => { load() }, [load])
  if (!view) return failed ? <div className={cn(BLOCK, "my-4 grid justify-items-center gap-3 py-10")} data-testid="panel-failed"><p className="text-muted-foreground">{t("failed")}</p><Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button></div> : <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
  const started = view.begun.supplier && view.begun.request && view.begun.order, [first, ...rest] = view.waits, total = view.waits.reduce((sum, one) => sum + one.count, 0)
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="procurement-panel">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-extrabold leading-tight">{t("title")}</h1><HelpButton slug="procurement-panel" variant="label" /></div>
      <section className={HERO} data-testid="panel-hero">
        <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)] @[760px]:gap-8 @[760px]:p-6">
          <div className="grid content-start gap-2.5">
            {view.name && <p className="text-[#dcc9ba]">{t("hello", { name: view.name })}</p>}
            <p className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[34px]" data-testid="panel-says">{total ? t("waiting", { count: total }) : t("calm")}</p>
            {first ? <p className="text-[#dcc9ba]">{t(`wait.${first.kind}`, { count: first.count })}{first.names.length > 0 && `: ${first.names.join(", ")}`}</p> : <p className="text-[#dcc9ba]">{t("calmText")}</p>}
            {first ? <div className="mt-2"><Link href={first.href} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="panel-first">{t(`act.${first.kind}`)}<ChevronRight aria-hidden /></Link></div>
              : view.mayAsk && started && <div className="mt-2"><Link href="/procurement/requests?new=1" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="panel-new">{t("newRequest")}</Link></div>}
          </div>
          <dl className="grid grid-cols-2 content-center gap-x-4 gap-y-3 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
            {([["requests", "/procurement/requests"], ["asked", "/procurement/requests"], ["sales", "/procurement/tenders"], ["onWay", "/procurement/orders"]] as const).map(([key, href]) => <div key={key}><dt className="text-sm text-[#dcc9ba]">{t(`doing.${key}`)}</dt><dd><Link href={href} className="text-[26px] font-bold leading-tight tabular-nums underline-offset-4 hover:underline" data-testid={`panel-doing-${key}`}>{view.doing[key]}</Link></dd></div>)}
          </dl>
        </div>
      </section>
      {!started && view.mayWrite && <FirstSteps begun={view.begun} />}
      {rest.length > 0 && <Block title={t("alsoWaits")} testId="panel-waits"><ul className="grid grid-cols-[minmax(0,1fr)] gap-3 @[620px]:grid-cols-2 @[1000px]:grid-cols-3">{rest.map((one) => <li key={one.kind}><WaitTile one={one} /></li>)}</ul></Block>}
      {view.coming.length > 0 && <Coming rows={view.coming} />}
      {view.money && (view.money.orders > 0 || view.money.before > 0 || view.money.other.length > 0 || view.money.months.some((one) => one.total > 0)) && <MoneyPart money={view.money} days={days} onDays={setDays} />}
    </div>
  )
}

function WaitTile({ one }: { one: Waiting }) {
  const t = useTranslations("procurement.panel")
  return <Tile picture={PICTURE[one.kind]} href={one.href} name={t(`wait.${one.kind}`, { count: one.count })} text={<>{one.names.join(", ")}{one.count > one.names.length && ` ${t("more", { count: one.count - one.names.length })}`}</>} testId={`panel-wait-${one.kind}`} />
}

function FirstSteps({ begun }: { begun: PanelView["begun"] }) {
  const t = useTranslations("procurement.panel.first"), STEPS = [["supplier", "/procurement/suppliers", "warehouse/party"], ["request", "/procurement/requests?new=1", "kabinet/ask"], ["order", "/procurement/requests", "accounting/carriage"]] as const, now = STEPS.find(([key]) => !begun[key])?.[0]
  return (
    <Block title={t("title")} testId="panel-start"><p className="-mt-2 mb-4 text-muted-foreground">{t("text")}</p>
      <ol className="grid grid-cols-[minmax(0,1fr)] gap-3 @[760px]:grid-cols-3">{STEPS.map(([key, href, picture], index) => (
        <li key={key} className={cn("grid content-start gap-3 rounded-2xl border p-4", key === now && "border-2 border-primary")} data-testid={`panel-start-${key}`}>
          <span className="flex items-center gap-3"><Picture name={picture} /><b className="text-lg leading-tight">{index + 1}. {t(`${key}.name`)}</b></span><span className="text-muted-foreground">{t(`${key}.text`)}</span>
          {begun[key] ? <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300"><Check className="size-4" aria-hidden />{t("done")}</span> : key === now && <Button asChild className="h-11 rounded-xl"><Link href={href}>{t(`${key}.act`)}</Link></Button>}
        </li>
      ))}</ol>
    </Block>
  )
}

function Coming({ rows }: { rows: PanelView["coming"] }) {
  const t = useTranslations("procurement.panel"), { day } = useCardDays()
  return (
    <Block title={t("coming")} testId="panel-coming"><ul className="grid grid-cols-[minmax(0,1fr)] gap-3 @[620px]:grid-cols-2 @[1000px]:grid-cols-3">{rows.map((one) => (
      <li key={one.id}><Link href={`/procurement/orders/${one.id}`} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border p-3 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one.late && "border-destructive/50")}><Badge name={one.supplier} round /><span className="min-w-0 flex-1 basis-36"><b className="block leading-snug [overflow-wrap:anywhere]">{one.supplier}</b><span className="text-sm text-muted-foreground">{one.number}</span></span><Tag tone={one.late ? "bad" : "plain"}>{one.late ? t("wasDue", { day: day(one.day) }) : day(one.day)}</Tag></Link></li>
    ))}</ul></Block>
  )
}

/** A line of a sum with its share as a bar. */
function Bars({ rows, currency }: { rows: { key: string; name: string; total: number; href?: string }[]; currency: string }) {
  const locale = useLocale(), top = Math.max(...rows.map((one) => one.total), 0.01)
  return <ul className="grid gap-3">{rows.map((one) => <li key={one.key} className="grid gap-1.5"><span className="flex items-baseline justify-between gap-3">{one.href ? <Link href={one.href} className={LINK}>{one.name}</Link> : <span className="font-semibold [overflow-wrap:anywhere]">{one.name}</span>}<b className="shrink-0 tabular-nums">{sumText(one.total, currency, locale)}</b></span><span aria-hidden className="block h-2.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (one.total / top) * 100)}%` }} /></span></li>)}</ul>
}

function MoneyPart({ money, days, onDays }: { money: PanelMoney; days: PanelDays; onDays: (days: PanelDays) => void }) {
  const t = useTranslations("procurement.panel.money"), locale = useLocale(), sum = (value: number) => sumText(value, money.currency, locale), change = money.before > 0 ? Math.round(((money.spent - money.before) / money.before) * 100) : null, top = Math.max(...money.months.map((one) => one.total), 0.01)
  const [month, setMonth] = useState<string | null>(null), shown = money.months.find((one) => one.month === month) ?? money.months.at(-1)!, monthText = (value: string, short = false) => formatDate(new Date(`${value}-15T12:00:00Z`), locale, short ? { month: "short" } : { month: "long", year: "numeric" })
  return (
    <section className="space-y-4" data-testid="panel-money">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2"><h2 className="text-xl font-extrabold">{t("title")}</h2><div className="flex flex-wrap gap-2">{PANEL_DAYS.map((one) => <Pill key={one} on={days === one} onPress={() => onDays(one)} testId={`panel-days-${one}`}>{t(`days.${one}`)}</Pill>)}</div></div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @[760px]:grid-cols-2">
        <div className={cn(BLOCK, "grid content-start gap-1.5")} data-testid="panel-spent"><span className="text-muted-foreground">{t("spent", { count: money.orders })}</span><b className="text-[30px] leading-tight tracking-tight tabular-nums">{sum(money.spent)}</b>
          {change !== null && <span className="flex items-center gap-1.5 text-sm text-muted-foreground">{change > 0 ? <ArrowUp className="size-4" aria-hidden /> : change < 0 && <ArrowDown className="size-4" aria-hidden />}{change === 0 ? t("same") : t(change > 0 ? "moreThan" : "lessThan", { pct: Math.abs(change), sum: sum(money.before) })}</span>}
          {money.other.length > 0 && <span className="text-sm text-muted-foreground">{t("other", { sums: money.other.map((one) => sumText(one.total, one.currency, locale)).join(", ") })}</span>}</div>
        <div className={cn(BLOCK, "grid content-start gap-1.5")} data-testid="panel-saved"><span className="text-muted-foreground">{t(money.saved && money.saved.sum < 0 ? "overpaid" : "saved")}</span>
          {money.saved ? <><b className={cn("text-[30px] leading-tight tracking-tight tabular-nums", money.saved.sum > 0 && "text-emerald-800 dark:text-emerald-300")}>{sum(Math.abs(money.saved.sum))}</b><span className="text-sm text-muted-foreground">{t("savedHow", { count: money.saved.orders, all: money.orders })}</span></> : <><b className="text-lg leading-snug">{t("noCompare")}</b><span className="text-sm text-muted-foreground">{t("noCompareText")}</span></>}</div>
      </div>
      <Block title={t("months")} side={<span className="tabular-nums"><span className="text-muted-foreground">{monthText(shown.month)}</span> <b>{sum(shown.total)}</b></span>} testId="panel-months">
        <div className="flex h-44 items-end gap-1.5 @[620px]:gap-3">{money.months.map((one) => <button key={one.month} type="button" aria-pressed={one.month === shown.month} aria-label={`${monthText(one.month)}: ${sum(one.total)}`} onClick={() => setMonth(one.month)} className="group flex h-full min-w-0 flex-1 flex-col justify-end gap-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className={cn("block w-full rounded-t-lg transition-colors", one.month === shown.month ? "bg-primary" : "bg-primary/30 group-hover:bg-primary/50")} style={{ height: `${Math.max(one.total ? 3 : 1, (one.total / top) * 100)}%` }} /><span className={cn("truncate text-center text-xs", one.month === shown.month ? "font-bold" : "text-muted-foreground")}>{monthText(one.month, true)}</span></button>)}</div>
      </Block>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @[860px]:grid-cols-2">
        {money.suppliers.length > 0 && <Block title={t("suppliers")} testId="panel-suppliers"><Bars currency={money.currency} rows={money.suppliers.map((one) => ({ key: one.id, name: one.name, total: one.total, href: `/procurement/suppliers/${one.id}` }))} /></Block>}
        {money.categories.length > 0 && <Block title={t("categories")} testId="panel-categories"><Bars currency={money.currency} rows={money.categories.map((one) => ({ key: one.name, name: one.name || t("noCategory"), total: one.total }))} /></Block>}
      </div>
      {money.budgets.length > 0 && <Block title={t("budgets")} side={<Link href="/procurement/budgets" className={cn(LINK, "text-orange-800 dark:text-orange-300")}>{t("allBudgets")}</Link>} testId="panel-budgets"><ul className="grid grid-cols-[minmax(0,1fr)] gap-3 @[620px]:grid-cols-2">{money.budgets.map((one) => { const over = one.free < 0; return (
        <li key={one.id}><Link href={`/procurement/budgets/${one.id}`} className="grid gap-2 rounded-2xl border p-3.5 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex items-baseline justify-between gap-3"><b className="[overflow-wrap:anywhere]">{[one.name, one.category].filter(Boolean).join(", ")}</b><span className="shrink-0 tabular-nums">{Math.round(one.usedPct)}%</span></span><span aria-hidden className="block h-2.5 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full", over ? "bg-red-600" : one.state === "low" ? "bg-amber-500" : "bg-emerald-600")} style={{ width: `${Math.min(100, Math.max(2, one.usedPct))}%` }} /></span><span className={cn("text-sm", over ? "font-semibold text-red-700 dark:text-red-400" : "text-muted-foreground")}>{t(over ? "over" : "free", { sum: sum(Math.abs(one.free)) })}</span></Link></li>
      ) })}</ul></Block>}
      <Link href="/procurement/reports" className={cn(LINK, "inline-flex min-h-11 items-center gap-1 text-orange-800 dark:text-orange-300")}>{t("report")}<ChevronRight className="size-4" aria-hidden /></Link>
    </section>
  )
}

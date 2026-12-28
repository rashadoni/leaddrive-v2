"use client"

/**
 * «Кому отложено?» (ERP card 047f, rules B-621–B-627; the owner's drawing docs/mockups/erp-reserve): a card for each customer — the goods, until which day, who promised
 * them — and three presses: sell, keep longer, let go. What ends first stands first. At the foot — the company's rule: how many days, and whether a paid invoice is kept by itself.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Search } from "lucide-react"
import { toast } from "sonner"
import { saleHref } from "@/components/erp/keep-goods"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO } from "@/components/erp/payment-parts"
import { withUnit } from "@/components/erp/production-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { DayChoice, useLeft } from "@/components/erp/reserve-parts"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, BLOCK, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { SCALE, toUnits } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { dayAfter, daysLeft, RESERVE_DAYS_MOST, RESERVE_GROUPS, untilProblem, type ReserveGroup, type ReserveSource } from "@/lib/erp/reserve"
import type { Reserved, ReservedShelf, ReserveSettings } from "@/lib/erp/reserve-store"
import { cn } from "@/lib/utils"

export const RESERVED_PAGE_ADDRESS = "/warehouse/reserved"
export type ReservedAnswer = ReservedShelf & { settings: ReserveSettings; mayWrite: boolean; maySet: boolean; invoices: boolean }
const SOURCE_PAGE: Record<ReserveSource, string> = { deal: "/deals", quote: "/quotes", invoice: "/invoices" }

export function ReservedPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.reserve")
  const guide = useScreenGuide("reserve")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [group, setGroup] = useState<ReserveGroup>("all")
  const [search, setSearch] = useState("")
  const [data, setData] = useState<ReservedAnswer | null>(null)
  const [failed, setFailed] = useState("")
  const [turn, setTurn] = useState(0)
  const query = (skip = 0) => `/reserved?${new URLSearchParams({ group, ...(search.trim() ? { search: search.trim() } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(skip ? { skip: String(skip) } : {}) })}`
  const address = query()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<ReservedAnswer>(address).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, address.includes("search=") ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [address, problemText, turn])
  const again = () => setTurn((now) => now + 1)
  const more = async () => {
    if (!data) return
    try { const next = await warehouseRequest<ReservedAnswer>(query(data.rows.length)); setData({ ...next, rows: [...data.rows, ...next.rows] }) } catch (error) { setFailed(problemText(error)) }
  }
  const groups = RESERVE_GROUPS.filter((one) => one === "all" || one === "soon" || (data?.counts[one] ?? 0) > 0)
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="reserved-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/warehouse" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("panel")}</Link>{filter}
      </div>
      <section className={BLOCK}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name="reserve" size="lg" />
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="reserved-title">{!data ? t("name") : data.counts.all === 0 ? t("none") : data.total ? t("title", { customers: data.customers, amount: withUnit(data.total.quantity, data.total.unit) }) : t("titlePlain", { customers: data.customers })}</h1>
            <p className="text-muted-foreground">{t("means")}</p><GuideButton guide={guide} />
          </div>
        </div>
        {data && data.counts.all > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-2.5 @[48rem]:auto-cols-fr @[48rem]:grid-flow-col @[48rem]:grid-cols-none" role="group" aria-label={t("name")}>
            {groups.map((one) => (
              <button key={one} type="button" aria-pressed={group === one} onClick={() => setGroup(one)} data-testid={`reserved-${one}`} className={cn("rounded-2xl border-2 px-4 py-3 text-left leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", group === one ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:border-border")}>
                <b className="block text-2xl font-extrabold tabular-nums">{data.counts[one]}</b><span className="text-sm font-medium text-muted-foreground">{t(`groups.${one}`)}</span>
              </button>
            ))}
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="reserved-failed">{failed}</p>}
      {data && (data.counts.all > 6 || search) && (
        <div className="relative"><Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("find")} aria-label={t("find")} className="h-12 rounded-xl bg-card pl-12 text-base" autoComplete="off" data-testid="reserved-search" /></div>
      )}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : (
        <>
          {data.rows.length > 0 ? (
            <div className="grid gap-4 @[44rem]:grid-cols-2 @[70rem]:grid-cols-3" data-testid="reserved-cards">{data.rows.map((row) => <Kept key={row.id} row={row} data={data} onChanged={again} />)}</div>
          ) : (
            <section className={cn(BLOCK, "text-center")} data-testid="reserved-empty"><p className="font-semibold">{t(data.counts.all ? "nothingHere" : "how")}</p>{!data.counts.all && <p className="mx-auto mt-1 max-w-xl text-muted-foreground">{t("howMeans")}</p>}</section>
          )}
          {data.more && <Button variant="outline" className="min-h-11 w-full bg-card" onClick={() => void more()} data-testid="reserved-more">{t("more")}</Button>}
          {data.maySet && <Rules key={JSON.stringify(data.settings)} settings={data.settings} invoices={data.invoices} onSaved={(settings) => setData({ ...data, settings })} />}
        </>
      )}
    </div>
  )
}

function Kept({ row, data, onChanged }: { row: Reserved; data: ReservedAnswer; onChanged: () => void }) {
  const t = useTranslations("erpWork.reserve")
  const problemText = useErpProblem()
  const { day } = useDays()
  const left = useLeft(data.today)
  const [until, setUntil] = useState("")
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const soon = daysLeft(data.today, row.until) <= 1
  const run = async (press: () => Promise<unknown>, said: string) => {
    setBusy(true)
    try { await press(); toast.success(said); onChanged() } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  return (
    <section className={cn(BLOCK, "@container flex flex-col gap-3.5")} data-testid={`kept-${row.id}`}>
      <div className="flex items-center gap-3"><Badge name={row.counterparty} round />
        <div className="min-w-0 flex-1"><h2 className="break-words text-lg font-bold leading-tight">{row.counterparty}</h2>
          <p className="break-words text-sm text-muted-foreground">{[row.author, row.warehouse].filter(Boolean).join(" · ")}{row.source && <>{row.author || row.warehouse ? " · " : ""}<Link href={`${SOURCE_PAGE[row.source.kind]}/${encodeURIComponent(row.source.id)}`} className="underline-offset-2 hover:underline" data-testid="kept-source">{t(`source.${row.source.kind}`, { label: row.source.label })}</Link></>}</p></div>
      </div>
      <div className="flex flex-wrap gap-2"><Tag tone={soon ? "bad" : "hot"}>{left(row.until)}</Tag>{row.paid && <Tag tone="good">{t("paid")}</Tag>}</div>
      <ul className="flex-1 space-y-2">
        {row.lines.map((line) => {
          const waits = toUnits(line.quantity, SCALE.quantity) - toUnits(line.kept, SCALE.quantity)
          return <li key={line.itemId} className="flex items-baseline justify-between gap-3"><span className="min-w-0 break-words font-medium leading-snug">{line.name}{waits > 0n && <span className="block text-sm text-muted-foreground" data-testid="kept-waits">{t("ofThem", { kept: withUnit(line.kept, line.unit) })}</span>}</span><b className="whitespace-nowrap tabular-nums">{withUnit(line.quantity, line.unit)}</b></li>
        })}
      </ul>
      {failed && <p className="text-sm text-destructive" role="alert">{failed}</p>}
      {data.mayWrite && (asking ? (
        <div className="space-y-3 rounded-2xl border-2 border-primary bg-primary/5 p-3" data-testid="kept-asking">
          <b className="block leading-tight">{t("howLonger")}</b>
          <DayChoice today={data.today} most={data.settings.days} value={until} onChange={setUntil} />
          <div className="flex gap-2"><Button className="min-h-11 flex-1" disabled={busy || !until || untilProblem(data.today, until, data.settings.days) !== null} onClick={() => void run(() => warehouseRequest(`/reserved/${row.id}`, { method: "PUT", body: { until } }), t("done.longer", { day: day(until) }))} data-testid="kept-confirm">{until && !untilProblem(data.today, until, data.settings.days) ? t("confirmLonger", { day: day(until) }) : t("longer")}</Button><Button variant="ghost" className="min-h-11" onClick={() => setAsking(false)}>{t("notNow")}</Button></div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button asChild className="col-span-2 min-h-11"><Link href={saleHref(row)} data-testid="kept-sell">{t("sell")}</Link></Button>
          <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => { setUntil(dayAfter(data.today, Math.min(7, data.settings.days))); setAsking(true) }} data-testid="kept-longer">{t("longer")}</Button>
          <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void run(() => warehouseRequest(`/reserved/${row.id}`, { method: "DELETE" }), t("done.free"))} data-testid="kept-free">{t("letGo")}</Button>
        </div>
      ))}
    </section>
  )
}

function Rules({ settings, invoices, onSaved }: { settings: ReserveSettings; invoices: boolean; onSaved: (settings: ReserveSettings) => void }) {
  const t = useTranslations("erpWork.reserve")
  const problemText = useErpProblem()
  const [days, setDays] = useState(String(settings.days))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const typed = /^\d{1,3}$/.test(days.trim()) ? Number(days.trim()) : 0, right = typed >= 1 && typed <= RESERVE_DAYS_MOST
  const save = async (next: ReserveSettings) => {
    setBusy(true)
    try { onSaved(await warehouseRequest<ReserveSettings>("/reserved/settings", { method: "PUT", body: next })); setFailed(""); toast.success(t("rules.saved")) } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  return (
    <section className={cn(BLOCK, "grid gap-x-8 gap-y-4 @[52rem]:grid-cols-2")} data-testid="reserve-rules">
      <div><h2 className="text-lg font-bold leading-tight">{t("rules.days")}</h2><p className="text-sm text-muted-foreground">{t("rules.daysMeans")}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2.5"><Input inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} aria-label={t("rules.days")} aria-invalid={!right} className="h-11 w-24 text-center text-base font-bold" data-testid="rule-days" /><Button variant="outline" className="min-h-11" disabled={busy || !right || typed === settings.days} onClick={() => void save({ ...settings, days: typed })} data-testid="rule-save">{t("rules.save")}</Button></div>
        {!right && <p className="mt-1.5 text-sm font-semibold text-red-700 dark:text-red-300" role="alert">{t("rules.wrong", { most: RESERVE_DAYS_MOST })}</p>}</div>
      {invoices && <label className="flex items-start justify-between gap-4"><span><span className="block text-lg font-bold leading-tight">{t("rules.paid")}</span><span className="text-sm text-muted-foreground">{t("rules.paidMeans")}</span></span><Switch checked={settings.paid} disabled={busy} onCheckedChange={(paid: boolean) => void save({ ...settings, paid })} data-testid="rule-paid" /></label>}
      {failed && <p className="text-sm text-destructive @[52rem]:col-span-2" role="alert">{failed}</p>}
    </section>
  )
}

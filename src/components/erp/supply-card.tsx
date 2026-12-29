"use client"

/**
 * One item of «Что скоро закончится?» (ERP card 047c, rule B-608; the owner's drawing docs/mockups/erp-low-stock): how it leaves week by week, how many days to keep
 * it for, how long it travels, how it comes in packs — and beside them the shelf: what is there, when to order, up to how much. Every answer moves the shelf at once.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2 } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO, manat } from "@/components/erp/payment-parts"
import { withUnit } from "@/components/erp/production-parts"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { SUPPLY_PAGE_ADDRESS } from "@/components/erp/supply"
import { Badge, BLOCK, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatFigure, readNumber, SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { DAYS_MAX, KEEP_CHOICES, KEEP_DAYS, LEAD_DAYS, supplyOf, supplyProblem, USED_DAYS, type SupplyProblem, type SupplyRules } from "@/lib/erp/supply"
import type { SupplyCard } from "@/lib/erp/supply-store"
import { cn } from "@/lib/utils"

type Answer = { card: SupplyCard; sums: boolean; mayWrite: boolean }
/** What is typed; "" — the program's own. */
interface Draft { keep: string; lead: string; pack: string; own: boolean; least: string; most: string }
const typedOf = ({ rules, item }: SupplyCard): Draft => ({
  keep: rules.keepDays === null ? "" : String(rules.keepDays), lead: rules.leadDays === null ? "" : String(rules.leadDays), pack: rules.pack === null ? "" : withUnit(rules.pack, ""),
  own: rules.own !== null, least: withUnit(rules.own?.least ?? item?.least ?? "0", ""), most: withUnit(rules.own?.most ?? item?.most ?? "0", ""),
})
const whole = (text: string) => (text.trim() === "" ? null : /^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : NaN)
const quantity = (text: string) => { const value = readNumber(text); return value === null || value.startsWith("-") ? "" : fromUnits(toUnits(value, SCALE.quantity), SCALE.quantity) }
const rulesOf = (draft: Draft): SupplyRules => ({ keepDays: whole(draft.keep), leadDays: whole(draft.lead), pack: draft.pack.trim() === "" ? null : quantity(draft.pack), own: draft.own ? { least: quantity(draft.least), most: quantity(draft.most) } : null })

export function SupplyCardPage({ id, filter }: { id: string; filter?: ReactNode }) {
  const t = useTranslations("erpWork.supply")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const asked = organization ? `?${new URLSearchParams({ [ORGANIZATION_PARAM]: organization })}` : ""
  useEffect(() => {
    let live = true
    warehouseRequest<Answer>(`/supply/${id}${asked}`).then((next) => { if (live) { setAnswer(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [asked, id, problemText])
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="supply-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`${SUPPLY_PAGE_ADDRESS}${asked}`} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("name")}</Link>{filter}
      </div>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="supply-failed">{failed}</p>}
      {!answer ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
        : <Card key={JSON.stringify(answer.card.rules)} id={id} asked={asked} answer={answer} onSaved={setAnswer} />}
    </div>
  )
}

function Card({ id, asked, answer, onSaved }: { id: string; asked: string; answer: Answer; onSaved: (next: Answer) => void }) {
  const t = useTranslations("erpWork.supply")
  const problemText = useErpProblem()
  const { card, mayWrite } = answer, { item } = card
  const { day } = useDays(card.today)
  const [draft, setDraft] = useState<Draft>(() => typedOf(card))
  const [wrong, setWrong] = useState<SupplyProblem | null>(null)
  const [state, setState] = useState<"idle" | "busy" | "saved" | string>("idle")
  const set = (change: Partial<Draft>) => { setDraft((now) => ({ ...now, ...change })); setWrong(null); setState("idle") }
  const rules = rulesOf(draft), broken = supplyProblem(rules)
  // The days of the road when nobody says them: by the last orders, else a week.
  const road = card.rules.leadDays === null && item ? item.leadDays : card.roads.length ? [...card.roads].map((one) => one.days).sort((a, b) => a - b)[Math.floor(card.roads.length / 2)] : LEAD_DAYS
  const pack = rules.pack ?? (card.rules.pack === null ? item?.pack : undefined) ?? "0.000"
  // What is promised to customers is not there to live on (card 047f).
  const free = fromUnits(toUnits(item?.held ?? "0", SCALE.quantity) - toUnits(item?.promised ?? "0", SCALE.quantity), SCALE.quantity)
  const counted = broken ? null : supplyOf({ held: free, used: item?.used ?? "0.000", days: item?.usedDays ?? USED_DAYS, coming: "0.000", leadDays: rules.leadDays ?? road, keepDays: rules.keepDays ?? KEEP_DAYS, own: rules.own, pack })
  const keep = rules.keepDays ?? KEEP_DAYS, top = Math.max(1, ...card.weeks.map((one) => Number(one.quantity)))
  const changed = JSON.stringify(rules) !== JSON.stringify(card.rules)
  const save = async () => {
    if (broken) { setWrong(broken); return }
    setState("busy")
    try { onSaved(await warehouseRequest<Answer>(`/supply/${id}${asked}`, { method: "PUT", body: rules })) } catch (error) {
      const field = error instanceof ErpError ? (error.more as Partial<SupplyProblem>) : {}
      if (field.field && field.problem) setWrong(field as SupplyProblem)
      setState(problemText(error))
    }
  }
  const field = (key: SupplyProblem["field"]) => (wrong?.field === key ? <p className="mt-1.5 text-sm font-semibold text-red-700 dark:text-red-300" role="alert" data-testid={`problem-${key}`}>{t(`problems.${wrong.problem}`, { max: DAYS_MAX })}</p> : null)
  return (
    <>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Badge name={card.name} />
        <div className="min-w-0 flex-1"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{card.name}</h1><p className="text-muted-foreground">{[item?.supplier, item?.price && t("card.price", { price: manat(item.price) }), item && item.pack !== "0.000" && t("card.pack", { size: withUnit(item.pack, card.unit) })].filter(Boolean).join(" · ") || t("card.unknown")}</p></div>
        <Button asChild variant="outline" className="min-h-11"><Link href={`/warehouse/reports/stock?${new URLSearchParams({ item: id })}`}>{t("card.story")}</Link></Button>
      </section>
      <div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1fr)_22.5rem]">
        <div className="space-y-4">
          <section className={BLOCK} data-testid="supply-weeks">
            <h2 className="text-lg font-bold leading-tight">{item && item.daily !== "0.000" ? t("card.leaves", { quantity: `${formatFigure(item.daily, 1).replace(/[,.]0$/, "")}${card.unit ? ` ${card.unit}` : ""}` }) : t("card.still")}</h2>
            <p className="text-sm text-muted-foreground">{t("card.weeks")}</p>
            <ol className="mt-3.5 flex h-36 items-end gap-1.5" aria-label={t("card.weeks")}>
              {card.weeks.map((week, index) => {
                const share = Math.max(0, Number(week.quantity)) / top, late = index >= card.weeks.length - 4
                return (
                  <li key={week.from} className="flex h-full flex-1 flex-col justify-end text-center text-xs font-bold tabular-nums" aria-label={`${day(week.from)}: ${withUnit(week.quantity, card.unit)}`} title={`${day(week.from)}: ${withUnit(week.quantity, card.unit)}`}>
                    <span className="max-sm:hidden" aria-hidden>{week.quantity === "0.000" ? "" : withUnit(week.quantity, "")}</span>
                    <span className={cn("mt-1 rounded-t-md rounded-b-sm", late ? "bg-primary" : "bg-primary/30")} style={{ height: `${Math.max(share * 82, 2)}%` }} aria-hidden />
                  </li>
                )
              })}
            </ol>
          </section>
          <section className={BLOCK}>
            <h2 className="text-lg font-bold leading-tight">{t("card.keep")}</h2>
            <div className="mt-3 grid grid-cols-2 gap-2.5 @[40rem]:grid-cols-4" role="group" aria-label={t("card.keep")}>
              {KEEP_CHOICES.map((days) => <button key={days} type="button" disabled={!mayWrite || draft.own} aria-pressed={!draft.own && keep === days} onClick={() => set({ keep: days === KEEP_DAYS ? "" : String(days) })} data-testid={`keep-${days}`} className={cn("rounded-2xl border-2 px-2 py-3 font-bold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50", !draft.own && keep === days ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:border-border")}>{t(`card.keepFor.${days}`)}</button>)}
            </div>
            <label className="mt-3 flex flex-wrap items-center gap-2.5 text-muted-foreground">{t("card.keepOther")}<Input inputMode="numeric" className="h-11 w-24 text-center text-base font-bold" value={draft.keep} placeholder={String(KEEP_DAYS)} disabled={!mayWrite || draft.own} onChange={(event) => set({ keep: event.target.value })} aria-invalid={wrong?.field === "keepDays"} data-testid="keep-days" />{t("card.days")}</label>
            {field("keepDays")}
          </section>
          <section className={BLOCK}>
            <h2 className="text-lg font-bold leading-tight">{t("card.road", { days: rules.leadDays !== null && !Number.isNaN(rules.leadDays) ? rules.leadDays : road })}</h2>
            <p className="text-sm text-muted-foreground">{t(card.roads.length ? "card.roadBy" : "card.roadNobody")}</p>
            {card.roads.length > 0 && <ul className="mt-3 flex gap-2">{card.roads.map((one, index) => <li key={index} className="flex-1 rounded-xl bg-muted/60 px-1.5 py-2.5 text-center leading-tight"><b className="block text-lg font-extrabold tabular-nums">{one.days}</b><small className="text-muted-foreground">{one.day.slice(8)}.{one.day.slice(5, 7)}</small></li>)}</ul>}
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
              <label className="flex flex-wrap items-center gap-2.5 text-muted-foreground">{t("card.roadOwn")}<Input inputMode="numeric" className="h-11 w-24 text-center text-base font-bold" value={draft.lead} placeholder={String(road)} disabled={!mayWrite} onChange={(event) => set({ lead: event.target.value })} aria-invalid={wrong?.field === "leadDays"} data-testid="lead-days" />{t("card.days")}</label>
              <label className="flex flex-wrap items-center gap-2.5 text-muted-foreground">{t("card.packOwn")}<Input inputMode="decimal" className="h-11 w-24 text-center text-base font-bold" value={draft.pack} placeholder={item && card.rules.pack === null && item.pack !== "0.000" ? withUnit(item.pack, "") : "1"} disabled={!mayWrite} onChange={(event) => set({ pack: event.target.value })} aria-invalid={wrong?.field === "pack"} data-testid="pack-size" />{card.unit}</label>
            </div>
            {field("leadDays")}{field("pack")}
          </section>
        </div>
        <section className={cn(BLOCK, "@[64rem]:sticky @[64rem]:top-4")} data-testid="supply-shelf">
          <h2 className="text-lg font-bold leading-tight" data-testid="shelf-title">{counted ? t("card.tell", { quantity: withUnit(counted.least, card.unit) }) : t("card.tellNothing")}</h2>
          {counted && <Shelf held={free} least={counted.least} most={counted.most} />}
          {Number(item?.promised) > 0 && <p className="mt-2 text-sm text-muted-foreground" data-testid="shelf-promised">{t("card.promised", { held: withUnit(item!.held, card.unit), quantity: withUnit(item!.promised, card.unit) })}</p>}
          <label className="mt-4 flex items-start gap-2.5"><input type="checkbox" className="mt-0.5 size-5 accent-orange-600" checked={draft.own} disabled={!mayWrite} onChange={(event) => set({ own: event.target.checked })} data-testid="own-limits" /><span>{t("card.own")}</span></label>
          {draft.own && (
            <div className="mt-3 grid grid-cols-2 gap-3">
              {(["least", "most"] as const).map((key) => <label key={key} className="text-sm text-muted-foreground">{t(`card.${key}`)}<Input inputMode="decimal" className="mt-1 h-11 text-center text-base font-bold text-foreground" value={draft[key]} disabled={!mayWrite} onChange={(event) => set({ [key]: event.target.value })} aria-invalid={wrong?.field === key} data-testid={`own-${key}`} />{field(key)}</label>)}
            </div>
          )}
          {mayWrite && <Button className="mt-4 min-h-12 w-full text-base font-semibold" variant={changed ? "default" : "outline"} disabled={!changed || state === "busy"} onClick={() => void save()} data-testid="supply-save">{state === "busy" && <Loader2 className="size-5 animate-spin" aria-hidden />} {t(changed ? "card.save" : "card.saved")}</Button>}
          {state !== "idle" && state !== "busy" && state !== "saved" && !wrong && <p className="mt-2 text-sm text-destructive" role="alert">{state}</p>}
        </section>
      </div>
    </>
  )
}

/** The shelf: how full it is, the mark to order at and the mark to fill up to; the words of near marks are moved apart. */
function Shelf({ held, least, most }: { held: string; least: string; most: string }) {
  const t = useTranslations("erpWork.supply.card")
  const value = (text: string) => Math.max(0, Number(text)), top = Math.max(value(held), value(most), value(least), 1) * 1.18
  const at = (text: string) => (value(text) / top) * 100
  const marks = ([["held", held, "text-foreground"], ["orderAt", least, "text-orange-800 dark:text-orange-300"], ["fillTo", most, "text-emerald-800 dark:text-emerald-300"]] as const)
    .map(([key, text, tone]) => ({ key, text, tone, at: at(text) })).sort((a, b) => a.at - b.at)
  const words = marks.reduce<((typeof marks)[number] & { word: number })[]>((all, mark) => [...all, { ...mark, word: Math.max(mark.at, (all.at(-1)?.word ?? -100) + 15) }], [])
  return (
    <div className="mt-3 grid h-80 grid-cols-[minmax(0,1fr)_7.5rem] gap-4" role="img" aria-label={words.map((one) => `${t(one.key)} ${withUnit(one.text, "")}`).join(", ")}>
      <div className="relative overflow-hidden rounded-3xl border-2 bg-muted/60">
        <span className={cn("absolute inset-x-0 bottom-0 transition-[height] duration-500", value(held) <= value(least) ? "bg-gradient-to-t from-[#ea580c] to-[#f0a35e]" : "bg-[#2ea160]")} style={{ height: `${at(held)}%` }} />
        <span className="absolute inset-x-0 border-t-[3px] border-dashed border-foreground transition-[bottom] duration-500" style={{ bottom: `${at(least)}%` }} />
        <span className="absolute inset-x-0 border-t-[3px] border-dashed border-[#2ea160] transition-[bottom] duration-500" style={{ bottom: `${at(most)}%` }} />
      </div>
      <div className="relative" aria-hidden>
        {words.map((one) => <p key={one.key} className="absolute inset-x-0 translate-y-1/2 text-sm leading-tight text-muted-foreground transition-[bottom] duration-500" style={{ bottom: `clamp(1.25rem, ${one.word}%, calc(100% - 1.25rem))` }} data-testid={`mark-${one.key}`}><b className={cn("block text-xl font-extrabold tabular-nums", one.tone)}>{withUnit(one.text, "")}</b>{t(one.key)}</p>)}
      </div>
    </div>
  )
}

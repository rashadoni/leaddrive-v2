"use client"

/**
 * «Поставить на учёт» (ERP card 047h, rules B-641–B-645, B-647; the owner's drawing docs/mockups/erp-equipment): what came to the warehouse or what was there before, what it
 * is, where it works and how much of it wears out a year; beside the questions — how it will wear, by the count the books use.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Loader2, Minus, Plus, Search } from "lucide-react"
import { assetAddress, BackTo, homeAddress, KindChoice, NEW_TERMS, PlaceChoice, roundManat, termsBody, useMonthWords, WearQuestions, YearsChart, type Terms } from "@/components/erp/asset-parts"
import { CHOICE, chosen, Question } from "@/components/erp/document-steps"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GO, manat } from "@/components/erp/payment-parts"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { Badge, BLOCK, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { firstWear, percentOf, sumOf, sumsProblem, wearOfMonth, yearsAhead, type AssetKind } from "@/lib/erp/assets"
import type { AssetChoice, AssetOffer } from "@/lib/erp/assets-store"
import { takeFromLayers } from "@/lib/erp/cost-layers"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

type Answer = AssetChoice & { mayWrite: boolean }
const FIELD = "h-12 w-full rounded-xl text-base"
/** A lorry is not a laptop: the first guess of what the thing is, by its name in the three languages. */
const WORDS: readonly [AssetKind, RegExp][] = [
  ["computer", /noutbuk|kompüter|printer|telefon|monitor|server|ноутбук|компьютер|принтер|монитор|сервер|laptop|computer/i], ["vehicle", /maşın(?!ı? *(dəzgah|aparat))|avtomobil|yük avto|furqon|автомоб|машина для достав|грузов|фургон|\bcar\b|truck|van\b/i],
  ["building", /bina|anbar binası|здани|помещен|building/i], ["machine", /dəzgah|soba|aparat|станок|печь|аппарат|мельниц|machine|oven|press/i],
]
const kindOf = (name: string): AssetKind | null => WORDS.find(([, words]) => words.test(name))?.[0] ?? null
/** What so many of the thing cost on the warehouse: from the earliest batches, as the books will take them (rule B-641). */
const costOf = (offer: AssetOffer, count: number) => fromUnits(takeFromLayers(offer.batches.map((one, index) => ({ layerId: String(index), quantity: toUnits(one.quantity, SCALE.quantity), amount: toUnits(one.amount, SCALE.money) })), toUnits(String(count), SCALE.quantity)).reduce((sum, one) => sum + one.amount, 0n), SCALE.money)

export function AssetNewPage({ filter }: { filter?: ReactNode }) {
  const t = useTranslations("erpWork.assets")
  const s = useTranslations("erpWork.steps")
  const router = useRouter()
  const problemText = useErpProblem()
  const monthWords = useMonthWords()
  const [organization] = useLegalEntityFilter()
  const [data, setData] = useState<Answer | null>(null)
  const { day } = useDays(data?.today, true)
  const [search, setSearch] = useState("")
  const [source, setSource] = useState<"warehouse" | "owned" | null>(null)
  const [offer, setOffer] = useState<AssetOffer | null>(null)
  const [count, setCount] = useState(1)
  const [apart, setApart] = useState(false)
  const [name, setName] = useState("")
  const [kind, setKind] = useState<AssetKind | null>(null)
  const [responsible, setResponsible] = useState("")
  const [date, setDate] = useState("")
  const [cost, setCost] = useState("")
  const [worn, setWorn] = useState("")
  const [terms, setTerms] = useState<Terms>(NEW_TERMS)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [key] = useState(() => crypto.randomUUID())
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      erpRequest<Answer>(`/assets/choice?${new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(search.trim() ? { search: search.trim() } : {}), ...(date ? { date } : {}) })}`)
        .then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [organization, search, date, problemText])
  // Nothing came to the warehouse: the way is the other one, and the person need not find that out.
  const way = source ?? (data && !data.offers.length && !search ? "owned" : "warehouse")
  const pick = (one: AssetOffer) => { setOffer(one); setCount(1); setName(one.name); const guess = kindOf(one.name); setKind(guess ?? "machine"); setTerms((now) => ({ ...now, place: guess === "vehicle" ? "sales" : guess === "computer" ? "office" : now.place })) }
  const own = kind ?? "machine"
  const on = way === "owned" ? data?.openingOn ?? (date || data?.today || "") : date || data?.today || ""
  const [said, wear] = way === "owned" ? [sumOf(cost), sumOf(worn)] : [offer ? costOf(offer, count) : null, "0.00"]
  const each = way === "warehouse" && apart && count > 1 && said ? fromUnits(toUnits(said, SCALE.money) / BigInt(count), SCALE.money) : said
  const percent = percentOf(terms.percent)
  const sums = way === "owned" ? sumsProblem(said, wear) : null
  const ready = Boolean(data && on && percent && name.trim() && (way === "owned" ? !sums : offer && said && Number(said) > 0))
  const plan = useMemo(() => (each && wear && percent && on && Number(each) > 0 && Number(wear) <= Number(each) ? { cost: each, opened: wear, starts: firstWear(on, way), terms: [{ from: firstWear(on, way), method: terms.method, percent }] } : null), [each, wear, percent, on, way, terms.method])
  const wrong = (field: "name" | "cost" | "worn") => tried && (field === "name" ? !name.trim() : sums?.field === field)
  const save = async () => {
    setTried(true)
    if (!ready || !data) return
    setBusy(true)
    try {
      const about = { key, legalEntityId: data.legalEntityId, name: name.trim(), kind: own, responsible, quantity: count, ...termsBody(terms) }
      const { ids } = await erpRequest<{ ids: string[] }>("/assets", { method: "POST", body: way === "owned" ? { source: "owned", ...about, cost: said, worn: wear, ...(data.openingOn ? {} : { date: on }) } : { source: "warehouse", ...about, date: on, itemId: offer!.itemId, warehouseId: offer!.warehouseId, apart } })
      toast.success(t("taken", { name: name.trim() }))
      router.push(ids.length > 1 ? homeAddress(organization) : assetAddress(ids[0]))
    } catch (error) {
      setFailed(error instanceof ErpError && error.code === "ASSET_COST_NOT_KEPT" ? t(typeof error.more.from === "string" ? "costFrom" : "costNever", { day: typeof error.more.from === "string" ? day(error.more.from) : "" }) : problemText(error))
      setBusy(false)
    }
  }
  if (!data) return <div className="p-6">{failed ? <p className="text-destructive" role="alert">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const most = offer ? Math.floor(Number(offer.quantity)) : 500
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="asset-new-page">
      <div className="flex flex-wrap items-center justify-between gap-3"><BackTo href={homeAddress(organization)}>{t("name")}</BackTo>{filter}</div>
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className={cn(BLOCK, "@container")}>
          <h1 className="mb-4 text-2xl font-extrabold leading-tight sm:text-3xl">{t("newTitle")}</h1>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label={t("newTitle")}>
            {(["warehouse", "owned"] as const).map((one) => (
              <button key={one} type="button" aria-pressed={way === one} onClick={() => { setSource(one); setTried(false); setFailed("") }} className={cn(CHOICE, chosen(way === one), "flex-col items-start gap-0.5 px-3.5 py-3")} data-testid={`asset-source-${one}`}>
                <b className="block font-bold leading-snug">{t(`sources.${one}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`sources.${one}.text`)}</span>
              </button>
            ))}
          </div>
          {way === "warehouse" ? (
            <div className="mt-5" data-testid="asset-offers">
              {offer ? (
                <div className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-primary bg-primary/8 p-3" data-testid="asset-offer-chosen">
                  <Badge name={offer.name} /><span className="min-w-0 flex-1 basis-40"><b className="block break-words font-bold leading-snug">{offer.name}</b><span className="text-sm text-muted-foreground">{offer.warehouseName} · {t("inStock", { count: Math.floor(Number(offer.quantity)) })}</span></span>
                  <button type="button" className={cn("min-h-10 text-sm font-semibold hover:underline", GO)} onClick={() => setOffer(null)} data-testid="asset-offer-other">{t("other")}</button>
                </div>
              ) : (
                <>
                  <span className="relative block"><Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("search")} aria-label={t("search")} className={cn(FIELD, "pl-12")} data-testid="asset-search" /></span>
                  <ul className="mt-2 divide-y">
                    {data.offers.map((one) => (
                      <li key={`${one.itemId}|${one.warehouseId}`}><button type="button" onClick={() => pick(one)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`asset-offer-${one.itemId}`}>
                        <Badge name={one.name} /><span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{one.name}</b><span className="text-sm text-muted-foreground">{one.warehouseName} · {t("inStock", { count: Math.floor(Number(one.quantity)) })}</span></span>
                        <b className="whitespace-nowrap tabular-nums">{manat(costOf(one, 1))}</b>
                      </button></li>
                    ))}
                  </ul>
                  {!data.offers.length && <p className="py-4 text-muted-foreground" data-testid="asset-offers-none">{t(search ? "notFound" : "nothingCame")}</p>}
                </>
              )}
              {offer && most > 1 && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <b>{t("howMany")}</b>
                  <span className="flex items-center overflow-hidden rounded-xl border bg-card">
                    <button type="button" className="grid size-11 place-items-center hover:bg-muted" aria-label={s("less")} onClick={() => setCount(Math.max(1, count - 1))} data-testid="asset-count-less"><Minus className="size-5" aria-hidden /></button>
                    <b className="min-w-12 text-center text-lg tabular-nums" data-testid="asset-count">{count}</b>
                    <button type="button" className="grid size-11 place-items-center hover:bg-muted" aria-label={s("more")} onClick={() => setCount(Math.min(most, count + 1))} data-testid="asset-count-more"><Plus className="size-5" aria-hidden /></button>
                  </span>
                  {count > 1 && <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-[#ea580c]" checked={apart} onChange={(event) => setApart(event.target.checked)} data-testid="asset-apart" /> {t("apart")}</label>}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-5 grid gap-3 @[34rem]:grid-cols-2" data-testid="asset-owned">
              <Field label={t("costAsk")} error={wrong("cost") ? t(`problems.cost.${sums?.problem}`) : ""}><Input inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value)} className={FIELD} aria-invalid={wrong("cost")} data-testid="asset-cost" /></Field>
              <Field label={t("wornAsk")} hint={t("wornHint")} error={wrong("worn") ? t(`problems.worn.${sums?.problem}`) : ""}><Input inputMode="decimal" value={worn} onChange={(event) => setWorn(event.target.value)} className={FIELD} aria-invalid={wrong("worn")} data-testid="asset-worn" /></Field>
              {data.openingOn && <p className="text-sm text-muted-foreground @[34rem]:col-span-2" data-testid="asset-opening-day">{t("openingDay", { day: day(data.openingOn) })}</p>}
            </div>
          )}
          {(way === "owned" || offer) && (
            <>
              <div className="mt-5 grid gap-3 @[34rem]:grid-cols-2">
                <Field label={t("nameAsk")} error={wrong("name") ? t("problems.name") : ""}><Input value={name} maxLength={200} onChange={(event) => { setName(event.target.value); if (way === "owned" && !kind) { const guess = kindOf(event.target.value); if (guess) setKind(guess) } }} className={FIELD} aria-invalid={wrong("name")} data-testid="asset-name" /></Field>
                <Field label={t("responsibleAsk")}><Input value={responsible} maxLength={120} onChange={(event) => setResponsible(event.target.value)} className={FIELD} data-testid="asset-responsible" /></Field>
              </div>
              <Question second>{t("kinds.ask")}</Question><KindChoice value={own} onChange={setKind} />
              <Question second>{t("places.ask")}</Question><PlaceChoice value={terms.place} onChange={(place) => setTerms({ ...terms, place, costAccount: "" })} />
              <Question second>{t("percentAsk")}</Question><WearQuestions terms={terms} onChange={setTerms} accounts={data.accounts} groups={data.groups} />
              {!(way === "owned" && data.openingOn) && (
                <label className="mt-5 flex flex-wrap items-center gap-3"><b>{t("since")}</b><input type="date" max={data.today} value={on} onChange={(event) => setDate(event.target.value)} className="h-11 rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="asset-date" /></label>
              )}
            </>
          )}
        </section>
        <section className={cn(BLOCK, "@container space-y-4 @[62rem]:sticky @[62rem]:top-4")} data-testid="asset-plan">
          <div><h2 className="text-xl font-extrabold leading-tight">{t("planTitle")}</h2>
            <p className="text-muted-foreground" data-testid="asset-plan-month">{plan ? t("planMonth", { sum: manat(wearOfMonth(plan, plan.starts)), ...monthWords(plan.starts) }) : t(way === "owned" ? "planOwned" : "planPick")}</p></div>
          {plan && <YearsChart years={yearsAhead(plan, plan.starts.slice(0, 4))} most={plan.cost} />}
          {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="asset-failed">{failed}</p>}
          {data.mayWrite && (way === "owned" || offer) && <Button className="min-h-13 w-full text-lg font-bold" disabled={busy} onClick={() => void save()} data-testid="asset-save">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />}{said && Number(said) > 0 ? t("takeFor", { sum: roundManat(said) }) : t("take")}</Button>}
          {!data.mayWrite && <p className="text-muted-foreground">{t("readOnly")}</p>}
        </section>
      </div>
    </div>
  )
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return <label className="block space-y-1.5"><span className="block font-semibold">{label}</span>{children}{error ? <span className="block text-sm font-medium text-destructive" role="alert">{error}</span> : hint && <span className="block text-sm text-muted-foreground">{hint}</span>}</label>
}

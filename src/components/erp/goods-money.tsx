"use client"

/**
 * Two reports of the warehouse in the simple look (ERP card 028; the owner's pictures docs/mockups/erp-reports): «Движение товаров
 * в деньгах» — «Движение товаров» (rule B-804), and «Сходятся ли склад и учёт» — «Сверка остатков оперативного учета и
 * себестоимости» (rule B-807). «Таблица» is the program's own form of the same report.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GOOD, LedgerPage, largest, monthText, none, PeriodPills, Refused, Sum, useSome, Waiting } from "@/components/erp/ledger-parts"
import { Nothing } from "@/components/erp/ledger-simple"
import { MINUS, signed } from "@/components/erp/operation-parts"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { StockReportPage } from "@/components/erp/stock-reports"
import { Badge, BLOCK, LookSwitch, Pill, Tag, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { StockReportData } from "@/lib/erp/report-sheet"
import type { CheckRow, ReportPeriod, Turnover } from "@/lib/erp/stock-reports"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

/** The report for what is chosen, formed at once; null — before the first answer. `today` — the day it opened with. */
function useGoodsReport(report: "movement" | "check") {
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const [usual, setUsual] = useState<ReportPeriod | null>(null)
  const [chosen, setChosen] = useState<ReportPeriod | null>(null)
  const [data, setData] = useState<StockReportData | null>(null)
  /** What was answered last, and whether it was a refusal: until the question is answered the figures on the screen are of another one. */
  const [answered, setAnswered] = useState("")
  const [failed, setFailed] = useState<{ text: string; code: string } | null>(null)
  const period = chosen ?? usual
  const query = period ? new URLSearchParams({ ...(report === "check" ? { date: period.to } : { from: period.from ?? "", to: period.to }), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString() : ""
  useEffect(() => {
    let live = true
    const refused = (error: unknown) => { if (live) { setFailed({ text: problemText(error), code: error instanceof ErpError ? error.code : "" }); setAnswered(query) } }
    if (!query) warehouseRequest<{ period: ReportPeriod }>(`/reports/${report}`).then((answer) => { if (live) setUsual(answer.period) }).catch(refused)
    else warehouseRequest<{ report: StockReportData }>(`/reports/${report}?${query}`).then((answer) => { if (live) { setData(answer.report); setFailed(null); setAnswered(query) } }).catch(refused)
    return () => { live = false }
  }, [problemText, query, report])
  const busy = answered !== query
  return { usual, period, choose: setChosen, data, busy, failed }
}
type GoodsWork = ReturnType<typeof useGoodsReport>
/** A refusal, and the way out where there is one: the cost is not kept until its month is chosen. */
function GoodsRefused({ work }: { work: GoodsWork }) {
  const t = useTranslations("erpWork.ledger")
  if (!work.failed) return null
  return <Refused text={work.failed.text}>{work.failed.code === "COST_NOT_KEPT" && <Button asChild className="min-h-11"><Link href="/accounting/cost" data-testid="goods-cost">{t("chooseMonth")}</Link></Button>}</Refused>
}
const share = (part: bigint, most: bigint) => (most <= 0n || part <= 0n ? 0 : Number((part * 10_000n) / most) / 100)
const units = (text: string) => toUnits(text, SCALE.money)

// «Движение товаров в деньгах»

const ALL = ""
export function GoodsMovementPage({ filter }: { /** «Организация:» (rule A-04), in both looks. */ filter?: ReactNode }) {
  const [look, setLook] = useLook()
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  if (look === "sheet") return <StockReportPage report="movement" filter={filter} looks={looks} />
  return <MovementSimple filter={filter} looks={looks} />
}

function MovementSimple({ filter, looks }: { filter?: ReactNode; looks: ReactNode }) {
  const t = useTranslations("erpWork.ledger")
  const locale = useLocale()
  const work = useGoodsReport("movement")
  const { usual, period, data } = work
  const [place, setPlace] = useState(ALL)
  const movement = data?.movement ?? null
  /** "" is «all» here, though what was written by hand stands under the same key: it has no card of its own. */
  const at = movement?.warehouses.some((one) => one.id === place) ? place : ALL
  const rows = useMemo(() => (movement?.items ?? []).flatMap((item) => { const four = at === ALL ? item.all : item.places[at]; return four ? [{ item, four }] : [] }).sort((a, b) => (units(b.four.closing) > units(a.four.closing) ? 1 : units(b.four.closing) < units(a.four.closing) ? -1 : 0)), [at, movement])
  const most = largest(rows.map(({ four }) => fromUnits(units(four.closing) + units(four.expense), SCALE.money)))
  const list = useSome(rows, 30)
  const cards = movement ? [{ id: ALL, name: t("allWarehouses"), four: movement.total.all }, ...movement.warehouses.filter((one) => one.id).map((one) => ({ id: one.id, name: one.name, four: movement.total.places[one.id] }))] : []
  const name = cards.find((one) => one.id === at)?.name ?? ""
  return (
    <LedgerPage picture="turnover" title={t("titles.movement")} text={[data?.chosen.organization, period && monthText(period, locale)].filter(Boolean).join(" · ")} guide="goodsMovement" looks={looks} back={{ href: "/warehouse", label: t("warehouse") }} busy={work.busy && data !== null} testId="goods-movement"
      controls={<div className="flex flex-wrap items-start gap-3">{usual?.from && period?.from && <PeriodPills today={usual.from} value={{ from: period.from, to: period.to }} onPick={work.choose} />}{filter}</div>}>
      <GoodsRefused work={work} />
      {!movement ? !work.failed && <Waiting /> : movement.items.length === 0 ? <Nothing /> : (
        <>
          <div className="grid gap-4 @[52rem]:grid-cols-3" data-testid="movement-places">
            {cards.map((one) => (
              <button key={one.id} type="button" aria-pressed={one.id === at} onClick={() => setPlace(one.id)} data-testid={`movement-${one.id || "all"}`}
                className={cn(BLOCK, "border-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one.id === at ? "border-primary" : "border-transparent hover:border-primary/40")}>
                <span className="block text-lg font-bold">{one.name}</span><b className="mb-3 block text-[1.7rem] font-extrabold leading-tight"><Sum amount={one.four.closing} className="font-extrabold" /> ₼</b>
                {(["open", "up", "down"] as const).map((key) => { const amount = one.four[FOUR[key]]; return <span key={key} className="mt-1.5 flex justify-between gap-3 text-[0.95rem]"><span className="text-muted-foreground">{t(`goods.${key}`)}</span><span className="font-semibold tabular-nums">{none(amount) || key === "open" ? "" : key === "up" ? "+" : "−"}{signed(amount)}</span></span> })}
              </button>
            ))}
          </div>
          <section className={cn(BLOCK, "@container")} data-testid="movement-items">
            <h2 className="mb-3 text-xl font-extrabold">{at === ALL ? t("goodsAll") : t("goodsAt", { name })}</h2>
            <ul className="grid gap-2.5">
              {list.some.map(({ item, four }) => (
                <li key={item.itemId || "none"} className="grid items-center gap-x-4 gap-y-2 rounded-2xl bg-muted/60 p-3 @[50rem]:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_8rem]" data-testid={`movement-item-${item.itemId || "none"}`}>
                  <span className="flex items-center gap-3"><Badge name={item.itemName || "?"} /><b className="min-w-0 break-words leading-snug">{item.itemName || t("noItem")}</b></span>
                  <span className="grid gap-1">
                    <span className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-card" aria-hidden><span className="bg-[#3f9fe0]" style={{ width: `${share(units(four.closing), most)}%` }} /><span className="bg-[repeating-linear-gradient(135deg,#ea580c_0_4px,transparent_4px_8px)]" style={{ width: `${share(units(four.expense), most)}%` }} /></span>
                    <span className="flex flex-wrap gap-x-4 text-sm text-muted-foreground"><span>{t("moved.open")} <b className="tabular-nums text-foreground">{signed(four.opening)}</b></span>{!none(four.income) && <span>{t("moved.up")} <b className={cn("tabular-nums", GOOD)}>+{signed(four.income)}</b></span>}{!none(four.expense) && <span>{t("moved.down")} <b className={cn("tabular-nums", MINUS)}>−{signed(four.expense)}</b></span>}</span>
                  </span>
                  <b className="text-lg font-extrabold @[50rem]:text-right"><Sum amount={four.closing} className="font-extrabold" /> ₼</b>
                </li>
              ))}
            </ul>
            {list.more}
            <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground"><span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-[#3f9fe0]" aria-hidden />{t("barLeft")}</span><span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-[repeating-linear-gradient(135deg,#ea580c_0_2px,transparent_2px_4px)]" aria-hidden />{t("barGone")}</span></p>
          </section>
        </>
      )}
    </LedgerPage>
  )
}
const FOUR: Record<"open" | "up" | "down", keyof Turnover> = { open: "opening", up: "income", down: "expense" }

// «Сходятся ли склад и учёт»

export function StockCheckPage({ filter }: { filter?: ReactNode }) {
  const [look, setLook] = useLook()
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  if (look === "sheet") return <StockReportPage report="check" filter={filter} looks={looks} />
  return <CheckSimple filter={filter} looks={looks} />
}

/** ✓ or «!», what is so and a line under it. */
export function Verdict({ good, name, text }: { good: boolean; name: ReactNode; text: ReactNode }) {
  return (
    <section className={cn(BLOCK, "flex items-center gap-3.5", !good && "border-2 border-primary")}>
      <span className={cn("grid size-12 shrink-0 place-items-center rounded-full text-white", good ? "bg-emerald-600" : "bg-orange-600")} aria-hidden>{good ? <Check className="size-6" /> : <b className="text-xl">!</b>}</span>
      <span className="min-w-0"><b className="block text-lg leading-tight">{name}</b><span className="text-muted-foreground">{text}</span></span>
    </section>
  )
}
const differenceOf = (one: CheckRow) => { const gap = toUnits(one.stock, SCALE.quantity) - toUnits(one.cost, SCALE.quantity); return fromUnits(gap < 0n ? -gap : gap, SCALE.quantity) }

function CheckSimple({ filter, looks }: { filter?: ReactNode; looks: ReactNode }) {
  const t = useTranslations("erpWork.ledger")
  const work = useGoodsReport("check")
  const { usual, period, data } = work
  const [differing, setDiffering] = useState(false)
  const [other, setOther] = useState(false)
  const check = data?.check ?? null
  const rows = useMemo(() => (check?.organizations ?? []).flatMap((one) => one.items.map((item) => ({ item, organization: one }))).sort((a, b) => Number(b.item.differs) - Number(a.item.differs)), [check])
  const wrong = rows.filter(({ item }) => item.differs)
  const list = useSome(differing ? wrong : rows, 30)
  const several = (check?.organizations.length ?? 0) > 1
  const broken = check ? check.totals.quantity + check.totals.value : 0
  const alike = !check || units(check.book) === units(check.accounts)
  const amount = (quantity: string, unit: string) => `${plainQuantity(quantity).replace("-", "−")}${unit ? ` ${unit}` : ""}`
  return (
    <LedgerPage picture="count" title={t("titles.check")} text={t("checkText")} guide="stockCheck" looks={looks} back={{ href: "/warehouse", label: t("warehouse") }} busy={work.busy && data !== null} testId="stock-check"
      controls={usual && period && (
        <div className="flex flex-wrap items-center gap-2">
          <Pill on={!other && period.to === usual.to} onPress={() => { setOther(false); work.choose(null) }} testId="check-today">{t("forToday")}</Pill>
          <Pill on={other || period.to !== usual.to} onPress={() => setOther(!other)} testId="check-other">{t("forDay")}</Pill>
          {(other || period.to !== usual.to) && <input type="date" value={period.to} max={usual.to} aria-label={t("forDay")} onChange={(event) => { if (event.target.value) work.choose({ from: null, to: event.target.value }) }} data-testid="check-day" className="h-10 rounded-full border border-input bg-card px-4 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />}
          <span className="mx-1 h-6 w-px bg-border max-sm:hidden" aria-hidden />
          <Pill on={differing} onPress={() => setDiffering(!differing)} testId="check-differing">{t("onlyDiffering")}</Pill>
          {filter}
        </div>
      )}>
      <GoodsRefused work={work} />
      {!check ? !work.failed && <Waiting /> : (
        <>
          <div className="grid items-stretch gap-4 @[52rem]:grid-cols-3" data-testid="check-verdicts">
            <Verdict good name={t("agree", { count: check.compared - check.differ })} text={t("agreeText")} />
            {check.differ > 0 ? <Verdict good={false} name={t("differ", { count: check.differ })} text={wrong.length === 1 ? t("gap", { amount: amount(differenceOf(wrong[0].item), wrong[0].item.unit) }) : t("seeBelow")} /> : <Verdict good name={t("noDiffer")} text={t("noDifferText")} />}
            <Verdict good={broken === 0} name={t(broken ? "totalsBroken" : "totalsHold")} text={broken ? t("totalsBrokenText", { count: broken }) : t("totalsHoldText")} />
          </div>
          {!alike && (
            <section className={cn(BLOCK, "flex flex-wrap items-center gap-x-4 gap-y-3 border-2 border-primary/40")} data-testid="check-accounts">
              <span className="min-w-0 flex-1 basis-72"><b className="block leading-snug">{t("accountsDiffer", { book: signed(check.book), accounts: signed(check.accounts) })}</b><span className="text-muted-foreground">{t("accountsDifferText")}</span></span>
              <Button asChild variant="outline" className="min-h-11"><Link href="/accounting/contracts" data-testid="check-recount">{t("recount")}</Link></Button>
            </section>
          )}
          <section className={cn(BLOCK, "@container")} data-testid="check-items">
            {list.some.length === 0 ? <p className="py-4 text-center text-muted-foreground">{t(differing && rows.length ? "noDifferText" : "nothing")}</p> : (
              <ul className="grid gap-2.5">
                {list.some.map(({ item, organization }) => (
                  <li key={`${organization.id}|${item.itemId}`} data-testid={`check-${item.itemId}`} className={cn("grid items-center gap-x-4 gap-y-2.5 rounded-2xl border-2 p-3 @[44rem]:grid-cols-[minmax(0,1fr)_9rem_9rem_12rem]", item.differs ? "border-primary bg-primary/8" : "border-transparent bg-muted/60")}>
                    <span className="flex items-center gap-3"><Badge name={item.itemName} /><span className="min-w-0"><b className="block break-words leading-snug">{item.itemName}</b>{several && <span className="block text-sm text-muted-foreground">{organization.name}</span>}</span></span>
                    <span className="grid grid-cols-2 gap-x-4 @[44rem]:contents">
                      {([["onStock", item.stock], ["inBooks", item.cost]] as const).map(([key, quantity]) => <span key={key}><span className="block text-sm text-muted-foreground">{t(key)}</span><b className="text-lg tabular-nums">{amount(quantity, item.unit)}</b></span>)}
                    </span>
                    {item.differs ? <Button asChild className="min-h-11"><Link href={`/warehouse/reports/stock?item=${encodeURIComponent(item.itemId)}`} data-testid={`check-${item.itemId}-moves`}>{t("itemMoves")}</Link></Button> : <span className="@[44rem]:text-right"><Tag tone="good"><Check className="size-4" aria-hidden /> {t("agrees")}</Tag></span>}
                  </li>
                ))}
              </ul>
            )}
            {list.more}
          </section>
        </>
      )}
    </LedgerPage>
  )
}

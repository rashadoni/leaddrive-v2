"use client"

/**
 * Services in one document with the goods (ERP card 047p, rules B-905–B-908; the owner's pictures docs/mockups/erp-services — «Давай, строй»): a delivery,
 * an installation, a training stand beside the goods, move nothing on the warehouse, and in a receipt each says where its cost goes. What a line may be and
 * what keeps it from being posted is of `document-state.tsx`; here is how it is asked — on the steps and in the table.
 */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, Plus, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { sumIn } from "@/components/erp/currency-parts"
import { CostFields } from "@/components/erp/document-accounts"
import { linePrice, shown, type DocumentWork, type FormLine } from "@/components/erp/document-state"
import { chosen, Quantity } from "@/components/erp/document-steps"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Block, Picture, Pill } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { added, signOf } from "@/lib/erp/currency"
import { readNumber, SCALE, type LineFigures, type VatRate } from "@/lib/erp/document-math"
import { MIXED_KINDS } from "@/lib/erp/documents"
import { divided } from "@/lib/erp/landed"
import { fold } from "@/lib/erp/nomenclature"
import { cn } from "@/lib/utils"

/** The accounts a service beside the goods goes to most: sales, the office, the workshop. Any other is chosen from the chart. */
export const PLACES = [["sales", "711.05"], ["office", "721.05"], ["workshop", "202.03.1"]] as const
/** The receipt and the sale of goods: services may stand in them. An act of services has steps of its own. */
export const mixes = (work: Pick<DocumentWork, "kind" | "services">) => MIXED_KINDS.includes(work.kind) && !work.services

interface Service { id: string; name: string; unit: string; vatRate: VatRate | null; price?: string }
const SHOWN = 6
const okOf = (work: DocumentWork, line: FormLine): LineFigures | null => { const one = work.figures[work.form?.lines.indexOf(line) ?? -1]; return one && !("problem" in one) ? one : null }
/** A line without its VAT, to the kopeck — or with it, where it stays in the cost (rule A-13). */
const worthOf = (work: DocumentWork, line: FormLine): string => { const one = okOf(work, line); return !one ? "0" : work.form?.vatInCost ? one.total : added([one.total, `-${one.vatEntry}`]) }
const inMoney = (work: DocumentWork, sum: string) => (work.currency ? sumIn(sum, work.currency.code) : `${shown(sum, SCALE.money)} ₼`)

/** «Anbar lazım deyil»: a sale of services alone, chosen where the warehouse is. */
export function WithoutWarehouse({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.mixed")
  const { form, change } = work
  if (work.kind !== "sale" || !form) return null
  return (
    <div className="mt-2.5 grid gap-2.5 @[34rem]:grid-cols-2">
      <button type="button" className={chosen(form.withoutWarehouse)} aria-pressed={form.withoutWarehouse} onClick={() => change({ withoutWarehouse: true, warehouseId: "" })} data-testid="without-warehouse">
        <Picture name="fee" from="accounting" size="sm" />
        <span className="min-w-0"><span className="block break-words font-bold leading-snug">{t("noWarehouse")}</span><span className="block text-sm leading-snug text-muted-foreground">{t("noWarehouseText")}</span></span>
        {form.withoutWarehouse && <Check className="ml-auto size-5 shrink-0 text-primary" aria-hidden />}
      </button>
    </div>
  )
}

/** The services to press, and a new one written on the spot. */
export function ServiceCards({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.mixed")
  const problemText = useErpProblem()
  const { kind, form, addItem, sums } = work
  const [data, setData] = useState<{ items: Service[]; mayWrite: boolean } | null>(null)
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState(""), [price, setPrice] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const counterpartyId = kind === "sale" ? form?.counterpartyId ?? "" : ""
  useEffect(() => {
    let live = true
    warehouseRequest<{ items: Service[]; mayWrite: boolean }>(`/nomenclature?kind=services&document=${kind}${counterpartyId ? `&counterparty=${encodeURIComponent(counterpartyId)}` : ""}`)
      .then((answer) => { if (live) setData(answer) }).catch((error) => { if (live) { setData({ items: [], mayWrite: false }); setFailed(problemText(error)) } })
    return () => { live = false }
  }, [counterpartyId, kind, problemText])
  if (!form) return null
  const figure = readNumber(price)
  const make = async () => {
    if (busy || !name.trim()) return
    const own = data?.items.find((one) => fold(one.name) === fold(name))
    const take = (item: Service) => { if (!form.lines.some((line) => line.itemId === item.id)) addItem({ ...item, price: figure ?? item.price, service: true }); setName(""); setPrice(""); setAdding(false) }
    // A name that is there already is that service, not a second one.
    if (own) { take(own); return }
    setBusy(true)
    setFailed("")
    try {
      const made: Service = { id: "", name: name.trim(), unit: t("unit"), vatRate: "18" }
      const { id } = await warehouseRequest<{ id: string }>("/nomenclature", { method: "POST", body: { erpKind: "services", name: made.name, fullName: "", sku: "", folderId: "", unit: made.unit, vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", price: kind === "sale" ? Number(figure ?? 0) : 0, purchasePrice: null } })
      setData((before) => before && ({ ...before, items: [{ ...made, id }, ...before.items] }))
      take({ ...made, id })
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const chosenIds = new Set(form.lines.map((line) => line.itemId))
  const items = [...(data?.items ?? [])].sort((a, b) => Number(chosenIds.has(b.id)) - Number(chosenIds.has(a.id)))
  const drawn = all ? items : items.slice(0, SHOWN)
  return (
    <section className="mt-6" data-testid="service-cards">
      <h3 className="mb-2.5 text-lg font-bold">{t("services")}</h3>
      {!data ? <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("services")} /> : (
        <div className="grid grid-cols-2 gap-2 @[46rem]:grid-cols-3">
          {drawn.map((item) => {
            const on = chosenIds.has(item.id), costs = linePrice(item)
            return (
              <button key={item.id} type="button" className={cn(chosen(on), "min-h-16 p-2")} aria-pressed={on} onClick={() => { if (!on) addItem({ ...item, service: true }) }} data-testid={`service-${item.id}`}>
                <span className="@max-[30rem]:hidden"><Picture name="fee" from="accounting" size="sm" /></span>
                <span className="min-w-0 @max-[30rem]:px-1"><span className="block break-words text-[0.95rem] font-bold leading-snug">{item.name}</span><span className="block text-sm leading-snug text-muted-foreground">{costs && /[1-9]/.test(costs) && !work.currency ? `${costs} ₼` : t("noStock")}</span></span>
              </button>
            )
          })}
          {data.mayWrite && !adding && (
            <button type="button" className={cn(chosen(false), "min-h-16 border-dashed border-border bg-transparent p-2")} onClick={() => setAdding(true)} data-testid="service-new">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted text-orange-800 @max-[30rem]:hidden dark:text-orange-300"><Plus className="size-5" aria-hidden /></span><span className="min-w-0 font-bold leading-snug @max-[30rem]:px-1">{t("newService")}</span>
            </button>
          )}
        </div>
      )}
      {items.length > drawn.length && <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={() => setAll(true)} data-testid="services-all"><Plus className="size-4" aria-hidden /> {t("otherServices", { count: items.length - drawn.length })}</Button>}
      {adding && (
        <form className="mt-3 grid gap-2.5 rounded-2xl bg-muted/60 p-3.5 @[34rem]:grid-cols-[minmax(0,1fr)_9rem_auto]" onSubmit={(event) => { event.preventDefault(); void make() }} data-testid="service-form">
          <Input value={name} maxLength={150} autoFocus onChange={(event) => setName(event.target.value)} placeholder={t("nameHint")} aria-label={t("name")} className="h-11 bg-card text-base" autoComplete="off" data-testid="service-new-name" />
          {sums ? <Input value={price} maxLength={20} inputMode="decimal" onChange={(event) => setPrice(event.target.value)} placeholder={t("priceHint")} aria-label={t("price")} className="h-11 bg-card text-right text-base tabular-nums" autoComplete="off" data-testid="service-new-price" /> : <span />}
          <Button type="submit" className="min-h-11" disabled={busy || !name.trim() || (price.trim() !== "" && figure === null)} data-testid="service-new-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("add")}</Button>
        </form>
      )}
      {failed && <p className="mt-3 text-destructive" role="alert" data-testid="service-failed">{failed}</p>}
    </section>
  )
}

/** A service in the document: how many, for how much, and — bought with the goods — where its cost goes. */
export function ServiceRow({ work, line, no, asked }: { work: DocumentWork; line: FormLine; no: number; asked: boolean }) {
  const t = useTranslations("erpWork.mixed")
  const steps = useTranslations("erpWork.steps")
  const words = useTranslations("erpDocuments")
  const { figures, changeLine, removeLine, shownProblem, sums } = work
  const one = figures[no - 1]
  const ok = one && !("problem" in one) ? one : null, problem = one && "problem" in one ? one.problem : null
  const say = asked || shownProblem?.line === no
  return (
    <div className={cn("grid grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center gap-x-3 gap-y-2 border-t py-3 first-of-type:border-t-0", sums ? "@[40rem]:grid-cols-[2.5rem_minmax(0,1fr)_auto_auto_7rem_2.5rem]" : "@[40rem]:grid-cols-[2.5rem_minmax(0,1fr)_auto_2.5rem]")} data-item={line.itemId} data-line={no} data-testid={`service-row-${no}`}>
      <Picture name="fee" from="accounting" size="sm" />
      <div className="min-w-0"><p className="break-words font-bold leading-snug">{line.itemName}</p><p className="text-sm leading-snug text-muted-foreground">{[t("service"), work.currency || !sums ? "" : line.vatRate === "none" ? words("rates.none") : `${words("lines.vat")} ${words(`rates.${line.vatRate}`)}`].filter(Boolean).join(" · ")}</p></div>
      <div className="col-start-2 @[40rem]:col-start-3"><Quantity value={line.quantity} label={`${words("lines.quantity")}: ${line.itemName}`} invalid={say && problem === "quantity"} onChange={(quantity) => changeLine(line.key, { quantity })} testId={`line-quantity-${no}`} /></div>
      {sums && (
        <>
          <label className="col-start-2 flex items-center gap-2 text-sm text-muted-foreground @[40rem]:col-start-4">
            <span className="@[40rem]:sr-only">{steps("price")}</span><span className="text-foreground/60 @max-[40rem]:hidden" aria-hidden>×</span>
            <Input value={line.price} inputMode="decimal" onChange={(event) => changeLine(line.key, { price: event.target.value })} onBlur={() => ok && line.price.trim() && changeLine(line.key, { price: shown(ok.price, SCALE.price) })} aria-label={`${steps("price")}: ${line.itemName}`} placeholder={steps("price")}
              className={cn("h-11 w-24 rounded-xl text-right text-base tabular-nums text-foreground", say && problem === "price" && PROBLEM_FIELD)} data-testid={`line-price-${no}`} autoComplete="off" />
            <span>{work.currency ? signOf(work.currency.code) : "₼"}</span>
          </label>
          <p className="col-start-2 font-bold tabular-nums @[40rem]:col-start-5 @[40rem]:text-right" data-testid={`line-total-${no}`}>{ok ? inMoney(work, ok.amount) : "—"}</p>
        </>
      )}
      <Button size="icon" variant="ghost" className={cn("col-start-3 row-start-1 size-10 text-muted-foreground", sums ? "@[40rem]:col-start-6" : "@[40rem]:col-start-4")} onClick={() => removeLine(line.key)} title={words("lines.remove")} data-testid={`line-remove-${no}`}><X className="size-5" aria-hidden /><span className="sr-only">{words("lines.remove")}</span></Button>
      {say && problem && <div className="col-span-full"><FieldProblem text={words(`problems.${problem}`)} testId={`problem-${problem}-${no}`} /></div>}
      {work.kind === "receipt" && <Where work={work} line={line} no={no} asked={asked} />}
    </div>
  )
}

/** «Bu xidmət hara yazılsın?» (rules B-906, B-907): into the price of the goods it came with, or an expense of its own. */
function Where({ work, line, no, asked }: { work: DocumentWork; line: FormLine; no: number; asked: boolean }) {
  const t = useTranslations("erpWork.mixed")
  const { form, changeLine, accountsOpen, taken } = work
  const [other, setOther] = useState(false)
  const goods = (form?.lines ?? []).filter((one) => one.itemId && !one.service)
  const offered = PLACES.filter(([, account]) => taken.costs?.accounts.some((one) => one.code === account))
  const isUsual = offered.some(([, account]) => account === line.costAccount)
  const open = other || (line.costAccount !== "" && !isUsual)
  const wrong = (asked || work.shownProblem?.line === no) && !line.intoPrice && !line.costAccount
  const put = (patch: Partial<FormLine>) => { setOther(false); changeLine(line.key, { intoPrice: false, costAccount: "", costItemId: "", ...patch }) }
  // Whoever does not read the books is asked only what he knows: did it bring these goods (the account stays for the accountant).
  const kept = !accountsOpen && !line.intoPrice && work.card !== null
  return (
    <div className="col-span-full rounded-2xl bg-muted/60 p-3.5" data-testid={`service-where-${no}`}>
      <p className="mb-2 font-bold leading-snug">{t("where")}</p>
      <div className="flex flex-wrap gap-2">
        {goods.length > 0 && <Pill on={line.intoPrice} onPress={() => put({ intoPrice: true })} testId={`where-${no}-goods`}>{t("places.goods")}</Pill>}
        {accountsOpen && offered.map(([key, account]) => <Pill key={key} on={!line.intoPrice && line.costAccount === account} onPress={() => put({ costAccount: account })} testId={`where-${no}-${key}`}>{t(`places.${key}`)}</Pill>)}
        {accountsOpen && taken.costs && <Pill on={!line.intoPrice && open} onPress={() => { put({ costAccount: taken.costs?.usual.account ?? "" }); setOther(true) }} testId={`where-${no}-other`}>{t("places.other")}</Pill>}
      </div>
      {!line.intoPrice && open && taken.costs && <div className="mt-3"><CostFields work={work} value={line} idPrefix={`where-${no}`} onChange={(next) => changeLine(line.key, { ...next, intoPrice: false })} /></div>}
      <p className="mt-2 text-sm leading-snug text-muted-foreground" data-testid={`where-says-${no}`}>
        {line.intoPrice ? <Shares work={work} line={line} goods={goods} /> : line.costAccount ? t("becomesCost", { account: line.costAccount, name: taken.costs?.accounts.find((one) => one.code === line.costAccount)?.name ?? "" }) : kept ? t("accountantSaid") : t(accountsOpen ? "advice" : "adviceKeeper")}
      </p>
      {wrong && !kept && <FieldProblem text={t("sayWhere")} testId={`problem-costAccount-${no}`} />}
    </div>
  )
}
/** Who gets how much of it. */
function Shares({ work, line, goods }: { work: DocumentWork; line: FormLine; goods: readonly FormLine[] }) {
  const t = useTranslations("erpWork.mixed")
  const worth = worthOf(work, line), parts = work.sums ? divided(worth, goods.map((one) => ({ quantity: "0", amount: worthOf(work, one) })), "sum") : null
  if (!parts) return <>{t(work.sums ? "needsPrices" : "byPrice")}</>
  return <>{t("divided", { sum: inMoney(work, worth) })} {goods.slice(0, 4).map((one, index) => <span key={one.key} className="whitespace-nowrap">{index > 0 && ", "}<span className="whitespace-normal">{one.itemName}</span> <b className="tabular-nums text-foreground">{inMoney(work, parts[index])}</b></span>)}{goods.length > 4 && ` ${t("andMore", { count: goods.length - 4 })}`}</>
}

/** «Mallar», «Xidmətlər», «ƏDV», «Cəmi» under the lines of both. */
export function MixedTotals({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.mixed")
  const words = useTranslations("erpDocuments")
  const { form, sums, totals, vatFree, currency } = work
  if (!form || !sums || !form.lines.some((line) => line.service)) return null
  const sumOf = (service: boolean) => added(form.lines.filter((line) => line.itemId && line.service === service).map((line) => okOf(work, line)?.amount ?? "0"))
  const row = (key: string, name: string, sum: string, strong = false) => <div key={key} className={cn("flex justify-between gap-4", strong ? "pt-1 text-lg font-extrabold" : "text-muted-foreground")} data-testid={`mixed-${key}`}><span>{name}</span><span className="whitespace-nowrap tabular-nums">{inMoney(work, sum)}</span></div>
  return (
    <div className="mt-3 grid gap-1 rounded-2xl bg-muted/60 p-3.5" data-testid="mixed-totals">
      {form.lines.some((line) => !line.service) && <>{row("goods", t("goods"), sumOf(false))}{row("services", t("services"), sumOf(true))}</>}
      {!currency && !vatFree && row("vat", form.priceMode === "in_sum" ? t("vatInside") : words("lines.vat"), totals.vat)}
      {row("total", t("total"), totals.total, true)}
    </div>
  )
}

/** What the services change: no shelf of the warehouse, but the income, an expense, or the cost of the goods. */
export function ServiceChange({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.mixed")
  const lines = (work.form?.lines ?? []).filter((line) => line.itemId && line.service)
  if (!mixes(work) || !lines.length) return null
  const says = (line: FormLine) => (work.kind === "sale" ? t("incomeGrows") : line.intoPrice ? t("costGrows") : line.costAccount || (!work.accountsOpen && work.card) ? t("expenseGrows") : t("chooseWhere"))
  return (
    <Block title={t("change")} className="mt-4" testId="service-change">
      <ul className="divide-y">{lines.slice(0, 8).map((line) => (
        <li key={line.key} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"><Picture name="fee" from="accounting" size="sm" /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{line.itemName}</b><span className="block text-sm leading-snug text-muted-foreground">{says(line)}</span></span>
          {work.sums && okOf(work, line) && <b className="whitespace-nowrap tabular-nums">{inMoney(work, worthOf(work, line))}</b>}</li>
      ))}</ul>
    </Block>
  )
}

/** «Xərclər hesabı» of a service in the table of a receipt: the price of the goods, or an account of the chart. */
export function PlaceCell({ work, line, no }: { work: DocumentWork; line: FormLine; no: number }) {
  const t = useTranslations("erpWork.mixed")
  const { changeLine, editable, isProblem } = work
  const goods = (work.form?.lines ?? []).some((one) => one.itemId && !one.service)
  const [own, setOwn] = useState(false)
  const at = line.intoPrice ? "goods" : line.costAccount || own ? "account" : ""
  return (
    <div className="grid min-w-[14rem] gap-1.5">
      <select value={at} disabled={!editable} aria-label={t("where")} onChange={(event) => { setOwn(event.target.value === "account"); changeLine(line.key, { intoPrice: event.target.value === "goods", costAccount: event.target.value === "account" ? work.taken.costs?.usual.account ?? "" : "", costItemId: "" }) }} className={cn("h-8 rounded-lg border border-input bg-background px-2 text-sm", isProblem("costAccount", no) && PROBLEM_FIELD)} data-testid={`line-place-${no}`}>
        <option value="">{t("notSaid")}</option>
        {(goods || line.intoPrice) && <option value="goods">{t("places.goods")}</option>}
        <option value="account">{t("toAccount")}</option>
      </select>
      {at === "account" && <CostFields narrow work={work} value={line} idPrefix={`line-cost-${no}`} onChange={(next) => changeLine(line.key, { ...next, intoPrice: false })} />}
      {isProblem("costAccount", no) && <FieldProblem text={t("sayWhere")} testId={`problem-costAccount-${no}`} />}
    </div>
  )
}

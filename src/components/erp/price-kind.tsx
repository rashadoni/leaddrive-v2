"use client"

/** One kind of price (ERP card 047g, rules B-631, B-634; the owner's drawing docs/mockups/erp-prices): how it is counted, on one of the company's own goods, and who buys at it. Of the retail price only the rounding is asked. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Loader2, Plus, Search, X } from "lucide-react"
import { chosen } from "@/components/erp/document-steps"
import { BackLink, kindAddress, Percent, PriceBar, PRICES_ADDRESS, StepChoice, useKindWords } from "@/components/erp/price-parts"
import type { PricesAnswer } from "@/components/erp/prices"
import { manat } from "@/components/erp/payment-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Badge, BLOCK, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { byRule, kindProblem, PRICE_BASES, PRICE_LIMITS, RETAIL, stays, type PriceRule } from "@/lib/erp/prices"
import type { KindCustomer } from "@/lib/erp/prices-store"
import { cn } from "@/lib/utils"

const NEW: PriceRule & { name: string } = { name: "", basis: "retail", percent: "10", step: "0.10" }

export function PriceKindPage({ id }: { id: string }) {
  const t = useTranslations("erpWork.prices")
  const problemText = useErpProblem()
  const words = useKindWords()
  const router = useRouter()
  const isNew = id === "new", isRetail = id === RETAIL
  const [base, setBase] = useState<PricesAnswer | null>(null)
  const [form, setForm] = useState(NEW)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    let live = true
    warehouseRequest<PricesAnswer>("/prices").then((next) => {
      if (!live) return
      setBase(next)
      const kind = next.kinds.find((one) => one.id === id)
      if (kind) setForm({ name: kind.name, basis: kind.basis, percent: kind.percent, step: kind.step })
    }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, problemText])
  const kind = base?.kinds.find((one) => one.id === id)
  const problem = isRetail ? null : kindProblem(form)
  const changed = !kind || (isRetail ? form.step !== kind.step : form.name.trim() !== kind.name || form.basis !== kind.basis || (form.basis !== "hand" && Number(form.percent) !== Number(kind.percent)) || form.step !== kind.step)
  // One of the company's own goods says more than a sum: the first that has both prices.
  const example = base?.rows.find((row) => row.price && row.purchase && !row.byOffer) ?? base?.rows.find((row) => row.price && !row.byOffer)
  // The name may still be missing: the figures are shown from the start.
  const result = example && problem !== "PERCENT_WRONG" && problem !== "PERCENT_FAR" ? byRule(form, { retail: example.price, purchase: example.purchase, rate: example.rate, mode: base!.mode }) : null
  const save = async () => {
    setAsked(true)
    if (problem) return
    setBusy(true)
    try {
      const body = { ...form, name: form.name.trim(), percent: form.basis === "hand" ? "0" : form.percent }
      if (isNew) {
        const made = await warehouseRequest<{ id: string }>("/prices/kinds", { method: "POST", body })
        toast.success(t("kind.made"))
        router.replace(kindAddress(made.id))
        return
      }
      await warehouseRequest(`/prices/kinds/${encodeURIComponent(id)}`, { method: "PUT", body })
      setBase({ ...base!, kinds: base!.kinds.map((one) => (one.id === id ? { ...one, ...body } : one)) })
      setFailed("")
      toast.success(t("kind.saved"))
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const close = async () => {
    setBusy(true)
    try { await warehouseRequest(`/prices/kinds/${encodeURIComponent(id)}`, { method: "DELETE" }); toast.success(t("kind.closed")); router.replace(PRICES_ADDRESS) } catch (error) { setFailed(problemText(error)); setBusy(false) }
  }
  const missing = base && !isNew && !kind
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="price-kind-page">
      <BackLink href={PRICES_ADDRESS}>{t("name")}</BackLink>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="kind-failed">{failed}</p>}
      {!base ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div> : missing ? <section className={BLOCK} data-testid="kind-missing">{t("kind.missing")}</section> : (
        <div className={cn("grid items-start gap-4", !isRetail && "@[60rem]:grid-cols-2")}>
          <section className={cn(BLOCK, "@container space-y-6", isRetail && "max-w-3xl")}>
            <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="kind-title">{isNew ? t("newKind") : words.name(kind!)}</h1>
            {isRetail && <p className="text-muted-foreground">{t("kind.retail")}</p>}
            {!isRetail && (
              <>
                <label className="block"><span className="mb-2 block font-bold">{t("kind.name")}</span><Input value={form.name} maxLength={PRICE_LIMITS.name + 10} placeholder={t("kind.nameFor")} onChange={(event) => setForm({ ...form, name: event.target.value })} aria-invalid={asked && (problem === "NAME_EMPTY" || problem === "NAME_LONG")} className="h-12 text-base" autoComplete="off" data-testid="kind-name" />
                  {asked && (problem === "NAME_EMPTY" || problem === "NAME_LONG") && <span className="mt-1.5 block text-sm font-semibold text-red-700 dark:text-red-300" role="alert" data-testid="kind-name-problem">{t(`kind.problems.${problem}`)}</span>}</label>
                <div><h2 className="mb-2 font-bold">{t("kind.how")}</h2>
                  <div className="grid gap-2 @[40rem]:grid-cols-3">{PRICE_BASES.map((one) => <button key={one} type="button" aria-pressed={form.basis === one} onClick={() => setForm({ ...form, basis: one })} className={cn(chosen(form.basis === one), "flex-col items-start gap-1 px-3.5 py-3 leading-snug")} data-testid={`basis-${one}`}><b className="text-base">{t(`kind.basis.${one}.name`)}</b><span className="text-sm text-muted-foreground">{t(`kind.basis.${one}.text`)}</span></button>)}</div></div>
                {form.basis !== "hand" && <div><h2 className="mb-2 font-bold">{t(`kind.much.${form.basis}`)}</h2><Percent value={form.percent} least={0} most={form.basis === "retail" ? PRICE_LIMITS.below : PRICE_LIMITS.above} label={t(`kind.much.${form.basis}`)} onChange={(percent) => setForm({ ...form, percent })} /></div>}
              </>
            )}
            {(isRetail || form.basis !== "hand") && <div><h2 className="mb-2 font-bold">{t("round")}</h2><StepChoice value={form.step} onChange={(step) => setForm({ ...form, step })} /></div>}
            {base.mayWrite && (
              <div className="flex flex-wrap items-center gap-2.5">
                <Button className="min-h-12 px-7 text-base font-semibold max-sm:w-full" disabled={busy || !changed} onClick={() => void save()} data-testid="kind-save">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {t(isNew ? "kind.make" : "kind.save")}</Button>
                {!isNew && !isRetail && (closing
                  ? <span className="flex flex-wrap items-center gap-2" role="alert"><span className="font-semibold">{t("kind.ask", { count: kind!.customers })}</span><Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void close()} data-testid="kind-close-yes">{t("kind.yes")}</Button><Button variant="ghost" className="min-h-11" onClick={() => setClosing(false)}>{t("ahead.no")}</Button></span>
                  : <Button variant="ghost" className="min-h-12 text-muted-foreground" onClick={() => setClosing(true)} data-testid="kind-close">{t("kind.close")}</Button>)}
              </div>
            )}
          </section>
          {!isRetail && (
            <div className="space-y-4">
              {(form.basis === "hand" || result) && <section className={cn(BLOCK, "space-y-3")}>
                <h2 className="text-xl font-extrabold leading-tight">{t("changing.out")}</h2>
                {!isRetail && form.basis !== "hand" && example && result && (
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3" data-testid="kind-example">
                    <Badge name={example.name} /><span className="min-w-0"><b className="block break-words leading-snug">{example.name}</b><span className="tabular-nums">{form.basis === "retail" ? <s className="text-muted-foreground">{manat(example.price!)}</s> : null} <strong className="text-2xl font-extrabold" data-testid="kind-example-price">{manat(result)}</strong></span></span>
                    {base.seesCost && example.purchase && <span className="col-span-full"><PriceBar big purchase={example.purchase} stays={stays(result, example.purchase, example.rate, base.mode)} /></span>}
                  </div>
                )}
                {!isRetail && form.basis === "hand" && <p data-testid="kind-by-hand">{t("kind.byHand")}</p>}
              </section>}
              {isNew ? <section className={cn(BLOCK, "text-muted-foreground")} data-testid="kind-then">{t("kind.then")}</section> : <Customers kindId={id} mayWrite={base.mayWrite} today={base.today} />}
            </div>
          )}
        </div>
      )}
      {base && kind?.basis === "hand" && !isRetail && <Button asChild variant="outline" className="min-h-11"><Link href={PRICES_ADDRESS} data-testid="kind-to-list">{t("kind.write")}</Link></Button>}
    </div>
  )
}

/** «Кто покупает по этой цене?» (rule B-634): found by a name, put with one press; a customer has one kind, and everybody else buys at the retail price. */
function Customers({ kindId, mayWrite, today }: { kindId: string; mayWrite: boolean; today: string }) {
  const t = useTranslations("erpWork.prices")
  const problemText = useErpProblem()
  const { day } = useDays(today, true)
  const [customers, setCustomers] = useState<KindCustomer[] | null>(null)
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ of: string; rows: { id: string; name: string; voen: string }[] } | null>(null)
  const [busy, setBusy] = useState("")
  const [failed, setFailed] = useState("")
  const text = search.trim()
  useEffect(() => {
    let live = true
    warehouseRequest<{ customers: KindCustomer[] }>(`/prices/customers?kind=${encodeURIComponent(kindId)}`).then((next) => { if (live) setCustomers(next.customers) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [kindId, problemText])
  useEffect(() => {
    if (!text) return
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<{ counterparties: { id: string; name: string; voen: string }[] }>(`/counterparties?search=${encodeURIComponent(text)}`).then((next) => { if (live) setFound({ of: text, rows: next.counterparties.slice(0, 10) }) }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [problemText, text])
  const put = async (one: { id: string; name: string }, to: string) => {
    setBusy(one.id)
    try {
      await warehouseRequest("/prices/customers", { method: "PUT", body: { counterpartyId: one.id, kindId: to } })
      const next = await warehouseRequest<{ customers: KindCustomer[] }>(`/prices/customers?kind=${encodeURIComponent(kindId)}`)
      setCustomers(next.customers)
      setFailed("")
      if (to === kindId) setSearch("")
      else toast.success(t("who.left", { name: one.name }), { action: { label: t("who.back"), onClick: () => void put(one, kindId) } })
    } catch (error) { setFailed(problemText(error)) } finally { setBusy("") }
  }
  const there = new Set((customers ?? []).map((one) => one.id)), rows = text && found?.of === text ? found.rows.filter((one) => !there.has(one.id)) : []
  return (
    <section className={cn(BLOCK, "space-y-3")} data-testid="kind-customers">
      <h2 className="flex flex-wrap items-center justify-between gap-2 text-xl font-extrabold leading-tight">{t("who.name")}{customers && <Tag tone="hot">{customers.length}</Tag>}</h2>
      {mayWrite && <span className="relative block"><Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("who.find")} aria-label={t("who.find")} className="h-12 rounded-xl pl-12 text-base" autoComplete="off" data-testid="customer-search" /></span>}
      {failed && <p className="text-sm text-destructive" role="alert" data-testid="customers-failed">{failed}</p>}
      {text && found?.of === text && !rows.length && <p className="text-muted-foreground" data-testid="customer-none">{t("who.nobody")}</p>}
      {rows.length > 0 && <ul className="grid gap-2" data-testid="customers-found">{rows.map((one) => <li key={one.id}><button type="button" disabled={busy !== ""} onClick={() => void put(one, kindId)} className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-muted/60 p-2.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`customer-add-${one.id}`}><Badge name={one.name} round size="sm" /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.name}</b>{one.voen && <span className="text-sm text-muted-foreground">VÖEN {one.voen}</span>}</span><Plus className="size-5 shrink-0" aria-hidden /></button></li>)}</ul>}
      {customers && !text && (customers.length
        ? <ul className="divide-y">{customers.map((one) => <li key={one.id} className="flex items-center gap-3 py-2.5" data-testid={`customer-${one.id}`}><Badge name={one.name} round /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.name}</b><span className="text-sm text-muted-foreground">{one.lastSale ? t("who.bought", { day: day(one.lastSale) }) : t("who.never")}</span></span>{mayWrite && <Button variant="outline" className="min-h-10" disabled={busy !== ""} onClick={() => void put(one, RETAIL)} data-testid={`customer-remove-${one.id}`}><X className="size-4" aria-hidden /> {t("who.remove")}</Button>}</li>)}</ul>
        : <p className="py-2 text-muted-foreground" data-testid="customers-empty">{t("who.empty")}</p>)}
      <p className="border-t pt-3 text-sm text-muted-foreground">{t("who.others")}</p>
    </section>
  )
}

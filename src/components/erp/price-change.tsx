"use client"

/** «Изменить цены» (ERP card 047g, rule B-633; the owner's drawing docs/mockups/erp-prices): which goods, by how much, from which day — and beside it what comes out; the press writes exactly those prices. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Loader2, X } from "lucide-react"
import { CHOICE, chosen } from "@/components/erp/document-steps"
import { BackLink, DayChoice, isLoss, Percent, PriceBar, priceItemAddress, PRICES_ADDRESS, StepChoice, useFrom, useKindWords } from "@/components/erp/price-parts"
import { WrittenBand, type PricesAnswer } from "@/components/erp/prices"
import { figure } from "@/components/erp/payment-parts"
import { GoodsSearch, type Named } from "@/components/erp/production-parts"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Badge, BLOCK, Pill, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { DocumentHead } from "@/lib/erp/documents-store"
import type { Folder } from "@/lib/erp/nomenclature-store"
import { PRICE_LIMITS, RETAIL, type PriceStep } from "@/lib/erp/prices"
import type { ChangeOf, ChangeRow, Written } from "@/lib/erp/prices-store"
import { cn } from "@/lib/utils"

const SHOWN = 30
type What = ChangeOf["what"]

export function PriceChangePage() {
  const t = useTranslations("erpWork.prices")
  const problemText = useErpProblem()
  const words = useKindWords()
  const params = useSearchParams()
  const [base, setBase] = useState<PricesAnswer | null>(null)
  const [kindId, setKindId] = useState(params.get("kind") || RETAIL)
  const [what, setWhat] = useState<What>(params.get("receipt") ? "receipt" : "all")
  const [folders, setFolders] = useState<Folder[]>([])
  const [receipts, setReceipts] = useState<DocumentHead[]>([])
  const [folderId, setFolderId] = useState("")
  const [documentId, setDocumentId] = useState(params.get("receipt") ?? "")
  const [picked, setPicked] = useState<Named[]>([])
  const [percent, setPercent] = useState("5")
  const [step, setStep] = useState<PriceStep | null>(null)
  const [from, setFrom] = useState("")
  const [preview, setPreview] = useState<{ of: string; rows: ChangeRow[] } | null>(null)
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [written, setWritten] = useState<Written | null>(null)
  const { moment } = useDays(base?.today)
  const since = useFrom(base?.today ?? "")
  useEffect(() => {
    let live = true
    warehouseRequest<PricesAnswer>("/prices").then((next) => { if (live) { setBase(next); setFrom((now) => now || next.today) } }).catch((error) => { if (live) setFailed(problemText(error)) })
    warehouseRequest<{ folders: Folder[] }>("/nomenclature/folders").then((next) => { if (live) setFolders(next.folders) }).catch(() => { /* without folders there is one choice less */ })
    warehouseRequest<{ documents: DocumentHead[] }>("/documents/receipt").then((next) => { if (live) setReceipts(next.documents.filter((one) => one.state === "posted").slice(0, 8)) }).catch(() => { /* the same */ })
    return () => { live = false }
  }, [problemText])
  const kind = base?.kinds.find((one) => one.id === kindId) ?? base?.kinds[0]
  const rounding = step ?? (kind && kind.step !== "0.01" ? kind.step : "0.10")
  const of: ChangeOf | null = what === "all" ? { what } : what === "folder" ? (folderId ? { what, folderId } : null) : what === "receipt" ? (documentId ? { what, documentId } : null) : picked.length ? { what: "items", itemIds: picked.map((one) => one.id) } : null
  const asked = of && kind && Number(percent) !== 0 ? JSON.stringify({ kindId: kind.id, of, percent, step: rounding }) : ""
  useEffect(() => {
    if (!asked) return
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<{ rows: ChangeRow[] }>("/prices/preview", { method: "POST", body: JSON.parse(asked) }).then(({ rows }) => { if (live) { setPreview({ of: asked, rows }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, 200)
    return () => { live = false; clearTimeout(timer) }
  }, [asked, problemText])
  const fresh = Boolean(asked) && preview?.of === asked
  const rows = asked ? preview?.rows ?? [] : [], ready = rows.filter((row) => !without.has(row.id)), losses = ready.filter((row) => isLoss(row.stays)).length
  const write = async () => {
    setBusy(true)
    try { setWritten(await warehouseRequest<Written>("/prices", { method: "POST", body: { kindId: kind!.id, from, prices: ready.map((row) => ({ itemId: row.id, price: row.price })) } })) } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  if (written && base) {
    return (
      <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="price-change-done">
        <BackLink href={PRICES_ADDRESS}>{t("name")}</BackLink>
        <WrittenBand written={written} today={base.today} retail={kindId === RETAIL} />
        <Button asChild variant="outline" className="min-h-11"><Link href={PRICES_ADDRESS} data-testid="change-to-list">{t("toList")}</Link></Button>
      </div>
    )
  }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="price-change-page">
      <BackLink href={PRICES_ADDRESS}>{t("name")}</BackLink>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="change-failed">{failed}</p>}
      {!base || !kind ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("change")} /></div> : (
        <div className="grid items-start gap-4 @[60rem]:grid-cols-2">
          <section className={cn(BLOCK, "@container space-y-6")}>
            <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("change")}</h1>
            {base.kinds.length > 1 && <div><h2 className="mb-2 font-bold">{t("changing.kind")}</h2><div className="flex flex-wrap gap-2">{base.kinds.map((one) => <Pill key={one.id} on={kind.id === one.id} onPress={() => { setKindId(one.id); setWithout(new Set()) }} testId={`change-kind-${one.id}`}>{words.name(one)}</Pill>)}</div>
              {kind.basis !== "hand" && kind.id !== RETAIL && <p className="mt-2 text-sm text-muted-foreground" data-testid="change-own">{t("changing.own", { rule: words.rule(kind) })}</p>}</div>}
            <div><h2 className="mb-2 font-bold">{t("changing.what")}</h2>
              <div className="flex flex-wrap gap-2">{(["all", ...(folders.length ? ["folder"] : []), ...(receipts.length || documentId ? ["receipt"] : []), "items"] as What[]).map((one) => <Pill key={one} on={what === one} onPress={() => { setWhat(one); setWithout(new Set()) }} testId={`change-${one}`}>{t(`changing.${one}`)}</Pill>)}</div>
              {what === "folder" && <div className="mt-3 grid grid-cols-2 gap-2 @[40rem]:grid-cols-3" data-testid="change-folders">{folders.map((one) => <button key={one.id} type="button" aria-pressed={folderId === one.id} onClick={() => setFolderId(one.id)} className={cn(chosen(folderId === one.id), "min-h-12 px-3.5 font-semibold")} data-testid={`folder-${one.id}`}>{one.name}</button>)}</div>}
              {what === "receipt" && <div className="mt-3 grid gap-2 @[34rem]:grid-cols-2" data-testid="change-receipts">{receipts.map((one) => <button key={one.id} type="button" aria-pressed={documentId === one.id} onClick={() => setDocumentId(one.id)} className={cn(CHOICE, chosen(documentId === one.id), "min-h-14 px-3.5")} data-testid={`receipt-${one.id}`}><span className="min-w-0"><b className="block break-words leading-snug">{one.counterpartyName || one.number}</b><span className="block text-sm text-muted-foreground">{moment(one.date)}</span></span></button>)}</div>}
              {what === "items" && <div className="mt-3 space-y-3">
                {picked.length > 0 && <ul className="flex flex-wrap gap-2" data-testid="change-picked">{picked.map((one) => <li key={one.id}><button type="button" onClick={() => setPicked((now) => now.filter((each) => each.id !== one.id))} className="inline-flex min-h-10 items-center gap-2 rounded-full border bg-card px-3.5 text-sm font-semibold hover:bg-muted" aria-label={t("changing.leave", { name: one.name })}>{one.name} <X className="size-4" aria-hidden /></button></li>)}</ul>}
                <GoodsSearch key={picked.length} label={t("changing.find")} testId="change-goods" onPick={(item) => setPicked((now) => (now.some((one) => one.id === item.id) ? now : [...now, item]))} />
              </div>}
            </div>
            <div><h2 className="mb-2 font-bold">{t("changing.much")}</h2><Percent signed value={percent} least={-PRICE_LIMITS.change} most={PRICE_LIMITS.change} label={t("changing.much")} onChange={setPercent} />
              <input type="range" min={-30} max={30} step={1} value={Math.min(30, Math.max(-30, Number(percent)))} onChange={(event) => setPercent(event.target.value)} aria-label={t("changing.much")} className="mt-3 h-8 w-full accent-[#ea580c]" data-testid="percent-range" /></div>
            <div><h2 className="mb-2 font-bold">{t("round")}</h2><StepChoice value={rounding} onChange={setStep} /></div>
            <div><h2 className="mb-2 font-bold">{t("from.name")}</h2><DayChoice today={base.today} value={from} onChange={setFrom} /></div>
          </section>
          <section className={cn(BLOCK, "@container space-y-3 @[60rem]:sticky @[60rem]:top-4")} data-testid="change-preview">
            <h2 className="flex flex-wrap items-baseline justify-between gap-2 text-lg font-bold leading-tight">{t("changing.out")}{rows.length > 0 && <span className="text-sm font-semibold text-muted-foreground">{t("goods", { count: ready.length })}</span>}</h2>
            {asked && !fresh && !failed && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />}
            {!rows.length && (fresh || !asked) && <p className="py-3 text-muted-foreground" data-testid="change-nothing">{t(!of ? "changing.choose" : Number(percent) === 0 ? "changing.zero" : "changing.nothing")}</p>}
            {rows.length > 0 && (
              <ul className={cn("divide-y", !fresh && "opacity-60")}>
                {rows.slice(0, all ? undefined : SHOWN).map((row) => {
                  const off = without.has(row.id)
                  return (
                    <li key={row.id} className={cn("grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 py-3", off && "opacity-50")} data-testid={`change-row-${row.id}`}>
                      <Badge name={row.name} size="sm" /><Link href={priceItemAddress(row.id)} className="min-w-0 break-words font-bold leading-snug hover:underline">{row.name}</Link>
                      <span className="whitespace-nowrap tabular-nums"><s className="text-muted-foreground">{figure(row.was)}</s> → <strong className="text-lg font-extrabold">{off ? figure(row.was) : figure(row.price)}</strong></span>
                      <Button variant="ghost" size="icon" className="size-9 text-muted-foreground" onClick={() => setWithout((now) => { const next = new Set(now); if (off) next.delete(row.id); else next.add(row.id); return next })} aria-pressed={off} aria-label={t(off ? "changing.back" : "changing.leave", { name: row.name })} title={t(off ? "changing.back" : "changing.leave", { name: row.name })} data-testid={`change-leave-${row.id}`}><X className={cn("size-5", off && "rotate-45")} aria-hidden /></Button>
                      {base.seesCost && !off && row.purchase && <span className="col-span-full"><PriceBar purchase={row.purchase} stays={row.stays} /></span>}
                    </li>
                  )
                })}
              </ul>
            )}
            {rows.length > SHOWN && !all && <Button variant="outline" className="min-h-11 w-full" onClick={() => setAll(true)} data-testid="change-all">{t("changing.rest", { count: rows.length - SHOWN })}</Button>}
            {losses > 0 && <p className="rounded-xl bg-destructive/8 px-3.5 py-2.5 font-semibold text-red-700 dark:text-red-300" data-testid="change-loss">{t("changing.loss", { count: losses })}</p>}
            {rows.length > 0 && <Button className="min-h-14 w-full whitespace-normal text-base font-semibold" disabled={busy || !fresh || !ready.length} onClick={() => void write()} data-testid="change-write">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />} {t("put", { since: since(from), count: ready.length })}</Button>}
          </section>
        </div>
      )}
    </div>
  )
}

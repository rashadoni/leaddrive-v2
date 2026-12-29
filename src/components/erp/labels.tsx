"use client"

/**
 * Labels of goods (ERP card 047e, rule B-616; the owner's drawing docs/mockups/erp-barcodes): from a receipt — as many as
 * came, of an item — as many as are said. The labels stand on the page as they will be on the paper; the paper, the name
 * and the price are one press each. An item without a code gets the company's own when they are printed.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Plus, Printer, Search, X } from "lucide-react"
import { BarcodeBars } from "@/components/erp/barcode-bars"
import { useErpProblem, ErpError, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, Block, BLOCK, Picture, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import type { DocumentHead } from "@/lib/erp/documents-store"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { LABEL_PAPERS, LABEL_SIZE, LABELS_AT_ONCE, readCount, type LabelPaper, type LabelRow } from "@/lib/erp/labels"
import type { ItemRow } from "@/lib/erp/nomenclature-store"
import { listenToScanner } from "@/lib/client/scanner"
import { cn } from "@/lib/utils"

export const LABELS_PAGE = "/warehouse/labels"
const PAPER_KEPT = "ld-erp-label-paper"
/** So many of them are drawn beside the choice. */
const DRAWN = 4
interface Row extends Omit<LabelRow, "count"> { typed: string }
interface Answer { rows: LabelRow[]; prices: boolean; mayPrint: boolean }

export function LabelsPage() {
  const t = useTranslations("erpWork.labels")
  const problemText = useErpProblem()
  const params = useSearchParams()
  const guide = useScreenGuide("labels")
  const documentId = params.get("document") ?? "", itemIds = params.get("items") ?? ""
  const [rows, setRows] = useState<Row[] | null>(null)
  const [may, setMay] = useState({ prices: false, mayPrint: false })
  const [paper, setPaper] = useState<LabelPaper>("58x40")
  const [named, setNamed] = useState(true)
  const [priced, setPriced] = useState(true)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [printed, setPrinted] = useState("")
  useEffect(() => { const kept = window.localStorage.getItem(PAPER_KEPT); if (LABEL_PAPERS.includes(kept as LabelPaper)) setPaper(kept as LabelPaper) }, [])
  const take = useCallback((answer: Answer) => { setMay({ prices: answer.prices, mayPrint: answer.mayPrint }); return answer.rows.map(({ count, ...row }): Row => ({ ...row, typed: String(count) })) }, [])
  useEffect(() => {
    let live = true
    const query = new URLSearchParams({ ...(documentId ? { document: documentId } : {}), ...(itemIds ? { items: itemIds } : {}) })
    warehouseRequest<Answer>(`/labels?${query.toString()}`).then((answer) => { if (live) { setRows(take(answer)); setFailed("") } }).catch((error) => { if (live) { setRows([]); setFailed(problemText(error)) } })
    return () => { live = false }
  }, [documentId, itemIds, problemText, take])

  /** One more item, or one more label of it. */
  const add = useCallback(async (itemId: string) => {
    let there = false
    setRows((before) => (before ?? []).map((row) => { if (row.itemId !== itemId) return row; there = true; return { ...row, typed: String(Math.min(LABELS_AT_ONCE, (readCount(row.typed) ?? 0) + 1)) } }))
    if (rowsNow.current.some((row) => row.itemId === itemId) || there) return
    try {
      const [row] = take(await warehouseRequest<Answer>(`/labels?items=${encodeURIComponent(itemId)}`))
      if (row) setRows((before) => ((before ?? []).some((one) => one.itemId === itemId) ? before : [...(before ?? []), row]))
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [problemText, take])
  const rowsNow = useRef<Row[]>([])
  useEffect(() => { rowsNow.current = rows ?? [] }, [rows])
  const scanned = useCallback(async (code: string) => {
    try {
      const { item } = await warehouseRequest<{ item: { id: string } | null }>(`/barcodes?code=${encodeURIComponent(code)}`)
      if (item) await add(item.id); else setFailed(t("unknownCode", { code }))
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [add, problemText, t])
  useEffect(() => listenToScanner((code) => void scanned(code)), [scanned])

  const type = (itemId: string, typed: string) => setRows((before) => (before ?? []).map((row) => (row.itemId === itemId ? { ...row, typed } : row)))
  const all = rows ?? []
  const total = all.reduce((sum, row) => sum + (readCount(row.typed) ?? 0), 0)
  const wrong = all.some((row) => readCount(row.typed) === null)
  const over = total > LABELS_AT_ONCE
  const choose = (one: LabelPaper) => { setPaper(one); window.localStorage.setItem(PAPER_KEPT, one) }
  const print = async () => {
    // Opened while the finger is still on the button: a window opened later is stopped by the browser.
    const sheet = window.open("", "_blank")
    setBusy(true)
    try {
      const answer = await fetch("/api/v1/warehouse/labels", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paper, name: named, price: priced && may.prices, items: all.flatMap((row) => { const count = readCount(row.typed); return count ? [{ itemId: row.itemId, count }] : [] }) }) })
      if (!answer.ok) { const body = await answer.json().catch(() => ({})) as { code?: string }; throw new ErpError(body.code ?? "FAILED", answer.status, {}, body as Record<string, unknown>) }
      const address = URL.createObjectURL(await answer.blob())
      if (sheet) sheet.location.href = address
      setPrinted(address)
      setFailed("")
      // The codes made for the goods without one stand on the page from now on.
      if (all.some((row) => !row.code)) {
        const fresh = await warehouseRequest<Answer>(`/labels?items=${all.map((row) => encodeURIComponent(row.itemId)).join(",")}`)
        setRows((before) => (before ?? []).map((row) => ({ ...row, code: row.code ?? fresh.rows.find((one) => one.itemId === row.itemId)?.code ?? null })))
      }
    } catch (error) {
      sheet?.close()
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const drawn = all.filter((row) => (readCount(row.typed) ?? 0) > 0).slice(0, DRAWN)
  const back = documentId ? { href: `${DOCUMENT_PAGES.receipt}/${documentId}`, name: t("toDocument") } : { href: "/warehouse", name: t("toPanel") }
  return (
    <div className="flex-1 space-y-4 p-4 md:p-6">
      <Link href={back.href} className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {back.name}</Link>
      <GuidePanel guide={guide} />
      <header className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="label" size="lg" />
        <div className="min-w-0 flex-1"><h1 className="text-2xl font-extrabold leading-tight md:text-3xl" data-testid="labels-title">{all.length ? t("ready", { count: total }) : t("title")}</h1><p className="text-muted-foreground">{t(!all.length ? "text" : documentId ? "asCame" : "asSaid")}</p><GuideButton guide={guide} /></div>
      </header>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="labels-failed">{failed}</p>}
      {!rows ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div> : (
        <div className="@container">
          <div className={cn("grid items-start gap-4", all.length > 0 && "@[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]")}>
            <div className="min-w-0 space-y-4">
              {drawn.length > 0 && (
                <section className={cn(BLOCK, "@container bg-muted/60")} data-testid="labels-drawn" aria-label={t("look")}>
                  <div className={cn("mx-auto grid max-w-2xl gap-3 max-sm:[&>*:nth-child(n+3)]:hidden", drawn.length > 1 && "@[30rem]:grid-cols-2")}>{drawn.map((row) => <LabelLook key={row.itemId} row={row} paper={paper} named={named} priced={priced && may.prices} />)}</div>
                </section>
              )}
              {all.length > 0 && (
                <Block title={t("howMany")} testId="labels-rows">
                  <ul className="divide-y">
                    {all.map((row) => (
                      <li key={row.itemId} className="flex items-center gap-3 py-2.5">
                        <Badge name={row.name} size="sm" />
                        <span className="min-w-0 flex-1"><span className="block break-words font-semibold leading-snug">{row.name}</span><span className="block text-sm text-muted-foreground">{row.code ?? t("willGive")}</span></span>
                        <Input value={row.typed} inputMode="numeric" maxLength={4} onChange={(event) => type(row.itemId, event.target.value)} onFocus={(event) => event.target.select()} aria-label={`${t("howMany")}: ${row.name}`} className={cn("h-11 w-20 rounded-xl text-center text-lg font-bold tabular-nums", readCount(row.typed) === null && "border-destructive")} data-testid={`labels-count-${row.itemId}`} autoComplete="off" />
                        <Button size="icon" variant="ghost" className="size-11 text-muted-foreground" onClick={() => setRows(all.filter((one) => one.itemId !== row.itemId))} aria-label={`${t("without")}: ${row.name}`} title={t("without")} data-testid={`labels-remove-${row.itemId}`}><X className="size-5" aria-hidden /></Button>
                      </li>
                    ))}
                  </ul>
                </Block>
              )}
              <OtherGoods first={!all.length} onAdd={(id) => void add(id)} there={(id) => all.some((row) => row.itemId === id)} />
              {!all.length && <Receipts />}
            </div>
            {all.length > 0 && (
              <aside className="space-y-4 @[60rem]:sticky @[60rem]:top-4">
                <Block title={t("paper")} testId="labels-paper">
                  <div className="grid grid-cols-3 gap-2">
                    {LABEL_PAPERS.map((one) => (
                      <button key={one} type="button" aria-pressed={paper === one} onClick={() => choose(one)} data-testid={`paper-${one}`} className={cn("flex min-h-24 flex-col items-center justify-end gap-2 rounded-2xl border-2 bg-card p-2.5 text-center text-sm font-bold leading-tight", paper === one ? "border-primary bg-primary/8" : "border-border hover:border-primary/60")}>
                        <PaperShape paper={one} /><span>{t(`papers.${one}`)}</span>
                      </button>
                    ))}
                  </div>
                  <label className="mt-4 flex min-h-11 items-center justify-between gap-3 font-semibold">{t("name")}<Switch checked={named} onCheckedChange={setNamed} aria-label={t("name")} data-testid="labels-name" /></label>
                  {may.prices && <label className="flex min-h-11 items-center justify-between gap-3 border-t pt-1 font-semibold">{t("price")}<Switch checked={priced} onCheckedChange={setPriced} aria-label={t("price")} data-testid="labels-price" /></label>}
                </Block>
                <section className={BLOCK}>
                  {may.mayPrint
                    ? <Button className="min-h-13 w-full text-base font-semibold" onClick={() => void print()} disabled={busy || !total || wrong || over} data-testid="labels-print">{busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Printer className="size-5" aria-hidden />} {t("print", { count: total })}</Button>
                    : <p className="leading-snug text-muted-foreground" data-testid="labels-may-not">{t("mayNot")}</p>}
                  {(wrong || over) && <p className="mt-2 text-sm font-semibold text-destructive" role="alert" data-testid="labels-wrong">{over ? t("tooMany", { most: LABELS_AT_ONCE }) : t("wrongCount")}</p>}
                  {printed && <p className="mt-3 text-sm leading-snug text-muted-foreground" data-testid="labels-printed">{t("opened")} <a href={printed} target="_blank" rel="noreferrer" className="font-semibold text-orange-800 underline dark:text-orange-300">{t("openAgain")}</a></p>}
                </section>
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** A label as it will be printed: the same bars, in the proportions of the paper. */
function LabelLook({ row, paper, named, priced }: { row: Row; paper: LabelPaper; named: boolean; priced: boolean }) {
  const t = useTranslations("erpWork.labels")
  const size = LABEL_SIZE[paper]
  return (
    <div className="flex flex-col justify-between gap-1 overflow-hidden rounded-lg bg-white p-[5%] text-black shadow-md" style={{ aspectRatio: `${size.width} / ${size.height}` }} data-testid={`label-${row.itemId}`}>
      <div className="min-w-0">{named && <p className="line-clamp-2 break-words font-bold leading-tight">{row.name}</p>}{priced && row.price && <p className="mt-0.5 text-2xl font-extrabold leading-none tabular-nums">{formatFigure(row.price, SCALE.money)} <span className="text-sm">AZN</span></p>}</div>
      {row.code ? <BarcodeBars code={row.code} className="h-[45%] shrink-0" /> : <p className="grid h-[45%] shrink-0 place-items-center rounded border-2 border-dashed border-black/30 px-2 text-center text-xs leading-tight text-black/70">{t("willGive")}</p>}
    </div>
  )
}
function PaperShape({ paper }: { paper: LabelPaper }) {
  if (paper === "a4") return <span className="grid h-11 w-8 grid-cols-3 gap-px rounded-sm border-2 border-foreground/60 p-0.5" aria-hidden>{Array.from({ length: 12 }, (_, index) => <span key={index} className="rounded-[1px] bg-primary/50" />)}</span>
  return <span className={cn("rounded-sm border-2 border-foreground/60 bg-primary/25", paper === "58x40" ? "h-8 w-12" : "h-5 w-8")} aria-hidden />
}

/** An item by its name; a scanner needs no field at all. */
function OtherGoods({ first, onAdd, there }: { first: boolean; onAdd: (id: string) => void; there: (id: string) => boolean }) {
  const t = useTranslations("erpWork.labels")
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ search: string; items: ItemRow[] } | null>(null)
  const words = search.trim()
  useEffect(() => {
    if (words.length < 2) return
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<{ items: ItemRow[] }>(`/nomenclature?search=${encodeURIComponent(words)}`).then(({ items }) => { if (live) setFound({ search: words, items: items.slice(0, 6) }) }).catch(() => { if (live) setFound({ search: words, items: [] }) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [words])
  const shown = words.length >= 2 && found?.search === words ? found.items : []
  return (
    <Block title={t(first ? "which" : "more")} testId="labels-more" className="@container">
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("find")} aria-label={t("find")} className="h-12 rounded-xl pl-12 text-base" data-testid="labels-search" autoComplete="off" />
      </div>
      {shown.length > 0 && (
        <div className="mt-3 grid gap-2 @[30rem]:grid-cols-2">
          {shown.map((item) => (
            <button key={item.id} type="button" onClick={() => { onAdd(item.id); setSearch("") }} aria-pressed={there(item.id)} data-testid={`labels-add-${item.id}`} className="flex min-h-14 items-center gap-3 rounded-2xl bg-muted/60 p-2.5 text-left hover:bg-primary/8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Badge name={item.name} size="sm" /><span className="min-w-0 flex-1 break-words font-semibold leading-snug">{item.name}</span><Plus className="size-5 shrink-0 text-primary" aria-hidden />
            </button>
          ))}
        </div>
      )}
      {words.length >= 2 && found?.search === words && !shown.length && <p className="mt-3 text-muted-foreground" data-testid="labels-nothing">{t("nothing")}</p>}
    </Block>
  )
}

/** The last receipts: what has just come is what needs labels. */
function Receipts() {
  const t = useTranslations("erpWork.labels")
  const { moment } = useDays()
  const [last, setLast] = useState<DocumentHead[]>([])
  useEffect(() => {
    let live = true
    warehouseRequest<{ documents: DocumentHead[] }>("/documents/receipt").then(({ documents }) => { if (live) setLast(documents.filter((one) => one.state === "posted").slice(0, 6)) }).catch(() => {})
    return () => { live = false }
  }, [])
  if (!last.length) return null
  return (
    <Block title={t("receipts")} testId="labels-receipts" className="@container">
      <div className="grid gap-2.5 @[34rem]:grid-cols-2">
        {last.map((one) => (
          <Link key={one.id} href={`${LABELS_PAGE}?document=${encodeURIComponent(one.id)}`} className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-2.5 hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`labels-receipt-${one.id}`}>
            <Picture name="receive" size="sm" /><span className="min-w-0"><b className="block break-words leading-snug">{one.counterpartyName || one.number}</b><span className="block text-sm text-muted-foreground">{one.counterpartyName ? `${one.number} · ` : ""}{moment(one.date)}</span></span>
          </Link>
        ))}
      </div>
    </Block>
  )
}

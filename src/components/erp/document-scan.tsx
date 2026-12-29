"use client"

/**
 * A code instead of a search (ERP card 047e, rules B-612–B-614, the owner's drawing docs/mockups/erp-barcodes): a scanner is
 * read from any place of the document, the line stands by itself, the same item once more adds one. A code nobody has yet
 * is asked about at once — «Какой это товар?» — and remembered. Both looks of a document and the count of a shelf use it.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Camera, Keyboard, Loader2, Plus, Search, X } from "lucide-react"
import { CodeCamera } from "@/components/erp/code-camera"
import type { DocumentWork } from "@/components/erp/document-state"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Badge, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { Scanned } from "@/lib/erp/barcodes-store"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { plainQuantity, type StepItem, type StepItems } from "@/lib/erp/warehouse-work"
import { listenToScanner } from "@/lib/client/scanner"
import { readBarcode } from "@/lib/products/barcode"
import { cn } from "@/lib/utils"

/** A code nobody has: how many times it was read while the question waits. */
interface Unknown { code: string; times: number; offered: StepItem[]; mayTeach: boolean }
type Said = { kind: "added"; item: StepItem; /** How many times something was said: the same item twice is said twice. */ turn: number } | { kind: "refused"; text: string; code: string } | null

/** One more of it: what the field says, and one. */
export const oneMore = (quantity: string | null | undefined, by = 1) => plainQuantity(fromUnits(toUnits((quantity && readNumber(quantity)) || "0", SCALE.quantity) + BigInt(by) * 1000n, SCALE.quantity))

export function useDocumentScan(work: DocumentWork, { add, live = true }: { /** The item of a code takes its place in the document. */ add: (item: StepItem, times: number) => void; live?: boolean }) {
  const t = useTranslations("erpWork.scan")
  const problemText = useErpProblem()
  const { base, form, editable } = work
  const [said, setSaid] = useState<Said>(null)
  const [unknown, setUnknown] = useState<Unknown[]>([])
  const [busy, setBusy] = useState(false)
  const { legalEntityId = "", warehouseId = "", date = "", counterpartyId = "" } = form ?? {}
  /** The items of the codes read already: the second box of the same goods waits for no answer. */
  const known = useRef<{ place: string; items: Map<string, StepItem> }>({ place: "", items: new Map() })
  const turn = useRef(0)
  const refuse = (code: string, text: string) => setSaid({ kind: "refused", code, text })
  const added = (item: StepItem, times = 1) => { add(item, times); turn.current += 1; setSaid({ kind: "added", item, turn: turn.current }) }

  const take = async (raw: string) => {
    const code = readBarcode(raw)
    if (!code) return refuse(raw, t("notACode"))
    if (!legalEntityId || !warehouseId || !date) return refuse(code, t("needsWarehouse"))
    const place = [legalEntityId, warehouseId, date].join("|")
    if (known.current.place !== place) known.current = { place, items: new Map() }
    const before = known.current.items.get(code)
    if (before) return added(before)
    if (unknown.some((one) => one.code === code)) return setUnknown((all) => all.map((one) => (one.code === code ? { ...one, times: one.times + 1 } : one)))
    setBusy(true)
    try {
      const query = new URLSearchParams({ code, organization: legalEntityId, warehouse: warehouseId, at: date, ...(counterpartyId ? { counterparty: counterpartyId } : {}) })
      const answer = await warehouseRequest<Scanned & { mayTeach: boolean }>(`${base}/scan?${query.toString()}`)
      if (answer.item) { known.current.items.set(code, answer.item); added(answer.item) } else {
        setSaid(null)
        setUnknown((all) => [...all, { code, times: 1, offered: answer.offered, mayTeach: answer.mayTeach }])
      }
    } catch (error) {
      refuse(code, error instanceof ErpError && error.code === "CODE_NOT_GOODS" ? t("notGoods", { name: String(error.more.name ?? "") }) : problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** One code after another, in the order they were read. */
  const queue = useRef<Promise<void>>(Promise.resolve())
  const latest = useRef(take)
  useEffect(() => { latest.current = take })
  const read = useCallback((code: string) => { queue.current = queue.current.then(() => latest.current(code)).catch(() => {}) }, [])
  const listening = editable && live
  useEffect(() => (listening ? listenToScanner(read) : undefined), [listening, read])

  /** «Какой это товар?» answered: the code is the item's from now on, and as many of it as were read stand in the document. */
  const answer = async (one: Unknown, item: StepItem) => {
    setBusy(true)
    try {
      if (one.mayTeach) await warehouseRequest("/barcodes", { method: "POST", body: { itemId: item.id, code: one.code } })
      if (one.mayTeach) known.current.items.set(one.code, item)
      setUnknown((all) => all.filter((each) => each.code !== one.code))
      added(item, one.times)
    } catch (error) {
      refuse(one.code, error instanceof ErpError && error.code === "CODE_TAKEN" ? t("taken", { name: String(error.more.name ?? "") }) : problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** The item was made in another window: the code is asked about once more, and what was read of it is not lost. */
  const again = async (one: Unknown) => {
    const query = new URLSearchParams({ code: one.code, organization: legalEntityId, warehouse: warehouseId, at: date })
    const found = await warehouseRequest<Scanned>(`${base}/scan?${query.toString()}`).catch(() => null)
    if (!found?.item) return
    known.current.items.set(one.code, found.item)
    setUnknown((all) => all.filter((each) => each.code !== one.code))
    added(found.item, one.times)
  }
  return { listening, said, unknown: unknown[0] ?? null, busy, read, answer, again, forget: (code: string) => setUnknown((all) => all.filter((one) => one.code !== code)), hush: () => setSaid(null) }
}
export type DocumentScan = ReturnType<typeof useDocumentScan>

/** The word of the last scan: which item it was and how many of it the document holds now. */
export function ScanSaid({ scan, held }: { scan: DocumentScan; /** How many of the item stand in the document. */ held: (itemId: string) => string }) {
  const t = useTranslations("erpWork.scan")
  const { said } = scan
  if (!said) return null
  const good = said.kind === "added"
  return (
    <div key={good ? said.turn : said.code} className="mb-3 flex items-center gap-3.5 rounded-2xl bg-[#241a14] p-3.5 text-white motion-safe:animate-in motion-safe:fade-in" role={good ? "status" : "alert"} data-testid="scan-said" data-good={good}>
      {good ? <Badge name={said.item.name} /> : <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/15 text-xl font-extrabold" aria-hidden>!</span>}
      <p className="min-w-0 flex-1 leading-snug"><b className="block break-words text-lg leading-snug">{good ? said.item.name : said.text}</b><span className="text-sm text-white/75">{good ? t("inDocument", { quantity: held(said.item.id), unit: said.item.unit }) : said.code}</span></p>
      {good ? <b className="text-3xl font-extrabold text-orange-300" aria-hidden>+1</b> : <button type="button" onClick={scan.hush} aria-label={t("close")} className="grid size-11 place-items-center rounded-xl hover:bg-white/15" data-testid="scan-hush"><X className="size-5" aria-hidden /></button>}
    </div>
  )
}

/** «Какой это товар?»: what this supplier brings and has no code, any other, or a new one. */
function WhoseCode({ work, scan, one }: { work: DocumentWork; scan: DocumentScan; one: Unknown }) {
  const t = useTranslations("erpWork.scan")
  const { base, form } = work
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ search: string; items: StepItem[] } | null>(null)
  const { legalEntityId = "", warehouseId = "", date = "" } = form ?? {}
  const words = search.trim()
  useEffect(() => {
    if (words.length < 2) return
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<StepItems>(`${base}/goods?${new URLSearchParams({ organization: legalEntityId, warehouse: warehouseId, at: date, search: words }).toString()}`)
        .then(({ items }) => { if (live) setFound({ search: words, items: items.slice(0, 6) }) }).catch(() => { if (live) setFound({ search: words, items: [] }) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [base, date, legalEntityId, warehouseId, words])
  const awaited = useRef(false)
  const latest = useRef(scan.again)
  useEffect(() => { latest.current = scan.again })
  useEffect(() => {
    const back = () => { if (awaited.current) { awaited.current = false; void latest.current(one) } }
    window.addEventListener("focus", back)
    return () => window.removeEventListener("focus", back)
  }, [one])
  const shown = words.length >= 2 ? (found?.search === words ? found.items : null) : one.offered
  return (
    <section className="@container mb-4 rounded-2xl border-2 border-primary/60 bg-card p-4" data-testid="whose-code">
      <div className="mb-3 flex items-start gap-3">
        <div className="min-w-0 flex-1"><h3 className="text-xl font-extrabold leading-snug">{t("whose")}</h3><p className="text-sm leading-snug text-muted-foreground">{t(one.mayTeach ? "whoseText" : "whoseAsk", { code: one.code })}{one.times > 1 && ` ${t("readTimes", { count: one.times })}`}</p></div>
        <Button size="icon" variant="ghost" className="size-11 shrink-0" onClick={() => scan.forget(one.code)} aria-label={t("notNow")} title={t("notNow")} data-testid="whose-not-now"><X className="size-5" aria-hidden /></Button>
      </div>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("findItem")} aria-label={t("findItem")} className="h-12 rounded-xl pl-12 text-base" data-testid="whose-search" autoComplete="off" />
      </div>
      {shown && shown.length > 0 && <p className="mb-2 text-sm font-semibold text-muted-foreground">{t(words.length >= 2 ? "found" : "offered")}</p>}
      <div className="grid gap-2 @[30rem]:grid-cols-2">
        {(shown ?? []).map((item) => (
          <button key={item.id} type="button" disabled={scan.busy} onClick={() => void scan.answer(one, item)} data-testid={`whose-${item.id}`}
            className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-2.5 text-left hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Badge name={item.name} size="sm" /><span className="min-w-0 flex-1 break-words font-bold leading-snug">{item.name}</span><Plus className="size-5 shrink-0 text-primary" aria-hidden />
          </button>
        ))}
        {one.mayTeach && (
          <Link href={`/warehouse/nomenclature/new?barcode=${encodeURIComponent(one.code)}`} target="_blank" onClick={() => { awaited.current = true }} data-testid="whose-new"
            className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-dashed border-border p-2.5 font-bold leading-snug hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Plus className="size-5" aria-hidden /></span>{t("newItem")}
          </Link>
        )}
      </div>
      {words.length >= 2 && shown && !shown.length && <p className="mt-2 text-muted-foreground" data-testid="whose-nothing">{t("nothing")}</p>}
    </section>
  )
}

/** Where scanning is offered: a line to say it works, the camera, a code typed by hand; and what the last one was. */
export function ScanStrip({ work, scan, held, className }: { work: DocumentWork; scan: DocumentScan; held: (itemId: string) => string; className?: string }) {
  const t = useTranslations("erpWork.scan")
  const [way, setWay] = useState<"camera" | "typed" | null>(null)
  const [typed, setTyped] = useState("")
  if (!scan.listening) return null
  const say = (event: FormEvent) => { event.preventDefault(); if (typed.trim()) { scan.read(typed.trim()); setTyped("") } }
  const choose = (one: "camera" | "typed") => setWay((before) => (before === one ? null : one))
  const button = (one: "camera" | "typed", Icon: typeof Camera, name: string) => (
    <Button type="button" variant="outline" className={cn("min-h-11 bg-card max-sm:flex-1 max-sm:px-3", way === one && "border-primary text-orange-800 dark:text-orange-300")} aria-pressed={way === one} onClick={() => choose(one)} data-testid={`scan-${one}`}><Icon className="size-4" aria-hidden /> {name}</Button>
  )
  return (
    <div className={className} data-testid="scan-strip">
      <div className="mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-2.5 rounded-2xl bg-muted/60 p-3">
        <Picture name="scan" size="sm" />
        <p className="min-w-0 flex-1 basis-52 leading-snug"><b className="block">{t("title")}</b><span className="text-sm text-muted-foreground">{t("text")}</span></p>
        <span className="flex flex-wrap items-center gap-2 max-sm:w-full">{scan.busy && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("reading")} />}{button("camera", Camera, t("byCamera"))}{button("typed", Keyboard, t("byHand"))}</span>
      </div>
      {way === "typed" && (
        <form onSubmit={say} className="mb-3 flex gap-2">
          <Input value={typed} autoFocus inputMode="numeric" maxLength={64} onChange={(event) => setTyped(event.target.value)} placeholder={t("typeHere")} aria-label={t("typeHere")} className="h-12 rounded-xl text-base tabular-nums" data-testid="scan-code" autoComplete="off" />
          <Button type="submit" className="min-h-12 px-6" disabled={!typed.trim()} data-testid="scan-take">{t("add")}</Button>
        </form>
      )}
      {/* Over the camera: on a phone what was read would hide under the buttons at the foot. */}
      <ScanSaid scan={scan} held={held} />
      {way === "camera" && !scan.unknown && <div className="mb-3"><CodeCamera onCode={scan.read} /></div>}
      {scan.unknown && <WhoseCode key={scan.unknown.code} work={work} scan={scan} one={scan.unknown} />}
    </div>
  )
}

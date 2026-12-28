"use client"

/**
 * «Rəfi say»: a stocktaking as the person at the shelf makes it (the owner's mock-up docs/mockups/erp-ux). The
 * warehouse is chosen, then each item waits as a card: «Düz gəlir» in one press, or the number that is really there.
 * The document holds what is counted; what is not yet waits on the screen, so a count put off for an hour goes on from
 * the same place. It is the same «Инвентаризация» of the program (rules B-431–B-435): posted, it moves nothing — the
 * difference is closed by «Списание» and «Оприходование» made on its basis.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, Loader2, Plus, Search } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { oneMore, ScanStrip, useDocumentScan } from "@/components/erp/document-scan"
import type { DocumentWork } from "@/components/erp/document-state"
import { Organizations, Quantity, WarehouseCards } from "@/components/erp/document-steps"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Badge, Block, BLOCK, Picture, Pill, Tag } from "@/components/erp/work-parts"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { deviationOf, DOCUMENT_LIMITS, DOCUMENT_PAGES } from "@/lib/erp/documents"
import type { LinkedDocument } from "@/lib/erp/linked-documents-store"
import { plainQuantity, type StepItems } from "@/lib/erp/warehouse-work"
import { foldForSearch } from "@/lib/products/picker-groups"
import { cn } from "@/lib/utils"

const MAIN = "min-h-12 px-7 text-base font-semibold max-sm:grow max-sm:px-4"
/** So many cards at a time: a warehouse may hold thousands of items. */
const SHOWN = 30
/** A draft is kept this often while the count goes on. */
const KEEP_EVERY = 25_000

interface ShelfItem { id: string; name: string; unit: string; accounted: string; /** «Счёт учёта»: one item stands on the shelf by its accounts (rule B-435). */ account?: string }
const keyOf = (one: { id: string; account?: string }) => `${one.id}|${one.account ?? ""}`
interface ShelfRow extends ShelfItem { quantity: string | null; deviation: string | null }

export function DocumentCount({ work }: { work: DocumentWork }) {
  return work.card ? <Shelf work={work} /> : <Start work={work} />
}

/** Which warehouse, and who counts. */
function Start({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.count")
  const steps = useTranslations("erpWork.steps")
  const { form, entities, busy, failed, change, chooseWarehouse, write } = work
  const [asked, setAsked] = useState(false)
  const guide = useScreenGuide("count")
  if (!form) return null
  const start = () => {
    setAsked(true)
    if (form.warehouseId && form.legalEntityId) void write("write", undefined, true)
  }
  return (
    <div className="mx-auto max-w-4xl space-y-4"><GuidePanel guide={guide} />
    <section className={cn(BLOCK, "@container")} data-testid="count-start">
      <div className="mb-5 flex items-center gap-3.5"><Picture name="count" /><div><h1 className="text-2xl font-extrabold leading-tight">{t("startTitle")}</h1><p className="text-sm text-muted-foreground">{t("startText")}</p><GuideButton guide={guide} /></div></div>
      {failed && <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="document-failed">{failed}</p>}
      {!entities.length && <p className="mb-4 rounded-2xl bg-primary/8 p-4 font-semibold">{steps("noOrganization")} <Link href="/accounting/settings/organizations" className="text-primary hover:underline">{steps("writeOrganization")}</Link></p>}
      <h2 className="mb-3 text-xl font-extrabold">{t("which")}</h2>
      <WarehouseCards work={work} field="warehouseId" asked={asked} onChoose={chooseWarehouse} />
      <h2 className="mb-3 mt-7 text-xl font-extrabold">{t("who")}</h2>
      <Input value={form.responsible} maxLength={DOCUMENT_LIMITS.responsible} onChange={(event) => change({ responsible: event.target.value })} placeholder={t("whoHint")} aria-label={t("who")} className="h-12 max-w-md rounded-xl text-base" data-testid="document-responsible" autoComplete="off" />
      {entities.length > 1 && <><h2 className="mb-3 mt-7 text-xl font-extrabold">{steps("organization")}</h2><Organizations work={work} asked={asked} /></>}
      <div className="mt-7"><Button className={MAIN} onClick={start} disabled={busy || !entities.length} data-testid="count-begin">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("begin")}</Button></div>
    </section></div>
  )
}

function Ring({ done, all }: { done: number; all: number }) {
  const length = 2 * Math.PI * 38
  return (
    <svg viewBox="0 0 92 92" className="size-20 shrink-0 md:size-24" role="img" aria-label={`${done} / ${all}`} data-testid="count-ring">
      <circle cx="46" cy="46" r="38" fill="none" strokeWidth="9" className="stroke-muted" />
      <circle cx="46" cy="46" r="38" fill="none" strokeWidth="9" strokeLinecap="round" transform="rotate(-90 46 46)" className={cn("transition-[stroke-dashoffset]", done === all && all > 0 ? "stroke-emerald-600" : "stroke-primary")} strokeDasharray={length} strokeDashoffset={length * (1 - (all ? done / all : 0))} opacity={done ? 1 : 0} />
      <text x="46" y="52" textAnchor="middle" className="fill-foreground text-[1.05rem] font-extrabold tabular-nums">{done}/{all}</text>
    </svg>
  )
}

/** What the books say of the warehouse at the moment the count began. */
function useShelf(work: DocumentWork) {
  const { base, form } = work
  const problemText = useErpProblem()
  const [items, setItems] = useState<ShelfItem[] | null>(null)
  const [failed, setFailed] = useState("")
  const { legalEntityId = "", warehouseId = "", date = "" } = form ?? {}
  useEffect(() => {
    if (!legalEntityId || !warehouseId || !date) return
    let live = true
    warehouseRequest<{ lines: { itemId: string; itemName: string; unit: string; quantity: string; account?: string }[] }>(`${base}/fill?${new URLSearchParams({ organization: legalEntityId, warehouse: warehouseId, at: date }).toString()}`)
      .then(({ lines }) => { if (live) { setItems(lines.map((line) => ({ id: line.itemId, name: line.itemName, unit: line.unit, accounted: line.quantity, account: line.account ?? "" }))); setFailed("") } })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [base, date, legalEntityId, problemText, warehouseId])
  return { items, failed }
}

/** Goods found on the shelf that the books do not have there: searched among all of them. */
function useOthers(work: DocumentWork, search: string, known: ReadonlySet<string>) {
  const { base, form } = work
  const [found, setFound] = useState<{ search: string; items: ShelfItem[] } | null>(null)
  const { legalEntityId = "", warehouseId = "", date = "" } = form ?? {}
  useEffect(() => {
    if (search.length < 2 || !legalEntityId || !warehouseId) return
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<StepItems>(`${base}/goods?${new URLSearchParams({ organization: legalEntityId, warehouse: warehouseId, at: date, search }).toString()}`)
        .then(({ items }) => { if (live) setFound({ search, items: items.map((one) => ({ id: one.id, name: one.name, unit: one.unit, accounted: one.stock })) }) })
        .catch(() => { if (live) setFound({ search, items: [] }) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [base, date, legalEntityId, search, warehouseId])
  return found && found.search === search ? found.items.filter((one) => !known.has(one.id)).slice(0, 6) : []
}

type View = "todo" | "different" | "all"

function Shelf({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.count")
  const router = useRouter()
  const { card, form, busy, failed, posted, countItems, write, keep } = work
  const { items, failed: notRead } = useShelf(work)
  const [view, setView] = useState<View>("todo")
  const [search, setSearch] = useState("")
  const [most, setMost] = useState(SHOWN)
  /** Counted since this view was opened: they stay in their places, so that nothing moves under the finger. */
  const [here, setHere] = useState<ReadonlySet<string>>(new Set())
  const [sure, setSure] = useState(false)
  /** The goods whose number could not be read when the count was to be put away. */
  const [unread, setUnread] = useState("")

  const rows = useMemo<ShelfRow[]>(() => {
    const typed = form?.lines ?? []
    const same = (line: { itemId: string; account: string }, one: ShelfItem) => line.itemId === one.id && (!one.account || !line.account || line.account === one.account)
    const extra: ShelfItem[] = typed.filter((line) => line.itemId && !(items ?? []).some((one) => same(line, one))).map((line) => ({ id: line.itemId, name: line.itemName, unit: line.unit, accounted: line.accounted || "0.000", account: line.account }))
    return [...extra, ...(items ?? [])].map((one) => {
      const line = typed.find((each) => same(each, one))
      const accounted = line?.accounted || one.accounted
      const number = line ? readNumber(line.quantity) : null
      return { ...one, accounted, quantity: line ? line.quantity : null, deviation: number !== null && !number.startsWith("-") ? deviationOf(number, accounted) : null }
    })
  }, [form?.lines, items])
  const counted = rows.filter((row) => row.deviation !== null)
  const waiting = rows.length - counted.length
  const less = counted.filter((row) => row.deviation!.startsWith("-") && /[1-9]/.test(row.deviation!)).length
  const more = counted.filter((row) => !row.deviation!.startsWith("-") && /[1-9]/.test(row.deviation!)).length
  const words = foldForSearch(search.trim())
  const known = useMemo(() => new Set(rows.map((row) => row.id)), [rows])
  /** The items that stand on two accounts: their cards name them. */
  const twice = useMemo(() => new Set(rows.map((row) => row.id).filter((id, index, all) => all.indexOf(id) !== index)), [rows])
  const others = useOthers(work, search.trim(), known)

  const open = (next: View) => { setView(next); setHere(new Set()); setMost(SHOWN) }
  const count = (row: ShelfItem, quantity: string | null) => {
    setHere((before) => new Set(before).add(keyOf(row)))
    countItems([{ ...row, quantity }])
  }
  /** A box in the hand, read by its code: one more of it is counted (card 047e, rule B-614). */
  const scan = useDocumentScan(work, { add: (item, times) => {
    const row = rows.find((one) => one.id === item.id)
    count(row ?? { id: item.id, name: item.name, unit: item.unit, accounted: item.stock }, oneMore(row?.quantity, times))
  } })
  const inView = rows.filter((row) => (words ? foldForSearch(row.name).includes(words)
    : view === "all" ? true : view === "different" ? row.deviation !== null && /[1-9]/.test(row.deviation) : row.deviation === null || here.has(keyOf(row))))

  // The draft is kept while the count goes on, when the page is put away, and when it is left.
  const typed = (form?.lines ?? []).map((line) => `${line.itemId}:${line.account}:${line.quantity}`).join("|")
  const last = useRef(typed)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draft = card?.state === "draft"
  const keepNow = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (!draft || last.current === typed) return true
    const kept = await keep()
    if (kept) last.current = typed
    return kept
  }, [draft, keep, typed])
  const latest = useRef(keepNow)
  useEffect(() => { latest.current = keepNow }, [keepNow])
  useEffect(() => {
    if (draft && last.current !== typed && !timer.current) timer.current = setTimeout(() => { timer.current = null; void latest.current() }, KEEP_EVERY)
  }, [draft, typed])
  useEffect(() => {
    const away = () => { if (document.visibilityState === "hidden") void latest.current() }
    document.addEventListener("visibilitychange", away)
    return () => { document.removeEventListener("visibilitychange", away); void latest.current() }
  }, [])

  if (!form) return null
  const readable = () => {
    const wrong = rows.find((row) => row.quantity !== null && row.deviation === null)
    setUnread(wrong?.name ?? "")
    if (wrong) { setSearch(""); open("todo"); setHere(new Set()) }
    return !wrong
  }
  const later = async () => { if (readable() && (await keepNow())) router.push("/warehouse") }
  const finish = async () => {
    if (!readable()) return
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    // Told before the answer comes: the page leaves this screen the moment the count is written.
    const before = last.current
    last.current = typed
    if (!(await write("post"))) last.current = before
  }
  const chip = (one: View, amount: number) => <Pill on={!words && view === one} onPress={() => { setSearch(""); open(one) }} testId={`count-view-${one}`}>{t(`views.${one}`)} · {amount}</Pill>
  return (
    <div className="@container space-y-4" data-testid="count-shelf">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-x-5 gap-y-3")}>
        <Ring done={counted.length} all={rows.length} />
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="text-2xl font-extrabold leading-tight md:text-3xl">{t("title")}</h1>
          <p className="text-muted-foreground">{[card?.warehouseName, form.responsible && t("counts", { name: form.responsible })].filter(Boolean).join(" · ")}. {t("hint")}</p>
        </div>
        {waiting > 0 && counted.length > 0 && !sure && <Button variant="outline" className="min-h-11" onClick={() => setSure(true)} data-testid="count-rest">{t("rest")}</Button>}
        {sure && waiting > 0 && (
          <div className="flex w-full flex-wrap items-center gap-2.5 rounded-2xl bg-primary/8 p-3.5" data-testid="count-rest-sure">
            <p className="min-w-0 flex-1 basis-56 font-semibold">{t("restSure", { count: waiting })}</p>
            <Button className="min-h-11" onClick={() => { countItems(rows.filter((row) => row.deviation === null).map((row) => ({ ...row, quantity: plainQuantity(row.accounted) }))); setSure(false); open("all") }} data-testid="count-rest-yes">{t("restYes")}</Button>
            <Button variant="ghost" className="min-h-11" onClick={() => setSure(false)}>{t("restNo")}</Button>
          </div>
        )}
      </section>
      {(failed || notRead) && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="document-failed">{failed || notRead}</p>}

      {scan.listening && <section className={cn(BLOCK, "pb-1 md:pb-2")}><ScanStrip work={work} scan={scan} held={(itemId) => plainQuantity(readNumber(rows.find((row) => row.id === itemId)?.quantity ?? "") ?? "0")} /></section>}

      <div className="flex flex-wrap items-center gap-2 max-sm:gap-1.5">
        {chip("todo", waiting)}{chip("different", less + more)}{chip("all", rows.length)}
        <div className="relative ml-auto min-w-0 flex-1 basis-56 max-sm:order-first max-sm:basis-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(event) => { setSearch(event.target.value); setMost(SHOWN) }} placeholder={t("find")} aria-label={t("find")} className="h-11 rounded-full bg-card pl-10 text-base" data-testid="count-search" autoComplete="off" />
        </div>
      </div>

      {!words && <p className="px-1 text-sm text-muted-foreground" data-testid="count-not-listed">{t("notListed")}</p>}
      {!items && !notRead ? <div className="flex justify-center py-12"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("find")} /></div> : (
        <>
          <div className="grid gap-3 @[34rem]:grid-cols-2 @[60rem]:grid-cols-3" data-testid="count-cards">
            {inView.slice(0, most).map((row) => <ShelfCard key={keyOf(row)} row={row} account={twice.has(row.id) ? row.account ?? "" : ""} onCount={(quantity) => count(row, quantity)} />)}
          </div>
          {inView.length > most && <Button variant="outline" className="min-h-11 w-full bg-card" onClick={() => setMost((before) => before + SHOWN)} data-testid="count-more">{t("showMore", { count: inView.length - most })}</Button>}
          {!words && view === "todo" && waiting > 0 && inView.every((row) => row.deviation !== null) && <Button variant="outline" className="min-h-11 w-full bg-card" onClick={() => open("todo")} data-testid="count-next">{t("next", { count: waiting })}</Button>}
          {!inView.length && (words ? !others.length : true) && (
            <p className="rounded-2xl bg-card p-6 text-center text-muted-foreground" data-testid="count-nothing">{t(words ? "notFound" : !rows.length ? "emptyShelf" : view === "different" ? "noDifference" : "allCounted")}</p>
          )}
          {others.length > 0 && (
            <Block title={t("others")} testId="count-others" className="@container">
              <div className="grid gap-2 @[34rem]:grid-cols-2">
                {others.map((one) => (
                  <button key={one.id} type="button" onClick={() => { count(one, "1") }} className="flex min-h-14 items-center gap-3 rounded-2xl bg-muted/60 p-2.5 text-left hover:bg-primary/8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`count-other-${one.id}`}>
                    <Badge name={one.name} size="sm" /><span className="min-w-0 flex-1 break-words font-semibold leading-snug">{one.name}</span><Plus className="size-5 shrink-0 text-primary" aria-hidden />
                  </button>
                ))}
              </div>
            </Block>
          )}
        </>
      )}

      <section className={cn(BLOCK, "sticky bottom-3 z-10 flex flex-wrap items-center gap-x-4 gap-y-2.5 shadow-lg max-sm:bottom-1.5 max-sm:gap-x-2 max-sm:p-3")} data-testid="count-foot">
        <p className="min-w-0 flex-1 basis-48 font-semibold max-sm:basis-full max-sm:text-sm" data-testid="count-said">
          {waiting > 0 || !rows.length ? t("left", { count: waiting }) : t("complete", { same: counted.length - less - more, less, more })}
          {unread ? <span className="block text-sm text-destructive" role="alert" data-testid="count-unread">{t("fixNumber", { name: unread })}</span> : <span className="block text-sm font-normal text-muted-foreground max-sm:hidden">{t(posted ? "corrects" : waiting > 0 && counted.length > 0 ? "partMeans" : "keeps")}</span>}
        </p>
        {rows.length > 0 && (waiting === 0
          ? <Button className={MAIN} onClick={() => void finish()} disabled={busy} data-testid="count-finish">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {t("finish")}</Button>
          : counted.length > 0 && <Button variant="outline" className="min-h-12 px-5 max-sm:grow max-sm:px-2.5 max-sm:text-[0.82rem]" onClick={() => void finish()} disabled={busy} title={t("finishPartHint", { count: waiting })} data-testid="count-finish-part">{t("finishPart")}</Button>)}
        {!posted && <Button variant="ghost" className="min-h-12 px-5 text-orange-800 max-sm:px-2.5 max-sm:text-[0.82rem] dark:text-orange-300" onClick={() => void later()} disabled={busy} data-testid="count-later">{t("later")}</Button>}
      </section>
    </div>
  )
}

/** «2 çatmır», «1 artıq», «düz gəlir». */
function Difference({ deviation, unit }: { deviation: string; unit: string }) {
  const t = useTranslations("erpWork.count")
  if (!/[1-9]/.test(deviation)) return <Tag tone="good">{t("same")}</Tag>
  const short = deviation.startsWith("-")
  return <Tag tone="hot">{t(short ? "short" : "over", { amount: plainQuantity(short ? deviation.slice(1) : deviation), unit })}</Tag>
}

function ShelfCard({ row, account, onCount }: { row: ShelfRow; /** Named when the item stands on two. */ account: string; onCount: (quantity: string | null) => void }) {
  const t = useTranslations("erpWork.count")
  const words = useTranslations("erpDocuments")
  const done = row.deviation !== null
  const differs = done && /[1-9]/.test(row.deviation!)
  const wrong = row.quantity !== null && row.quantity.trim() !== "" && !done
  // A shelf cannot hold less than nothing, whatever the books say.
  const booked = toUnits(row.accounted, SCALE.quantity) < 0n ? "0" : row.accounted
  const said = plainQuantity(booked)
  return (
    <article className={cn("flex flex-col gap-3 rounded-2xl border-2 border-transparent bg-card p-4 shadow-sm", done && (differs ? "border-primary/60" : "border-emerald-600/40"))} data-testid={`shelf-${row.id}`} data-counted={done}>
      <div className="flex items-center gap-3">
        <Badge name={row.name || "?"} size="sm" />
        <div className="min-w-0"><h2 className="break-words font-bold leading-snug">{row.name}</h2><p className="text-sm text-muted-foreground">{t("booked", { amount: plainQuantity(row.accounted), unit: row.unit })}{account && ` · ${t("account", { code: account })}`}</p></div>
      </div>
      <Quantity wide value={row.quantity ?? ""} from={booked} label={`${t("onShelf")}: ${row.name}`} invalid={wrong} onChange={(quantity) => onCount(quantity)} onLeave={() => { if (row.quantity !== null && !row.quantity.trim()) onCount(null) }} testId={`shelf-quantity-${row.id}`} />
      {wrong && <FieldProblem text={words("problems.quantity")} testId={`problem-shelf-${row.id}`} />}
      {done ? (
        <div className="flex min-h-11 items-center justify-between gap-2"><Difference deviation={row.deviation!} unit={row.unit} /><Button variant="ghost" size="sm" className="min-h-10 text-orange-800 dark:text-orange-300" onClick={() => onCount(null)} data-testid={`shelf-again-${row.id}`}>{t("again")}</Button></div>
      ) : (
        <Button variant="outline" className="min-h-11 w-full font-semibold" onClick={() => onCount(said)} data-testid={`shelf-same-${row.id}`}>{t("sameIs", { amount: said })}</Button>
      )}
    </article>
  )
}

/** The goods of a written count: what differs first, what was counted beside what the books said. */
export function CountedGoods({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.count")
  const { card } = work
  if (!card) return null
  const rows = card.lines.map((line) => ({ line, deviation: deviationOf(line.quantity, line.accounted ?? "0") }))
  const ordered = [...rows].sort((a, b) => Number(/[1-9]/.test(b.deviation)) - Number(/[1-9]/.test(a.deviation)))
  return (
    <ul className="divide-y" data-testid="document-goods">
      {ordered.map(({ line, deviation }) => (
        <li key={line.lineNo} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2.5 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto_7rem]">
          <Badge name={line.itemName || "?"} size="sm" />
          <span className="min-w-0"><span className="block break-words font-semibold leading-snug">{line.itemName}</span><span className="block text-sm text-muted-foreground">{t("booked", { amount: plainQuantity(line.accounted ?? "0"), unit: line.unit })}</span></span>
          <b className="whitespace-nowrap text-lg tabular-nums">{plainQuantity(line.quantity)} {line.unit}</b>
          <span className="flex max-sm:col-start-2 max-sm:col-end-4 sm:justify-end"><Difference deviation={deviation} unit="" /></span>
        </li>
      ))}
      {!card.lines.length && <li className="py-3 text-muted-foreground">{t("emptyShelf")}</li>}
    </ul>
  )
}

/** «Fərqi bağlayaq»: a posted count changes nothing by itself; the shortage is written off, the surplus written in, each once. */
export function CountDifference({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.count")
  const { card, commands, busy, basedOn } = work
  const [linked, setLinked] = useState<LinkedDocument[] | null>(null)
  const id = card?.id ?? ""
  useEffect(() => {
    if (!id) return
    let live = true
    warehouseRequest<{ linked: LinkedDocument[] }>(`/documents/stocktaking/${id}/linked`).then((answer) => { if (live) setLinked(answer.linked) }).catch(() => { if (live) setLinked([]) })
    return () => { live = false }
  }, [id])
  if (!card) return null
  const rows = card.lines.map((line) => ({ line, deviation: deviationOf(line.quantity, line.accounted ?? "0") })).filter((row) => /[1-9]/.test(row.deviation))
  const sides = [
    { kind: "writeoff" as const, picture: "writeoff", rows: rows.filter((row) => row.deviation.startsWith("-")) },
    { kind: "surplus" as const, picture: "surplus", rows: rows.filter((row) => !row.deviation.startsWith("-")) },
  ].filter((side) => side.rows.length)
  const closed = sides.every((side) => linked?.some((one) => one.kind === side.kind && one.state === "posted"))
  if (!sides.length) return <Block title={t("noDifference")} testId="count-difference"><p className="text-muted-foreground">{t("noDifferenceText")}</p></Block>
  return (
    <Block title={t(closed ? "closedTitle" : "close")} testId="count-difference">
      <p className="-mt-2 mb-3.5 text-[1.05rem] leading-snug" data-testid="count-difference-text">{t(closed ? "closedText" : "closeText")}</p>
      <ul className="grid gap-2">
        {sides.map((side) => {
          const made = linked?.find((one) => one.kind === side.kind && one.state !== "marked")
          const said = side.rows.slice(0, 4).map(({ line, deviation }) => `${line.itemName}, ${plainQuantity(deviation.replace("-", ""))} ${line.unit}`).join(" · ")
          return (
            <li key={side.kind} className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-3.5 rounded-2xl p-3 max-sm:grid-cols-[2.75rem_minmax(0,1fr)]", made?.state === "posted" ? "bg-muted/60" : "bg-primary/8")} data-testid={`close-${side.kind}`}>
              <Picture name={side.picture} size="sm" />
              <span className="min-w-0"><b className="block break-words leading-snug">{t(side.kind === "writeoff" ? "missing" : "extra")}: {said}{side.rows.length > 4 ? ` ${t("andMore", { count: side.rows.length - 4 })}` : ""}</b>
                <span className="block text-sm leading-snug text-muted-foreground">{made ? t(made.state === "posted" ? "closed" : "begun", { number: made.number }) : t(`${side.kind}Text`)}</span></span>
              {made
                ? <Button asChild variant={made.state === "posted" ? "outline" : "default"} className="min-h-11 max-sm:col-span-full"><Link href={`${DOCUMENT_PAGES[side.kind]}/${made.id}`}>{t(made.state === "posted" ? "look" : "continue")}</Link></Button>
                : commands.includes("basedOn") && <Button className="min-h-11 max-sm:col-span-full" onClick={() => void basedOn(side.kind)} disabled={busy || !linked} data-testid={`make-${side.kind}`}>{t(side.kind)}</Button>}
            </li>
          )
        })}
      </ul>
    </Block>
  )
}

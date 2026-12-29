"use client"

/**
 * «Qalıqlar» as the warehouse sees it (the owner's mock-up docs/mockups/erp-ux): a card for each item with what every
 * warehouse holds, and the story of the one pressed — what brought it, what took it, what to do with it now. The report
 * of the program «Остатки товаров» on any day, with its print and file, is the other look of the same page.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Search } from "lucide-react"
import { KeptOfItem } from "@/components/erp/kept-of-item"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { StockReportPage } from "@/components/erp/stock-reports"
import { Badge, BLOCK, LookSwitch, Pill, PlacesBar, PlacesLegend, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { BOOK_PAGES, DOCUMENT_PAGES } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { plainQuantity, type ItemStory, type StockShelf, type StockView } from "@/lib/erp/warehouse-work"
import { useMayWriteKind } from "@/components/erp/use-may-write"
import { cn } from "@/lib/utils"

export function StockPage({ filter }: { /** «Организация:» (rule A-04), in both looks. */ filter?: ReactNode }) {
  const [look, setLook] = useLook()
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  if (look === "sheet") return <StockReportPage report="stock" filter={filter} looks={looks} />
  return <StockCards filter={filter} looks={looks} onSheet={() => setLook("sheet")} ready={look !== null} />
}

const below = (quantity: string) => quantity.startsWith("-")

function StockCards({ filter, looks, onSheet, ready }: { filter?: ReactNode; looks: ReactNode; onSheet: () => void; ready: boolean }) {
  const mayWriteKind = useMayWriteKind()
  const t = useTranslations("erpWork.stock")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const params = useSearchParams()
  const wanted = params.get("item") ?? ""
  const [view, setView] = useState<StockView>("there")
  const [folder, setFolder] = useState("")
  const [place, setPlace] = useState(() => params.get("warehouse") ?? "")
  const [search, setSearch] = useState("")
  const [data, setData] = useState<StockShelf | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [chosen, setChosen] = useState(wanted)
  const query = useCallback((skip = 0) => new URLSearchParams({ view, ...(folder ? { folder } : {}), ...(place ? { warehouse: place } : {}), ...(search.trim() ? { search: search.trim() } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(skip ? { skip: String(skip) } : {}) }).toString(), [folder, organization, place, search, view])
  useEffect(() => {
    if (!ready) return
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<StockShelf>(`/stock/list?${query()}`).then((answer) => { if (live) { setData(answer); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [problemText, query, ready, search])
  const more = async () => {
    if (!data) return
    setBusy(true)
    try {
      const next = await warehouseRequest<StockShelf>(`/stock/list?${query(data.items.length)}`)
      setData({ ...next, items: [...data.items, ...next.items.filter((one) => !data.items.some((had) => had.id === one.id))] })
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const guide = useScreenGuide("stock")
  const open = chosen || data?.items[0]?.id || ""
  const { story, failed: untold } = useStory(open, place, organization)
  const choose = (next: { view?: StockView; folder?: string }) => { setView(next.view ?? "there"); setFolder(next.folder ?? ""); setChosen("") }
  const nameOf = (id: string) => data?.warehouses.find((one) => one.id === id)?.name ?? ""
  /** A warehouse keeps its colour on every card: the bar stands in the order of the warehouses, an empty one takes no room. */
  const placesOf = (places: readonly { warehouseId: string; quantity: string }[]) => (data?.warehouses ?? []).map((one) => ({ id: one.id, name: one.name, quantity: places.find((held) => held.warehouseId === one.id)?.quantity ?? "0" }))
  const told = story && <Story story={story} mayWrite={data?.mayWrite === true} place={place} placesOf={placesOf} nameOf={nameOf} organization={organization} />
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="stock-cards-page">
      <div className="flex items-center justify-between gap-3">
        <Link href="/warehouse" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("panel")}</Link>
        {looks}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1><GuideButton guide={guide} /></div>
        <Button variant="outline" className="min-h-11 bg-card" onClick={onSheet} data-testid="stock-print">{t("print")}</Button>
      </div>
      <GuidePanel guide={guide} />
      <section className={cn(BLOCK, "space-y-3 max-sm:p-3.5")}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-0 flex-1 basis-64">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(event) => { setSearch(event.target.value); setChosen("") }} placeholder={t("find")} aria-label={t("find")} className="h-12 rounded-xl pl-12 text-base" data-testid="stock-search" autoComplete="off" />
          </div>
          {filter}
        </div>
        {data && data.warehouses.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("place")} data-testid="stock-places">
            <Pill on={!place} onPress={() => { setPlace(""); setChosen("") }}>{t("everywhere")}</Pill>
            {data.warehouses.map((one) => <Pill key={one.id} on={place === one.id} onPress={() => { setPlace(one.id); setChosen("") }} testId={`stock-place-${one.id}`}>{one.name}</Pill>)}
          </div>
        )}
        {data && (
          <div className="flex flex-wrap gap-2 border-t pt-3" role="group" aria-label={t("kinds")} data-testid="stock-views">
            <Pill on={view === "there" && !folder} onPress={() => choose({})} testId="stock-all">{t("all")} · {data.counts.there}</Pill>
            {(view === "there" ? data.folders : []).map((one) => <Pill key={one.id} on={folder === one.id} onPress={() => choose({ folder: one.id })} testId={`stock-folder-${one.id}`}>{one.name} · {one.count}</Pill>)}
            {(data.counts.negative > 0 || view === "negative") && <Pill on={view === "negative"} onPress={() => choose({ view: "negative" })} testId="stock-negative">{t("negative")} · {data.counts.negative}</Pill>}
            {(data.counts.gone > 0 || view === "gone") && <Pill on={view === "gone"} onPress={() => choose({ view: "gone" })} testId="stock-gone">{t("gone")} · {data.counts.gone}</Pill>}
          </div>
        )}
      </section>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="stock-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div> : (
        <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="min-w-0 space-y-3">
            <div className="grid grid-flow-row-dense gap-3 @[38rem]:grid-cols-2" data-testid="stock-cards">
              {data.items.map((one) => (
                <div key={one.id} className={cn("min-w-0", chosen === one.id && "contents")}>
                  <button type="button" aria-pressed={open === one.id} onClick={() => setChosen((before) => (before === one.id ? "" : one.id))} data-testid={`stock-${one.id}`}
                    className={cn("flex h-full w-full flex-col gap-2.5 rounded-2xl border-2 border-transparent bg-card p-4 text-left shadow-sm transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen === one.id ? "border-primary hover:border-primary" : open === one.id && "@[60rem]:border-primary @[60rem]:hover:border-primary")}>
                    <span className="flex items-center gap-3"><Badge name={one.name || "?"} size="sm" /><span className="min-w-0 flex-1 break-words font-bold leading-snug">{one.name}</span>{one.places.some((held) => below(held.quantity)) && <Tag tone="bad">{t("below")}</Tag>}</span>
                    <span className="flex items-baseline gap-1.5"><b className={cn("text-2xl font-extrabold leading-none tabular-nums", below(one.total) && "text-destructive")}>{plainQuantity(one.total)}</b><span className="text-muted-foreground">{one.unit}</span></span>
                    <PlacesBar places={placesOf(one.places).map((held) => ({ id: held.id, amount: Number(held.quantity) }))} />
                    {!place && <PlacesLegend places={placesOf(one.places).slice(0, 5).map((held) => ({ id: held.id, name: held.name, text: plainQuantity(held.quantity) }))} />}
                  </button>
                  {/* On a narrow screen the story opens under its own card. */}
                  {chosen === one.id && <div className="col-span-full @[60rem]:hidden">{told || (!untold && <Loader2 className="mx-auto my-4 size-5 animate-spin text-muted-foreground" aria-hidden />)}</div>}
                </div>
              ))}
            </div>
            {!data.items.length && (
              <div className="rounded-2xl bg-card p-8 text-center" data-testid="stock-empty">
                <p className="font-semibold">{t(search.trim() ? "notFound" : view === "there" ? "empty" : "emptyView")}</p>
                {!search.trim() && view === "there" && data.mayWrite && mayWriteKind("receipt") && <Button asChild className="mt-4 min-h-11"><Link href="/warehouse/receipts/new">{t("receive")}</Link></Button>}
              </div>
            )}
            {data.more && <Button variant="outline" className="min-h-11 w-full bg-card" onClick={() => void more()} disabled={busy} data-testid="stock-more">{t("more")}</Button>}
          </div>
          <aside className="sticky top-4 hidden min-w-0 @[60rem]:block" data-testid="stock-story">
            {untold && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert">{untold}</p>}
            {told}
          </aside>
        </div>
      )}
    </div>
  )
}

function useStory(id: string, place: string, organization: string) {
  const problemText = useErpProblem()
  const [told, setTold] = useState<{ key: string; story: ItemStory } | null>(null)
  const [failed, setFailed] = useState("")
  const key = [id, place, organization].join("|")
  useEffect(() => {
    if (!id) return
    let live = true
    const query = new URLSearchParams({ ...(place ? { warehouse: place } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString()
    warehouseRequest<{ item: ItemStory }>(`/stock/items/${encodeURIComponent(id)}${query ? `?${query}` : ""}`)
      .then(({ item }) => { if (live) { setTold({ key: [id, place, organization].join("|"), story: item }); setFailed("") } })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, organization, place, problemText])
  return { story: told?.key === key ? told.story : null, failed: id ? failed : "" }
}

function Story({ story, mayWrite, place, placesOf, nameOf, organization }: {
  story: ItemStory; mayWrite: boolean; place: string; organization: string
  placesOf: (places: ItemStory["places"]) => { id: string; name: string; quantity: string }[]; nameOf: (id: string) => string
}) {
  const mayWriteKind = useMayWriteKind()
  const t = useTranslations("erpWork.stock")
  const { moment } = useDays()
  const problemText = useErpProblem()
  const [older, setOlder] = useState<{ of: string; moves: ItemStory["moves"]; more: boolean }>({ of: "", moves: [], more: true })
  const [failed, setFailed] = useState("")
  const added = older.of === story.id ? older : { of: story.id, moves: [], more: story.more }
  const moves = [...story.moves, ...added.moves]
  const more = async () => {
    try {
      const { item } = await warehouseRequest<{ item: ItemStory }>(`/stock/items/${encodeURIComponent(story.id)}?${new URLSearchParams({ skip: String(moves.length), ...(place ? { warehouse: place } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString()}`)
      setOlder({ of: story.id, moves: [...added.moves, ...item.moves], more: item.more })
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  const price = (text: string) => `${formatFigure(text, SCALE.price)} ₼`
  const facts = [story.article, story.purchasePrice && t("bought", { price: price(story.purchasePrice) }), story.salePrice && t("sold", { price: price(story.salePrice) })].filter(Boolean)
  const held = placesOf(story.places)
  return (
    <section className={cn(BLOCK, "space-y-4")} data-testid="item-story">
      <div className="flex items-center gap-3">
        <Badge name={story.name || "?"} />
        <div className="min-w-0"><h2 className="break-words text-xl font-extrabold leading-snug"><Link href={`/warehouse/nomenclature/${story.id}`} className="hover:underline">{story.name}</Link></h2>
          {facts.length > 0 && <p className="flex flex-wrap gap-x-2.5 text-sm text-muted-foreground" data-testid="story-prices">{facts.map((one) => <span key={one} className="whitespace-nowrap">{one}</span>)}</p>}</div>
      </div>
      <div className="space-y-1.5"><PlacesBar places={held.map((one) => ({ id: one.id, amount: Number(one.quantity) }))} /><PlacesLegend places={held.map((one) => ({ id: one.id, name: one.name, text: `${plainQuantity(one.quantity)} ${story.unit}` }))} /></div>
      {mayWrite && (
        <div className="flex flex-wrap gap-2" data-testid="story-jobs">
          {(["receipt", "sale", "transfer"] as const).filter(mayWriteKind).map((kind, index) => <Button key={kind} asChild variant={index ? "outline" : "default"} className="min-h-10 max-sm:px-3.5"><Link href={`${DOCUMENT_PAGES[kind]}/new?item=${encodeURIComponent(story.id)}`}>{t(`do.${kind}`)}</Link></Button>)}
        </div>
      )}
      <KeptOfItem itemId={story.id} places={story.places} unit={story.unit} />
      <div>
        <h3 className="mb-2 font-bold">{t("story")}</h3>
        {!moves.length && <p className="text-sm text-muted-foreground">{t("noMoves")}</p>}
        <ol className="space-y-0" data-testid="story-moves">
          {moves.map((one, index) => {
            const stays = !/[1-9]/.test(one.change)
            const went = below(one.change)
            return (
              <li key={one.documentId} className="grid grid-cols-[1rem_minmax(0,1fr)_auto] gap-x-3" data-move={one.documentId}>
                <span className="flex flex-col items-center" aria-hidden><span className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", stays ? "bg-[#3f9fe0]" : went ? "bg-primary" : "bg-emerald-600")} />{index < moves.length - 1 && <span className="w-px flex-1 bg-border" />}</span>
                <Link href={`${BOOK_PAGES[one.kind]}/${one.documentId}`} className="group min-w-0 pb-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="block break-words font-semibold leading-snug group-hover:text-orange-800 dark:group-hover:text-orange-300">{one.counterpartyName ? t(`moves.${one.kind}`, { party: one.counterpartyName }) : t(`movesPlain.${one.kind}`)}</span>
                  <span className="block text-sm text-muted-foreground">{moment(one.date)}{one.kind === "transfer" ? ` · ${one.warehouseName} → ${one.toWarehouseName}` : one.warehouseName && !place ? ` · ${one.warehouseName}` : ""}</span>
                </Link>
                <b className={cn("whitespace-nowrap tabular-nums", stays ? "text-muted-foreground" : went ? "text-orange-800 dark:text-orange-300" : "text-emerald-700 dark:text-emerald-300")}>{stays ? plainQuantity(one.moved) : went ? `−${plainQuantity(one.change.slice(1))}` : `+${plainQuantity(one.change)}`}</b>
              </li>
            )
          })}
        </ol>
        {failed && <p className="text-sm text-destructive" role="alert">{failed}</p>}
        {added.more && moves.length > 0 && <Button variant="outline" size="sm" className="min-h-10 w-full" onClick={() => void more()} data-testid="story-more">{t("older")}</Button>}
        {place && <p className="mt-3 text-sm text-muted-foreground">{t("onlyPlace", { place: nameOf(place) })}</p>}
      </div>
    </section>
  )
}

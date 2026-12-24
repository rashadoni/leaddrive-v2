"use client"

/**
 * «Anbarlar» and «Şirkətlər» as cards (the owner's mock-up docs/mockups/erp-ux): who is in charge and what lies there,
 * who sells to us and who buys from us — each with what to do next. The lists of the program, with their folders and
 * columns, are the other look of the same pages.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Plus, Search, Star } from "lucide-react"
import { CounterpartiesList } from "@/components/erp/counterparties"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { WarehousesList } from "@/components/erp/warehouses"
import { Badge, BLOCK, LookSwitch, Picture, Pill, PLACE_COLOURS, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Hint } from "@/components/hint"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { PartnerCard, PartnerCards, PartnerView, PlaceCard, PlaceCards } from "@/lib/erp/directory-cards"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { WAREHOUSE_LIMITS } from "@/lib/erp/warehouses"
import { useMayWriteKind } from "@/components/erp/use-may-write"
import { cn } from "@/lib/utils"

const PAGES = { places: "/warehouse/warehouses", partners: "/warehouse/counterparties" } as const
type Page = keyof typeof PAGES

/** The page in the look the person works in: cards, or the program's list. */
function TwoLooks({ page, cards, list }: { page: Page; cards: ReactNode; list: ReactNode }) {
  const t = useTranslations("erpWork.directories")
  const [look, setLook] = useLook()
  const guide = useScreenGuide(page)
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  if (look === "sheet") return <><div className="flex justify-end px-4 pt-4 md:px-6">{looks}</div>{list}</>
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid={`cards-${page}`}>
      <div className="flex items-center justify-between gap-3">
        <Link href="/warehouse" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("panel")}</Link>
        {looks}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-3xl font-extrabold leading-tight">{t(`${page}.title`)}</h1><GuideButton guide={guide} /></div>
        <nav className="inline-flex gap-1 rounded-full border bg-card p-1" aria-label={t("which")}>
          {(Object.keys(PAGES) as Page[]).map((one) => (
            <Link key={one} href={PAGES[one]} aria-current={one === page ? "page" : undefined} className={cn("inline-flex min-h-9 items-center rounded-full px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one === page ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "text-muted-foreground hover:text-foreground")}>{t(`${one}.title`)}</Link>
          ))}
        </nav>
      </div>
      <GuidePanel guide={guide} />
      {look && cards}
    </div>
  )
}
export const PlacesPage = () => <TwoLooks page="places" cards={<Places />} list={<WarehousesList />} />
export const PartnersPage = () => <TwoLooks page="partners" cards={<Partners />} list={<CounterpartiesList />} />

const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="cards-failed">{text}</p> : null)
const Waiting = ({ label }: { label: string }) => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={label} /></div>
/** The last card of the grid, a new one: beside an odd one, or a whole row of its own — never half a row empty. */
const NewCard = ({ href, title, text, picture, testId, row }: { href: string; title: string; text: string; picture: string; testId: string; row: boolean }) => (
  <Link href={href} className={cn("flex items-center justify-center gap-x-4 gap-y-2.5 self-stretch rounded-2xl border-2 border-dashed p-5 transition-colors hover:border-primary/60 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", row ? "@[52rem]:col-span-2" : "@[52rem]:flex-col @[52rem]:text-center")} data-testid={testId}>
    <Picture name={picture} /><span><span className="flex items-center gap-1.5 text-lg font-bold"><Plus className="size-5 shrink-0 text-primary" aria-hidden /> {title}</span><span className="block text-sm text-muted-foreground">{text}</span></span>
  </Link>
)

function Places() {
  const t = useTranslations("erpWork.directories")
  const problemText = useErpProblem()
  const [data, setData] = useState<PlaceCards | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(() => warehouseRequest<PlaceCards>("/places").then((answer) => { setData(answer); setFailed("") }).catch((error) => setFailed(problemText(error))), [problemText])
  useEffect(() => { void load() }, [load])
  const makeMine = async (id: string) => {
    try {
      await warehouseRequest(`/warehouses/${id}/main`, { method: "POST" })
      await load()
    } catch (error) {
      setFailed(problemText(error))
    }
  }
  return (
    <>
      <Failed text={failed} />
      {!data ? !failed && <Waiting label={t("places.title")} /> : (
        <div className="grid items-start gap-4 @[52rem]:grid-cols-2" data-testid="place-cards">
          {data.places.map((one) => <Place key={one.id} one={one} mine={one.id === data.mainId} mayWrite={data.mayWrite} onMine={() => void makeMine(one.id)} onChanged={() => void load()} />)}
          {data.mayWrite && <NewCard href="/warehouse/warehouses/new" title={t("places.new")} text={t("places.newText")} picture="stock" testId="place-new" row={data.places.length % 2 === 0} />}
        </div>
      )}
    </>
  )
}

function Place({ one, mine, mayWrite, onMine, onChanged }: { one: PlaceCard; mine: boolean; mayWrite: boolean; onMine: () => void; onChanged: () => void }) {
  const mayWriteKind = useMayWriteKind()
  const t = useTranslations("erpWork.directories.places")
  const { day } = useDays()
  const problemText = useErpProblem()
  const [naming, setNaming] = useState<string | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!naming?.trim()) return
    setBusy(true)
    try {
      // From today: the program keeps who was in charge before, a document of an earlier day still names them.
      const { warehouse } = await warehouseRequest<{ warehouse: { updatedAt: string } }>(`/warehouses/${one.id}`)
      await warehouseRequest(`/warehouses/${one.id}`, { method: "PATCH", body: { responsible: naming.trim(), updatedAt: warehouse.updatedAt } })
      setNaming(null)
      setFailed("")
      onChanged()
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const total = one.folders.reduce((sum, folder) => sum + folder.count, 0)
  const folders = one.folders.slice(0, PLACE_COLOURS.length)
  return (
    <section className={cn(BLOCK, "space-y-4 border-2", mine ? "border-primary/70" : "border-transparent")} data-testid={`place-card-${one.id}`}>
      <div className="flex flex-wrap items-center gap-3.5">
        <Picture name="warehouse" from="modules" />
        <div className="min-w-0 flex-1"><h2 className="break-words text-xl font-extrabold leading-snug"><Link href={`/warehouse/warehouses/${one.id}`} className="hover:underline">{one.name}</Link></h2><p className="break-words text-sm text-muted-foreground">{one.comment || one.code}</p></div>
        {mine && <Hint text={t("mineHint")}><span><Tag tone="hot" testId="place-mine"><Star className="size-3.5 fill-current" aria-hidden /> {t("mine")}</Tag></span></Hint>}
      </div>
      <div className="rounded-2xl bg-muted/60 p-3">
        {naming === null ? (
          <div className="flex flex-wrap items-center gap-3">
            {one.responsible ? <Badge name={one.responsible} size="sm" round /> : <Picture name="party" size="sm" />}
            <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.responsible ?? t("nobody")}</b><span className="block text-sm text-muted-foreground">{one.responsible ? (one.since ? t("since", { day: day(one.since) }) : t("inCharge")) : t("nobodyText")}</span></span>
            {mayWrite && <Button variant="outline" className="min-h-10" onClick={() => setNaming(one.responsible ?? "")} data-testid={`change-person-${one.id}`}>{t(one.responsible ? "change" : "name")}</Button>}
          </div>
        ) : (
          <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => void save(event)}>
            <Input value={naming} autoFocus maxLength={WAREHOUSE_LIMITS.responsible} onChange={(event) => setNaming(event.target.value)} onFocus={(event) => event.target.select()} placeholder={t("person")} aria-label={t("person")} className="h-11 min-w-0 flex-1 basis-40 rounded-xl bg-card text-base" data-testid={`person-${one.id}`} autoComplete="off" />
            <Button type="submit" className="min-h-11" disabled={busy || !naming.trim()} data-testid={`person-save-${one.id}`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => { setNaming(null); setFailed("") }}>{t("cancel")}</Button>
          </form>
        )}
        {failed && <p className="mt-2 text-sm text-destructive" role="alert">{failed}</p>}
      </div>
      <div className="space-y-2">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3"><b>{t("items", { count: one.items })}</b><span className="text-sm text-muted-foreground">{one.counting ? t("counting") : one.counted ? t("counted", { day: day(one.counted) }) : t("neverCounted")}</span></p>
        <span className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>{folders.map((folder, index) => <span key={folder.id || "none"} className="block h-full" style={{ width: `${(folder.count / Math.max(total, 1)) * 100}%`, background: PLACE_COLOURS[index] }} />)}</span>
        {folders.length > 0 && <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">{folders.map((folder, index) => <span key={folder.id || "none"} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: PLACE_COLOURS[index] }} aria-hidden />{folder.name || t("noFolder")} <b className="font-semibold tabular-nums text-foreground">{folder.count}</b></span>)}</p>}
        {one.negative > 0 && <Link href="/warehouse/reports/negative" className="inline-block text-sm font-semibold text-destructive hover:underline">{t("negative", { count: one.negative })}</Link>}
      </div>
      <div className="flex flex-wrap gap-2">
        {mayWrite && mayWriteKind("stocktaking") && <Button asChild variant={one.counting ? "default" : "outline"} className="min-h-11"><Link href={one.counting ? `${DOCUMENT_PAGES.stocktaking}/${one.counting}` : `${DOCUMENT_PAGES.stocktaking}/new?warehouse=${encodeURIComponent(one.id)}`} data-testid={`count-${one.id}`}>{t(one.counting ? "goOnCounting" : "count")}</Link></Button>}
        <Button asChild variant="outline" className="min-h-11"><Link href={`/warehouse/reports/stock?warehouse=${encodeURIComponent(one.id)}`}>{t("goods")}</Link></Button>
        {!mine && <Hint text={t("mineHint")}><Button variant="ghost" className="min-h-11 text-orange-800 max-sm:px-2 dark:text-orange-300" onClick={onMine} data-testid={`make-mine-${one.id}`}><Star className="size-4" aria-hidden /> {t("makeMine")}</Button></Hint>}
      </div>
    </section>
  )
}

function Partners() {
  const t = useTranslations("erpWork.directories")
  const problemText = useErpProblem()
  const [view, setView] = useState<PartnerView | null>(null)
  const [search, setSearch] = useState("")
  const [data, setData] = useState<PartnerCards | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const query = useCallback((skip = 0) => new URLSearchParams({ view: view ?? "dealt", ...(search.trim() ? { search: search.trim() } : {}), ...(skip ? { skip: String(skip) } : {}) }).toString(), [search, view])
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<PartnerCards>(`/partners?${query()}`).then((answer) => {
        if (!live) return
        setData(answer)
        setFailed("")
        // A company that has written no document yet sees its companies at once, not an empty shelf.
        if (view === null && !search && !answer.counts.dealt && answer.counts.all) setView("all")
      }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [problemText, query, search, view])
  const more = async () => {
    if (!data) return
    setBusy(true)
    try {
      const next = await warehouseRequest<PartnerCards>(`/partners?${query(data.partners.length)}`)
      setData({ ...next, partners: [...data.partners, ...next.partners.filter((one) => !data.partners.some((had) => had.id === one.id))] })
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const at = view ?? "dealt"
  return (
    <>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-3 max-sm:p-3.5")}>
        <div className="relative min-w-0 flex-1 basis-64">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("partners.find")} aria-label={t("partners.find")} className="h-12 rounded-xl pl-12 text-base" data-testid="partner-search" autoComplete="off" />
        </div>
        {data && <div className="flex flex-wrap gap-2" role="group" aria-label={t("partners.title")} data-testid="partner-views">{(["dealt", "suppliers", "buyers", "all"] as const).map((one) => <Pill key={one} on={!search.trim() && at === one} onPress={() => { setSearch(""); setView(one) }} testId={`partners-${one}`}>{t(`partners.views.${one}`)} · {data.counts[one]}</Pill>)}</div>}
      </section>
      <Failed text={failed} />
      {!data ? !failed && <Waiting label={t("partners.title")} /> : (
        <>
          <div className="grid gap-4 @[52rem]:grid-cols-2" data-testid="partner-cards">
            {data.partners.map((one) => <Partner key={one.id} one={one} today={data.today} mayWrite={data.mayWrite} />)}
            {data.mayWrite && !data.more && <NewCard href="/warehouse/counterparties/new" title={t("partners.new")} text={t("partners.newText")} picture="party" testId="partner-new" row={data.partners.length % 2 === 0} />}
          </div>
          {!data.partners.length && <p className="rounded-2xl bg-card p-6 text-center text-muted-foreground" data-testid="partners-none">{t(search.trim() ? "partners.notFound" : "partners.empty")}</p>}
          {data.more && <Button variant="outline" className="min-h-11 w-full bg-card" onClick={() => void more()} disabled={busy} data-testid="partners-more">{t("partners.more")}</Button>}
        </>
      )}
    </>
  )
}

function Partner({ one, today, mayWrite }: { one: PartnerCard; today: string; mayWrite: boolean }) {
  const mayWriteKind = useMayWriteKind()
  const t = useTranslations("erpWork.directories.partners")
  const { day } = useDays(today, true)
  const going = one.last?.kind ?? null
  const start = (kind: "receipt" | "sale", main: boolean) => <Button key={kind} asChild variant={main ? "outline" : "ghost"} className={cn("min-h-10 max-sm:grow", !main && "text-orange-800 dark:text-orange-300")}><Link href={`${DOCUMENT_PAGES[kind]}/new?counterparty=${encodeURIComponent(one.id)}`} data-testid={`${kind}-${one.id}`}>{t(kind)}</Link></Button>
  return (
    <section className={cn(BLOCK, "flex flex-col gap-3.5")} data-testid={`partner-${one.id}`}>
      <div className="flex flex-wrap items-center gap-3.5">
        <Badge name={one.name || "?"} />
        <div className="min-w-0 flex-1"><h2 className="break-words text-lg font-extrabold leading-snug"><Link href={`/warehouse/counterparties/${one.id}`} className="hover:underline">{one.name}</Link></h2><p className="text-sm tabular-nums text-muted-foreground">{one.voen ? `VÖEN ${one.voen}` : t("noVoen")}</p></div>
        {one.sells && <Tag tone="good">{t("sells")}</Tag>}{one.buys && <Tag tone="hot">{t("buys")}</Tag>}
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-3 rounded-2xl bg-muted/60 p-3">
        <Picture name={going === "sale" ? "sale" : going === "receipt" ? "receive" : "documents"} size="sm" />
        {one.last ? (
          <Link href={`${DOCUMENT_PAGES[one.last.kind]}/${one.last.id}`} className="min-w-0 flex-1 basis-40 hover:underline">
            <b className="block leading-snug">{t(one.last.kind === "sale" ? "lastSale" : "lastReceipt", { day: day(one.last.date), count: one.last.count, total: formatFigure(one.last.total, SCALE.money) })}</b>
            <span className="block break-words text-sm leading-snug text-muted-foreground">{one.last.items.join(", ")}{one.last.count > one.last.items.length ? ` ${t("andMore", { count: one.last.count - one.last.items.length })}` : ""}</span>
          </Link>
        ) : <span className="min-w-0 flex-1 basis-40 text-sm text-muted-foreground">{t("nothingYet")}</span>}
        {mayWrite && <span className="flex flex-wrap gap-1.5 max-sm:w-full">{(going && mayWriteKind(going) ? [going] : (["receipt", "sale"] as const).filter(mayWriteKind)).map((kind) => start(kind, true))}</span>}
      </div>
    </section>
  )
}

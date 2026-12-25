"use client"

/** Documents of every kind in one feed: what happened, in a sentence, with its goods (docs/mockups/erp-ux). */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, X } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Block, KIND_PICTURE, Picture, Pill, Tag, Tile, useDays, useDocumentSaying } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { isShelf, SHELVES, type DocumentGlance, type Shelf } from "@/lib/erp/warehouse-work"
import { useMayWriteKind } from "@/components/erp/use-may-write"
import { cn } from "@/lib/utils"

export function DocumentRow({ one, today }: { one: DocumentGlance; today?: string }) {
  const t = useTranslations("erpWork.feed")
  const words = useTranslations("erpDocuments")
  const say = useDocumentSaying()
  const { moment } = useDays(today)
  const marked = one.state === "marked"
  return (
    <Link href={`${DOCUMENT_PAGES[one.kind]}/${one.id}`} className="group grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 border-t py-2.5 first:border-t-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:grid-cols-[2.5rem_minmax(0,1fr)]" data-document={one.number} data-state={one.state}>
      <Picture name={KIND_PICTURE[one.kind]} size="sm" />
      <span className="min-w-0">
        <span className={cn("block break-words font-bold leading-snug group-hover:text-orange-800 dark:group-hover:text-orange-300", marked && "text-muted-foreground line-through")}>{say(one)}</span>
        <span className="block text-sm leading-snug text-muted-foreground">{one.items.join(", ")}{one.count > one.items.length ? ` ${t("andMore", { count: one.count - one.items.length })}` : ""}</span>
      </span>
      <span className="text-right max-sm:col-start-2 max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3 max-sm:text-left">
        {one.total !== null && <b className="block whitespace-nowrap tabular-nums">{formatFigure(one.total, SCALE.money)} ₼</b>}
        {/* The day stands on every row: two documents of one company with one sum are told apart by it. */}
        <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{moment(one.date)}</span>
        {one.needsEqaime ? <Tag tone="hot">{t("noEqaime")}</Tag> : one.state === "draft" && <Tag>{words("states.draft")}</Tag>}
      </span>
    </Link>
  )
}

const SHELF_PICTURE: Record<Shelf, string> = { all: "documents", in: "receive", out: "sale", eqaime: "eqaime", draft: "draft" }
interface Answer { documents: DocumentGlance[]; counts: Record<Shelf, number>; more: boolean; mayWrite: boolean }

/** «Bütün sənədlər»: the shelves over the feed; a day of the panel's week narrows it. */
export function DocumentsPage({ filter }: { /** «Организация:» over the feed (rule A-04): the page puts `LegalEntityFilter` here; the feed reads what it chose. */ filter?: ReactNode }) {
  const mayWriteKind = useMayWriteKind()
  const t = useTranslations("erpWork.feed")
  const words = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const router = useRouter()
  const params = useSearchParams()
  const { day: dayText } = useDays()
  const asked = params.get("shelf") ?? "all"
  const shelf: Shelf = isShelf(asked) ? asked : "all"
  const day = params.get("day") ?? ""
  const [organization] = useLegalEntityFilter()
  const guide = useScreenGuide("documents")
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [loading, setLoading] = useState(false)
  const read = useCallback((skip: number) => {
    const query = new URLSearchParams({ shelf, ...(day ? { day } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(skip ? { skip: String(skip) } : {}) })
    return warehouseRequest<Answer>(`/documents?${query.toString()}`)
  }, [day, organization, shelf])
  useEffect(() => {
    let live = true
    read(0).then((answer) => { if (live) { setData(answer); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText, read])
  const more = async () => {
    if (!data) return
    setLoading(true)
    try {
      const next = await read(data.documents.length)
      setData({ ...next, documents: [...data.documents, ...next.documents.filter((one) => !data.documents.some((had) => had.id === one.id))] })
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setLoading(false)
    }
  }
  const go = (next: { shelf?: Shelf; day?: string }) => {
    const at = next.day ?? day
    const query = new URLSearchParams({ shelf: next.shelf ?? shelf, ...(at ? { day: at } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) })
    router.replace(`/warehouse/documents?${query.toString()}`, { scroll: false })
  }
  return (
    <div className="flex-1 space-y-4 p-4 md:p-6">
      <Link href="/warehouse" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("panel")}</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1><GuideButton guide={guide} /></div>
        {data?.mayWrite && (
          <div className="flex flex-wrap gap-2">
            {mayWriteKind("receipt") && <Button asChild className="min-h-11 px-6"><Link href="/warehouse/receipts/new">{t("receive")}</Link></Button>}
            <Button asChild variant="outline" className="min-h-11 px-6"><Link href="/warehouse/sales/new">{t("sell")}</Link></Button>
          </div>
        )}
      </div>
      <GuidePanel guide={guide} />
      {filter}
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={words("loading")} /></div> : (
        <Block className="@container">
          <div className="mb-3 grid grid-cols-2 gap-2.5 @[56rem]:grid-cols-5" data-testid="document-shelves">
            {SHELVES.map((one) => <div key={one} className={cn(one === "all" && "@max-[56rem]:col-span-2")}><Tile picture={SHELF_PICTURE[one]} name={<span className="text-2xl font-extrabold tabular-nums leading-none">{data.counts[one]}</span>} text={t(`shelves.${one}`)} on={shelf === one} onPress={() => go({ shelf: one })} testId={`shelf-${one}`} small /></div>)}
          </div>
          {day && <div className="mb-2"><Pill on onPress={() => go({ day: "" })} testId="feed-day">{dayText(day)} <X className="ml-1 inline size-4" aria-hidden /></Pill></div>}
          <div data-testid="documents-feed">
            {data.documents.map((one) => <DocumentRow key={one.id} one={one} />)}
            {!data.documents.length && <p className="py-8 text-center text-muted-foreground" data-testid="feed-empty">{t(`empty.${shelf}`)}</p>}
          </div>
          {data.more && <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={() => void more()} disabled={loading} data-testid="feed-more">{t("more")}</Button>}
        </Block>
      )}
    </div>
  )
}

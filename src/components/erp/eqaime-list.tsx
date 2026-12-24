"use client"

/**
 * «Qaimə ilə mal qəbulu» (ERP card 024a; the owner's mock-up docs/mockups/eqaime-receipt, «Давай»): the invoices that are
 * already loaded in «Финансы». The one the goods came by is found and received; what cannot be received says why.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2 } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, Block, BLOCK, Picture, Pill, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { INCOMING_VIEWS, type IncomingList, type IncomingRow, type IncomingView } from "@/lib/erp/eqaime-receipt"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

type Page = IncomingList & { mayWrite: boolean }
export const EQAIME_PAGE = "/warehouse/eqaime"
/** So many stand before «Hamısını göstər». */
const FIRST = 10

export function EqaimeList({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.incoming")
  const problemText = useErpProblem()
  const guide = useScreenGuide("incoming")
  const [organization] = useLegalEntityFilter()
  const [view, setView] = useState<IncomingView>("waiting")
  const [older, setOlder] = useState(false)
  const [all, setAll] = useState(false)
  const [data, setData] = useState<Page | null>(null)
  const [failed, setFailed] = useState("")
  const place = useMemo(() => new URLSearchParams({ view, ...(older ? { all: "1" } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString(), [older, organization, view])
  useEffect(() => {
    let live = true
    warehouseRequest<Page>(`/eqaime?${place}`).then((answer) => { if (live) { setData(answer); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [place, problemText])
  const rows = data ? (all ? data.rows : data.rows.slice(0, FIRST)) : []

  return (
    <div className="flex-1 space-y-4 p-4 md:p-6">
      <Link href="/warehouse" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {t("back")}</Link>
      <header className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="eqaime" size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold leading-tight md:text-3xl">{t("title")}</h1>
          <p className="mt-0.5 text-muted-foreground">{t("text")}</p>
          <GuideButton guide={guide} />
        </div>
      </header>
      <GuidePanel guide={guide} />
      {filter}
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="eqaime-failed">{failed}</p>}
      {!data && !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div>}
      {data && !data.loaded && (
        <Block testId="eqaime-none-loaded">
          <div className="flex flex-wrap items-center gap-4">
            <Picture name="eqaime" />
            <div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-bold">{t("notLoaded")}</h2><p className="text-muted-foreground">{t("notLoadedText")}</p></div>
            <Button asChild variant="outline" className="min-h-11"><Link href={`${DOCUMENT_PAGES.receipt}/new`}>{t("byHand")}</Link></Button>
          </div>
        </Block>
      )}
      {data?.loaded && (
        <>
          <div className="flex flex-wrap gap-2" data-testid="eqaime-views">
            {INCOMING_VIEWS.map((one) => <Pill key={one} on={view === one} onPress={() => { setView(one); setAll(false) }} testId={`view-${one}`}>{t(`views.${one}`)} · {data.counts[one]}</Pill>)}
          </div>
          <Block title={t(`heads.${view}`)} side={rows.length > 0 ? <Tag tone={view === "waiting" ? "hot" : "plain"}>{t("count", { count: data.rows.length })}</Tag> : undefined} testId="eqaime-rows">
            {!rows.length && <p className="text-muted-foreground" data-testid="eqaime-empty">{t(`empty.${view}`)}</p>}
            <div className="grid gap-2.5">{rows.map((row) => <Row key={row.id} row={row} view={view} mayWrite={data.mayWrite} />)}</div>
            {data.rows.length > rows.length && <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={() => setAll(true)} data-testid="eqaime-all">{t("showAll", { count: data.rows.length - rows.length })}</Button>}
            {!older && <Button variant="ghost" className="mt-3 min-h-10 px-2 text-orange-800 dark:text-orange-300" onClick={() => setOlder(true)} data-testid="eqaime-older">{t("older")}</Button>}
          </Block>
          {view === "waiting" && data.refused.length > 0 && (
            <Block title={t("refused")} testId="eqaime-refused"><div className="grid gap-2.5">{data.refused.map((row) => <Refused key={row.id} row={row} />)}</div></Block>
          )}
        </>
      )}
    </div>
  )
}

const money = (total: string | null) => (total === null ? null : <b className="whitespace-nowrap text-lg font-bold tabular-nums">{formatFigure(total, SCALE.money)} ₼</b>)

function Row({ row, view, mayWrite }: { row: IncomingRow; view: IncomingView; mayWrite: boolean }) {
  const t = useTranslations("erpWork.incoming")
  const { day } = useDays(undefined, true)
  const goods = row.more > 0 ? t("goodsMore", { goods: row.goods.join(", "), count: row.more }) : row.goods.join(", ")
  return (
    <article className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-muted/60 p-3" data-testid={`eqaime-${row.id}`}>
      <Badge name={row.supplier} round />
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="break-words font-bold leading-snug">{row.supplier}</h3>
        <p className="break-words text-sm leading-snug text-muted-foreground">{goods}</p>
        <p className="text-sm tabular-nums text-muted-foreground">{day(`${row.day}T00:00:00`)} · {row.serial}</p>
        {view === "waiting" && <p className="mt-1"><Tag tone={row.asks ? "hot" : "good"}>{row.asks ? t("asks", { count: row.asks }) : t("known")}</Tag></p>}
        {row.receipt && <p className="mt-1"><Tag tone={row.refusal === "cancelled" ? "bad" : row.receipt.state === "posted" ? "good" : "hot"}>{row.refusal === "cancelled" ? t("cancelledAfter") : t(row.receipt.state === "posted" ? "received" : "draft", { number: row.receipt.number })}</Tag></p>}
      </div>
      {money(row.total)}
      {row.receipt
        ? <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><Link href={`${DOCUMENT_PAGES.receipt}/${row.receipt.id}`} data-testid={`open-${row.id}`}>{t("openDocument")}</Link></Button>
        : view === "waiting" && mayWrite && <Button asChild className="min-h-12 px-6 text-base font-semibold max-sm:w-full"><Link href={`${EQAIME_PAGE}/${row.id}`} data-testid={`receive-${row.id}`}>{t("receive")}</Link></Button>}
      {view === "outside" && mayWrite && <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><Link href={`${EQAIME_PAGE}/${row.id}`} data-testid={`look-${row.id}`}>{t("look")}</Link></Button>}
    </article>
  )
}

/** An invoice that is not received, with the reason in words (rule E-12v). */
function Refused({ row }: { row: IncomingRow }) {
  const t = useTranslations("erpWork.incoming")
  const reason = row.refusal ?? "other"
  return (
    <article className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-muted/60 p-3" data-testid={`refused-${row.id}`}>
      <Picture name="negative" />
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="break-words font-bold leading-snug">{row.supplier}{row.total !== null && <span className="tabular-nums"> · {formatFigure(row.total, SCALE.money)} ₼</span>}</h3>
        <p className="text-sm leading-snug text-muted-foreground">{t(row.receipt ? "reasons.cancelledAfter" : `reasons.${reason}`)}</p>
        <p className="text-sm tabular-nums text-muted-foreground">{row.serial}</p>
      </div>
      {row.receipt
        ? <Button asChild variant="outline" className="min-h-11"><Link href={`${DOCUMENT_PAGES.receipt}/${row.receipt.id}`}>{t("openDocument")}</Link></Button>
        : <Tag tone={reason === "cancelled" ? "bad" : "plain"}>{t(`marks.${reason}`)}</Tag>}
    </article>
  )
}

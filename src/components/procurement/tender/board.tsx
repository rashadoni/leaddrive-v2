"use client"

/** «Tenderlər»: what waits for a person first, then what runs by itself, then what is over. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronRight, Loader2, Plus, RotateCw, Timer } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { BLOCK, Picture } from "@/components/erp/work-parts"
import { useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { AuctionTile, auctionRequest, auctionShelf } from "@/components/procurement/auction/parts"
import type { AuctionRow } from "@/lib/procurement/auction/rules"
import type { TenderRow } from "@/lib/procurement/tender/store"
import { StageTag, TENDERS_ADDRESS, tenderRequest } from "./parts"

export type Shelf = "me" | "runs" | "over"
/** A tender waits for a person when its envelopes, its judging, its order or a question do. */
export const shelfOf = (row: TenderRow, now = Date.now()): Shelf => ["done", "cancelled"].includes(row.stage) ? "over" : row.stage === "collecting" ? (row.questions ? "me" : "runs") : row.stage === "decided" ? (row.pauseUntil && Date.parse(row.pauseUntil) > now ? "runs" : "me") : "me"

export function TenderBoard() {
  const t = useTranslations("procurement.tenders"), { day, moment } = useCardDays()
  const [data, setData] = useState<{ tenders: TenderRow[]; mayWrite: boolean } | null>(null), [auctions, setAuctions] = useState<AuctionRow[]>([]), [failed, setFailed] = useState(false)
  const load = useCallback(() => { tenderRequest<{ tenders: TenderRow[]; mayWrite: boolean }>("tenders").then((next) => { setData(next); setFailed(false) }, () => setFailed(true)); auctionRequest<{ auctions: AuctionRow[] }>("auctions").then((next) => setAuctions(next.auctions), () => {}) }, [])
  useEffect(() => { load() }, [load])
  const says = (row: TenderRow) => row.stage === "collecting" ? (row.questions ? t("line.questions", { count: row.questions }) : t("line.until", { when: moment(row.dueAt) }))
    : row.stage === "decided" && shelfOf(row) === "runs" ? t("line.pause", { day: day(new Date(row.pauseUntil!).toLocaleDateString("en-CA")) }) : t(`line.${row.stage}`)
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="tenders-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5"><Picture name="documents/sealed" size="lg" /><div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight">{t("title")}</h1><p className="text-muted-foreground">{t("about")}</p></div></div>
        <div className="flex items-center gap-2"><HelpButton slug="procurement-tenders" variant="label" />{data?.mayWrite && data.tenders.length + auctions.length > 0 && <Button variant="outline" asChild className="h-11 rounded-xl"><Link href="/procurement/auctions/new" data-testid="auction-new"><Timer className="mr-1.5 size-4" />{t("newAuction")}</Link></Button>}{data?.mayWrite && data.tenders.length + auctions.length > 0 && <Button asChild className="h-11 rounded-xl"><Link href={`${TENDERS_ADDRESS}/new`} data-testid="tender-new"><Plus className="mr-1.5 size-4" />{t("new")}</Link></Button>}</div>
      </div>
      {failed ? <div className={cn(BLOCK, "grid justify-items-center gap-3 py-10")}><p className="text-muted-foreground">{t("failed")}</p><Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button></div>
        : !data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
        : !data.tenders.length && !auctions.length ? (
          <section className={cn(BLOCK, "grid gap-5 @[760px]:grid-cols-4")} data-testid="tenders-empty">
            <div className="@[760px]:col-span-4"><h2 className="text-xl font-bold">{t("first.title")}</h2><p className="max-w-[70ch] text-muted-foreground">{t("first.text")}</p></div>
            {(["ask", "seal", "open", "choose"] as const).map((one, index) => <div key={one} className="flex items-start gap-3 rounded-2xl bg-muted/60 p-3.5"><Picture name={["documents/mail", "documents/sealed", "documents/deadline", "documents/signed"][index]} /><div><b className="block leading-snug">{index + 1}. {t(`first.${one}.name`)}</b><span className="text-sm text-muted-foreground">{t(`first.${one}.text`)}</span></div></div>)}
            {data.mayWrite && <div className="@[760px]:col-span-4"><Button asChild className="h-12 rounded-xl px-5 text-base"><Link href={`${TENDERS_ADDRESS}/new`} data-testid="tender-new"><Plus className="mr-2 size-5" />{t("new")}</Link></Button><Button variant="outline" asChild className="ml-2 h-12 rounded-xl px-5 text-base"><Link href="/procurement/auctions/new" data-testid="auction-new"><Timer className="mr-2 size-5" />{t("newAuction")}</Link></Button></div>}
          </section>
        ) : (["me", "runs", "over"] as const).map((shelf) => {
          const rows = data.tenders.filter((row) => shelfOf(row) === shelf), live = auctions.filter((row) => auctionShelf(row) === shelf)
          return rows.length + live.length > 0 && (
            <section key={shelf} data-testid={`tenders-${shelf}`}>
              <h2 className="mb-2.5 text-lg font-bold">{t(`shelf.${shelf}`)} <span className="text-muted-foreground">{rows.length + live.length}</span></h2>
              <ul className="grid gap-3 @[640px]:grid-cols-2 @[1050px]:grid-cols-3">{live.map((row) => <li key={row.id}><AuctionTile row={row} hot={shelf === "me"} /></li>)}{rows.map((row) => (
                <li key={row.id}><Link href={`${TENDERS_ADDRESS}/${row.id}`} data-testid={`tender-${row.id}`} className={cn(BLOCK, "grid h-full content-start gap-2.5 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", shelf === "me" && "border-primary/60")}>
                  <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground"><span>{row.number} · {row.request.number}</span><StageTag stage={row.stage} /></span>
                  <b className="text-[17px] leading-snug [overflow-wrap:anywhere]">{row.title}</b>
                  <span className="flex items-center justify-between gap-2 text-sm"><span className={cn(shelf === "me" ? "font-semibold text-orange-800 dark:text-orange-300" : "text-muted-foreground")}>{says(row)}</span><ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden /></span>
                  <span className="flex h-2 gap-1" role="img" aria-label={t("answered", { count: row.answered, all: row.asked })}>{Array.from({ length: row.asked }, (_, index) => <span key={index} className={cn("flex-1 rounded-full", index < row.answered ? "bg-emerald-600" : "bg-muted")} />)}</span>
                  <span className="text-sm text-muted-foreground">{t("answered", { count: row.answered, all: row.asked })}</span>
                </Link></li>
              ))}</ul>
            </section>
          )
        })}
    </div>
  )
}

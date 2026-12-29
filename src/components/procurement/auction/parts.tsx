"use client"

/** What the screens of an auction share: requests, refusals in words, the tile of the board. */
import { useCallback } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronRight, Timer } from "lucide-react"
import { BLOCK, Tag } from "@/components/erp/work-parts"
import { TenderRefusal, tenderRequest } from "@/components/procurement/tender/parts"
import { sumText, useCardDays } from "@/components/record-card/look"
import { cn } from "@/lib/utils"
import type { AuctionRow, AuctionStage } from "@/lib/procurement/auction/rules"

export const auctionRequest = tenderRequest
export function useAuctionRefusal() {
  const t = useTranslations("procurement.auctions.refused"), tt = useTranslations("procurement.tenders")
  return useCallback((error: unknown): string => { const code = error instanceof TenderRefusal ? error.code : "OTHER"; return t.has(code) ? t(code) : tt.has(`refused.${code}`) ? tt(`refused.${code}`) : t("OTHER") }, [t, tt])
}
const TONE: Record<AuctionStage, "plain" | "good" | "hot" | "bad"> = { before: "plain", running: "good", ended: "hot", empty: "bad", decided: "plain", cancelled: "plain" }
export const auctionShelf = (row: Pick<AuctionRow, "stage">): "me" | "runs" | "over" => (row.stage === "ended" || row.stage === "empty" ? "me" : row.stage === "before" || row.stage === "running" ? "runs" : "over")

export function AuctionTile({ row, hot }: { row: AuctionRow; hot: boolean }) {
  const t = useTranslations("procurement.auctions"), locale = useLocale(), { moment } = useCardDays()
  return (
    <Link href={`/procurement/auctions/${row.id}`} data-testid={`auction-${row.id}`} className={cn(BLOCK, "grid h-full content-start gap-2.5 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", hot && "border-primary/60")}>
      <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground"><span className="inline-flex items-center gap-1.5"><Timer className="size-4" aria-hidden />{row.number} · {row.request.number}</span><Tag tone={TONE[row.stage]}>{t(`stage.${row.stage}`)}</Tag></span>
      <b className="text-[17px] leading-snug [overflow-wrap:anywhere]">{row.title}</b>
      <span className="flex items-center justify-between gap-2 text-sm"><span className={cn(hot ? "font-semibold text-orange-800 dark:text-orange-300" : "text-muted-foreground")}>{t(`line.${row.stage}`, { when: moment(row.stage === "before" ? row.startAt : row.endsAt) })}</span><ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden /></span>
      {row.best !== null && <span className="text-lg font-extrabold tabular-nums">{sumText(row.best, row.currency, locale)}</span>}
      <span className="text-sm text-muted-foreground">{t("took", { count: row.bidders, all: row.asked })}</span>
    </Link>
  )
}

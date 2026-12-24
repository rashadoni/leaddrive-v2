"use client"

/**
 * Before an account is changed (ERP card 024, rule D-3.4; the owner's picture docs/mockups/erp-contracts): how many
 * posted documents get other entries, of which days, and which ones. Nothing is written until «Да».
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowRight, Loader2 } from "lucide-react"
import { Badge, Block, BLOCK, Picture, Tag, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import type { Affected } from "@/lib/erp/reflection-store"
import { cn } from "@/lib/utils"

const DAY = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00Z`)
const iso = (moment: number) => new Date(moment).toISOString().slice(0, 10)
/** A bar for each day; over two months — for each month. */
const BARS = 62
export function changeBars({ days, from, to }: Pick<Affected, "days" | "from" | "to">): { unit: "day" | "month"; bars: { key: string; count: number }[] } {
  if (!from || !to) return { unit: "day", bars: [] }
  const counts = new Map(days.map((one) => [one.day, one.count]))
  const length = Math.round((at(to) - at(from)) / DAY) + 1
  if (length <= BARS) return { unit: "day", bars: Array.from({ length }, (_, index) => iso(at(from) + index * DAY)).map((key) => ({ key, count: counts.get(key) ?? 0 })) }
  const months = new Map<string, number>()
  for (let [year, month] = from.split("-").map(Number); `${year}-${String(month).padStart(2, "0")}` <= to.slice(0, 7); month === 12 ? (year += 1, month = 1) : (month += 1)) months.set(`${year}-${String(month).padStart(2, "0")}`, 0)
  for (const { day, count } of days) months.set(day.slice(0, 7), (months.get(day.slice(0, 7)) ?? 0) + count)
  return { unit: "month", bars: [...months.entries()].slice(-BARS).map(([key, count]) => ({ key, count })) }
}

export function ChangeConfirm({ picture, from, name, about, was, next, since, affected, today, busy, failed, onYes, onNo }: {
  picture: string; from: PictureFolder; name: string; about: string
  was: string | null; next: string | null; /** «с 1 декабря 2026», «с самого начала». */ since: string
  affected: Affected; today: string; busy: boolean; failed: string; onYes: () => void; onNo: () => void
}) {
  const t = useTranslations("erpWork.change")
  const { day } = useDays(today, true)
  const { day: dayAlone } = useDays(today)
  const [all, setAll] = useState(false)
  const { unit, bars } = changeBars(affected)
  const most = Math.max(...bars.map((one) => one.count), 1)
  const listed = all ? affected.documents : affected.documents.slice(0, 5)
  const more = affected.count - listed.length
  return (
    <div className="grid items-start gap-4 @[56rem]:grid-cols-2" data-testid="change-confirm">
      <section className={BLOCK}>
        <div className="flex items-center gap-3.5"><Picture name={picture} from={from} /><div className="min-w-0"><h2 className="text-xl font-bold leading-tight">{name}</h2>{about && <p className="text-muted-foreground">{about}</p>}</div></div>
        <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-muted/60 px-4 py-3" data-testid="change-accounts">
          <b className="text-2xl font-extrabold tabular-nums">{was ?? t("none")}</b><ArrowRight className="size-5 text-muted-foreground" aria-hidden /><b className="text-2xl font-extrabold tabular-nums text-orange-800 dark:text-orange-300">{next ?? t("none")}</b><span className="font-semibold text-muted-foreground">{since}</span>
        </p>
        <h3 className="mt-6 text-xl font-extrabold leading-snug" data-testid="change-count">{t("count", { count: affected.count })}</h3>
        <p className="mt-1 leading-snug text-muted-foreground" data-testid="change-days">{affected.from === affected.to ? t("oneDay", { day: day(affected.from ?? today) }) : t("days", { from: day(affected.from ?? today), to: day(affected.to ?? today) })} {t("stays")}</p>
        {bars.length > 1 && (
          <div className="mt-6" aria-hidden data-testid="change-bars">
            <div className="flex h-28 items-end gap-1">{bars.map((one) => <span key={one.key} className={cn("min-w-0.5 flex-1 rounded-md", one.count ? "bg-primary" : "bg-primary/20")} style={{ height: one.count ? `${Math.max(14, (one.count / most) * 100)}%` : "0.5rem" }} />)}</div>
            <p className="mt-2 flex justify-between gap-2 text-sm text-muted-foreground"><span>{affected.from && dayAlone(affected.from)}</span><span>{t(`per.${unit}`)}</span><span>{affected.to && dayAlone(affected.to)}</span></p>
          </div>
        )}
        {failed && <p className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert">{failed}</p>}
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Button size="lg" className="min-h-12 px-7 text-base font-semibold max-sm:w-full" disabled={busy} onClick={onYes} data-testid="change-yes">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("yes")}</Button>
          <Button variant="ghost" className="min-h-11 text-base text-orange-800 dark:text-orange-300" disabled={busy} onClick={onNo} data-testid="change-no">{t("no")}</Button>
        </div>
      </section>
      <Block title={t("which")} side={<Tag>{t("receipts", { count: affected.count })}</Tag>} testId="change-documents">
        <ul className="divide-y">
          {listed.map((one) => (
            <li key={one.id} className="flex items-center gap-3 py-2.5">
              <Badge name={one.counterpartyName || "?"} round size="sm" />
              <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.counterpartyName}</b><span className="block text-sm text-muted-foreground">{one.number} · {dayAlone(one.date)}</span></span>
              <b className="whitespace-nowrap tabular-nums">{formatFigure(one.amount, SCALE.money)}</b>
            </li>
          ))}
        </ul>
        {!all && affected.documents.length > listed.length ? <Button variant="ghost" className="mt-1.5 min-h-10 text-orange-800 dark:text-orange-300" onClick={() => setAll(true)} data-testid="change-more">{t("more", { count: more })}</Button>
          : more > 0 && <p className="mt-2 text-sm text-muted-foreground">{t("rest", { count: more })}</p>}
      </Block>
    </div>
  )
}

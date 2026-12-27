"use client"

/**
 * «Analytics» (owner 2026-12-25, mock-up docs/mockups/analytics — «Давай»): one page for the whole company. What it counts
 * and for whom is decided in lib/reports/home/figures; what it says about it — in lib/reports/home/story.
 */
import { useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { SIDE_PANEL_ID, usePanelPlace } from "@/components/side-panel"
import { HomeAsk } from "@/components/reports/home/home-ask"
import { HomeRecordsPanel } from "@/components/reports/home/home-records"
import { HomeSales } from "@/components/reports/home/home-sales"
import { dayText, useHomeWords } from "@/components/reports/home/home-words"
import type { HomeBlock, HomeFigure, HomePage } from "@/lib/reports/home/figures"
import { HOME_PERIODS, type HomePeriod } from "@/lib/reports/home/period"
import { changeOf, changedFigures, mainFigures, worstFigure } from "@/lib/reports/home/story"
import { cn } from "@/lib/utils"

type Page = HomePage & { ask: { own: boolean; ready: string[] }; maySave: boolean }
type Opened = { figure: HomeFigure; month?: string; won?: number }

const BLOCKS: HomeBlock[] = ["money", "sales", "customers", "team", "calls", "till", "people", "field", "contracts"]
const CARD = "rounded-xl border border-border bg-card"

function Choice<T extends string>({ label, options, value, onPick }: { label: string; options: Array<{ value: T; label: string }>; value: T; onPick: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full overflow-x-auto rounded-lg border border-border bg-card">
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onPick(option.value)}
          className="min-h-9 whitespace-nowrap border-l border-border px-2 text-[13px] @[480px]:px-3 @[480px]:text-sm font-medium text-muted-foreground first:border-l-0 hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background">
          {option.label}
        </button>
      ))}
    </div>
  )
}

export default function AnalyticsPage() {
  const [period, setPeriod] = useState<HomePeriod>("month")
  const [picked, setPicked] = useState<string | null>(null)
  const [opened, setOpened] = useState<Opened | null>(null)
  const { data: session } = useSession()
  const person = session?.user?.id
  const { data: page, isError, isPlaceholderData: behind, refetch } = useQuery<Page>({
    queryKey: ["analytics-home", person, period, picked], enabled: Boolean(person), retry: false, placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/v1/reports/home?${new URLSearchParams({ period, ...(picked ? { currency: picked } : {}) })}`, { signal })
      if (!response.ok) throw new Error(String(response.status))
      return response.json()
    },
  })
  const currency = page?.currency ?? ""
  const { t, amount, label, change, tone, why, money } = useHomeWords(currency)
  const place = usePanelPlace(opened !== null)

  const figures = page?.figures ?? []
  const main = mainFigures(figures)
  const worst = worstFigure(figures)
  const changed = changedFigures(figures)
  const headline = (figure: HomeFigure) => {
    const percent = changeOf(figure)
    const said = { label: label(figure), value: amount(figure.kind, figure.now), percent: Math.abs(percent ?? 0) }
    return t(`headline.${percent === null ? "plain" : percent > 0 ? "more" : percent < 0 ? "less" : "same"}`, said)
  }
  const wonSum = figures.find((figure) => figure.key === "wonSum")
  const range = page?.range

  return (
    <div className="@container space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{t("title")} <HelpButton slug="analytics-home" variant="label" /></h1>
          {range && <p className="text-sm text-muted-foreground">{t("subtitle", { from: dayText(range.now.from), to: dayText(range.now.to), beforeFrom: dayText(range.before.from), beforeTo: dayText(range.before.to) })}</p>}
        </div>
        <div className="flex max-w-full flex-wrap gap-2">
          {page && page.currencies.length > 1 && <Choice label={t("currency")} options={page.currencies.map((code) => ({ value: code, label: code }))} value={currency} onPick={(value) => { setOpened(null); setPicked(value) }} />}
          <Choice label={t("period.label")} options={HOME_PERIODS.map((value) => ({ value, label: t(`period.${value}`) }))} value={period} onPick={(value) => { setOpened(null); setPeriod(value) }} />
        </div>
      </header>

      {isError && (
        <div role="alert" className={cn(CARD, "flex flex-wrap items-center gap-3 p-5")}><p>{t("failed")}</p><Button variant="outline" onClick={() => void refetch()}>{t("retry")}</Button></div>
      )}
      {!page && !isError && <p role="status" className={cn(CARD, "p-6 text-muted-foreground")}>{t("loading")}</p>}

      {page && !isError && (
        <div className={cn("space-y-5 transition-opacity", behind && "pointer-events-none opacity-50")} aria-busy={behind}>
          {main.length === 0 ? <p className={cn(CARD, "p-6 text-muted-foreground")}>{t("empty")}</p> : (
            <section className={cn(CARD, "space-y-4 p-5 @[700px]:p-6")} data-testid="home-main">
              <h2 className="max-w-[60ch] text-balance text-xl font-semibold leading-snug @[700px]:text-2xl">{headline(main[0])}{worst && worst.key !== main[0].key && ` ${t("headline.worst", { label: label(worst) })}`}</h2>
              <div className="grid grid-cols-2 gap-2.5 @[860px]:grid-cols-4">
                {main.map((figure) => (
                  <button key={figure.key} type="button" data-figure={figure.key} onClick={() => setOpened({ figure })} className="min-w-0 rounded-lg border border-border p-3.5 text-left hover:bg-muted">
                    <span className="block text-sm text-muted-foreground">{label(figure)}</span>
                    <span className="block break-words text-xl font-bold tracking-tight tabular-nums @[700px]:text-2xl">{amount(figure.kind, figure.now)}</span>
                    {change(figure) && <span className={cn("block text-sm font-semibold tabular-nums", tone(figure))}>{change(figure)}</span>}
                    {figure.before !== null && <span className="block text-sm text-muted-foreground tabular-nums">{t("before", { value: amount(figure.kind, figure.before) })}</span>}
                  </button>
                ))}
              </div>
            </section>
          )}

          {main.length > 0 && (
            <div className={cn("grid gap-5", page.sales && "@[900px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]")}>
              {page.sales && (
                <section className={cn(CARD, "min-w-0 p-5")}>
                  <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-lg font-semibold">{t("salesTitle")}</h2>
                    <Link href="/reports/sales" className="text-sm font-medium underline">{t("salesDetails")}</Link>
                  </div>
                  <HomeSales {...page.sales} currency={currency} onMonth={(month, won) => wonSum && setOpened({ figure: wonSum, month, won })} />
                </section>
              )}
              <section className={cn(CARD, "min-w-0 p-5")} data-testid="home-changed">
                <h2 className="mb-1 text-lg font-semibold">{t("changedTitle")}</h2>
                {changed.length === 0 ? <p className="py-3 text-sm text-muted-foreground">{t("changedNone")}</p> : (
                  <ul className="divide-y divide-border/60">
                    {changed.map((figure) => (
                      <li key={figure.key}>
                        <button type="button" onClick={() => setOpened({ figure })} className="group w-full py-3 text-left">
                          <span className="block font-semibold group-hover:underline">{label(figure)} <span className={cn("whitespace-nowrap text-sm tabular-nums", figure.standing ? "text-foreground" : tone(figure))}>{figure.standing ? amount(figure.kind, figure.now) : change(figure)}</span></span>
                          <span className="block break-words text-sm text-muted-foreground">{why(figure)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}

          {figures.length > 0 && (
            <div className="gap-x-5 @[760px]:columns-2">
              {BLOCKS.filter((block) => figures.some((figure) => figure.block === block)).map((block) => (
                <section key={block} data-block={block} className={cn(CARD, "mb-5 break-inside-avoid px-3 pb-2 pt-4")}>
                  <h2 className="px-2 pb-2 text-lg font-semibold">{t(`block.${block}`)}</h2>
                  {figures.filter((figure) => figure.block === block).map((figure) => (
                    <button key={figure.key} type="button" data-row={figure.key} onClick={() => setOpened({ figure })}
                      className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto_4.5rem] items-center gap-3 border-t border-border/60 px-2 py-2 text-left hover:bg-muted">
                      <span className="break-words">{label(figure)}</span>
                      <b className="whitespace-nowrap tabular-nums">{amount(figure.kind, figure.now)}</b>
                      <span className={cn("text-right text-sm tabular-nums", figure.standing ? "text-xs text-muted-foreground" : cn("font-semibold", tone(figure)))}>{figure.standing ? t("standing") : change(figure)}</span>
                    </button>
                  ))}
                  {block === "people" && <Button asChild variant="outline" className="mx-2 mb-2 mt-3 min-h-11"><Link href={`/mtm/attendance/analytics?period=${period}`}>{t("peopleDetails")}</Link></Button>}
                </section>
              ))}
            </div>
          )}

          {(page.ask.own || page.ask.ready.length > 0) && <HomeAsk own={page.ask.own} ready={page.ask.ready} maySave={page.maySave} currency={currency} />}
          {page.maySave && <p className="text-sm"><Link href="/reports/builder" className="font-medium underline">{t("builder")}</Link></p>}
        </div>
      )}

      {opened && place && createPortal(
        <HomeRecordsPanel
          figure={opened.figure}
          caption={opened.month ? `${label(opened.figure)}, ${opened.month.slice(5)}.${opened.month.slice(0, 4)}: ${money(opened.won ?? 0)}` : `${label(opened.figure)}: ${amount(opened.figure.kind, opened.figure.now)}`}
          query={new URLSearchParams({ figure: opened.figure.key, period, currency, ...(opened.month ? { month: opened.month } : {}) }).toString()}
          currency={currency}
          place={place}
          onClose={() => setOpened(null)}
        />,
        document.getElementById(SIDE_PANEL_ID) ?? document.body,
      )}
    </div>
  )
}

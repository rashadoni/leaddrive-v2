"use client"

import { useEffect, useRef } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PANEL_FRAME, type PanelPlace } from "@/components/side-panel"
import type { HomeFigure, HomeRecord } from "@/lib/reports/home/figures"
import { cn } from "@/lib/utils"
import { dayText, useHomeWords } from "./home-words"

/** The records one figure is made of, beside the page. Each opens its own page. */
export function HomeRecordsPanel({ figure, caption, query, currency, place, onClose }: {
  figure: HomeFigure; caption: string; query: string; currency: string; place: PanelPlace; onClose: () => void
}) {
  const { t, label, money, amount, code } = useHomeWords(currency)
  const { data: records, isError, refetch } = useQuery<HomeRecord[]>({
    queryKey: ["analytics-home-records", query], retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/v1/reports/home/records?${query}`, { signal })
      if (!response.ok) throw new Error(String(response.status))
      return (await response.json()).records
    },
  })
  const panel = useRef<HTMLElement>(null)

  useEffect(() => { panel.current?.focus() }, [query])

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={label(figure)}
      data-testid="home-records"
      onKeyDown={(event) => { if (event.key === "Escape") onClose() }}
      className={cn("flex min-w-0 flex-col border-l border-border bg-card text-sm text-card-foreground outline-none animate-in fade-in slide-in-from-right-4 duration-200 motion-reduce:animate-none", PANEL_FRAME[place])}
    >
      <header className="flex flex-none items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-snug">{caption}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t(figure.key === "firstReply" ? "recordsReply" : "recordsHint")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}><X aria-hidden="true" className="h-4 w-4" />{t("close")}</Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6">
        {isError ? (
            <div role="alert" className="space-y-3 py-6"><p>{t("recordsFailed")}</p><Button variant="outline" size="sm" onClick={() => void refetch()}>{t("retry")}</Button></div>
          ) : !records ? <p role="status" className="py-6 text-muted-foreground">{t("loading")}</p>
          : records.length === 0 ? <p className="py-6 text-muted-foreground">{t("recordsEmpty")}</p> : (
            <>
              <ul>
                {records.map((record) => (
                  <li key={record.id} className="border-b border-border/60">
                    <Link href={record.href} className="flex justify-between gap-3 py-3 hover:underline">
                      <span className="min-w-0">
                        <span className="block break-words font-medium">{record.title || t("unnamed")}</span>
                        <span className="block break-words text-xs text-muted-foreground">{[record.note && code(record.note), record.on && dayText(record.on)].filter(Boolean).join(" · ")}</span>
                      </span>
                      {record.amount !== null && <span className="whitespace-nowrap font-medium tabular-nums">{figure.kind === "hours" ? amount("hours", record.amount) : money(record.amount)}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
              {records.length >= 50 && <p className="pt-3 text-xs text-muted-foreground">{t("recordsShown", { count: records.length })}</p>}
            </>
          )}
      </div>
    </aside>
  )
}

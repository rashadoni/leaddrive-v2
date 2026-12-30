"use client"

/** «Məlumat sorğuları»: what is being asked now, then what has been answered. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronRight, Loader2, Plus, RotateCw } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { BLOCK, Picture, Tag } from "@/components/erp/work-parts"
import { useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import type { InfoRow } from "@/lib/procurement/info/rules"
import { cn } from "@/lib/utils"
import { INFO_ADDRESS, infoRequest } from "./parts"

export function InfoBoard() {
  const t = useTranslations("procurement.info"), { moment } = useCardDays()
  const [data, setData] = useState<{ list: InfoRow[]; mayWrite: boolean } | null>(null), [failed, setFailed] = useState(false)
  const load = useCallback(() => { infoRequest<{ list: InfoRow[]; mayWrite: boolean }>("info").then((next) => { setData(next); setFailed(false) }, () => setFailed(true)) }, [])
  useEffect(() => { load() }, [load])
  const make = <Button asChild className="h-11 rounded-xl"><Link href={`${INFO_ADDRESS}/new`} data-testid="info-new"><Plus className="mr-1.5 size-4" />{t("new")}</Link></Button>
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="info-board">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5"><Picture name="documents/question" size="lg" /><div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight">{t("title")}</h1><p className="text-muted-foreground">{t("about")}</p></div></div>
        <div className="flex items-center gap-2"><HelpButton slug="procurement-info" variant="label" />{data?.mayWrite && data.list.length > 0 && make}</div>
      </div>
      {failed ? <div className={cn(BLOCK, "grid justify-items-center gap-3 py-10")}><p className="text-muted-foreground">{t("failed")}</p><Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button></div>
        : !data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
        : !data.list.length ? (
          <section className={cn(BLOCK, "grid gap-5 @[760px]:grid-cols-3")} data-testid="info-empty">
            <div className="@[760px]:col-span-3"><h2 className="text-xl font-bold">{t("first.title")}</h2><p className="max-w-[70ch] text-muted-foreground">{t("first.text")}</p></div>
            {(["ask", "read", "next"] as const).map((one, index) => <div key={one} className="flex items-start gap-3 rounded-2xl bg-muted/60 p-3.5"><Picture name={["documents/question", "documents/acquaintance", "documents/sealed"][index]} /><div><b className="block leading-snug">{index + 1}. {t(`first.${one}.name`)}</b><span className="text-sm text-muted-foreground">{t(`first.${one}.text`)}</span></div></div>)}
            {data.mayWrite && <div className="@[760px]:col-span-3">{make}</div>}
          </section>
        ) : (["open", "ended"] as const).map((state) => {
          const rows = data.list.filter((one) => one.state === state)
          return rows.length > 0 && <section key={state}><h2 className="mb-2.5 text-lg font-bold">{t(`shelf.${state}`)} <span className="text-muted-foreground">{rows.length}</span></h2>
            <ul className="grid gap-3 @[640px]:grid-cols-2 @[1050px]:grid-cols-3">{rows.map((row) => <li key={row.id}><Link href={`${INFO_ADDRESS}/${row.id}`} data-testid={`info-${row.id}`} className={cn(BLOCK, "grid h-full content-start gap-2.5 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
              <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground"><span>{row.number} · {t("questionsCount", { count: row.questions })}</span><Tag tone={state === "open" ? "good" : "plain"}>{t(`state.${state}`)}</Tag></span>
              <b className="text-[17px] leading-snug [overflow-wrap:anywhere]">{row.title}</b>
              <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground"><span>{state === "open" ? t("until", { when: moment(row.dueAt) }) : row.fits ? t("fitsCount", { count: row.fits }) : t("toChoose")}</span><ChevronRight className="size-5 shrink-0" aria-hidden /></span>
              <span className="flex h-2 gap-1" aria-hidden>{Array.from({ length: row.asked }, (_, index) => <span key={index} className={cn("flex-1 rounded-full", index < row.answered ? "bg-emerald-600" : "bg-muted")} />)}</span>
              <span className="text-sm text-muted-foreground">{t("answered", { count: row.answered, all: row.asked })}</span>
            </Link></li>)}</ul></section>
        })}
    </div>
  )
}

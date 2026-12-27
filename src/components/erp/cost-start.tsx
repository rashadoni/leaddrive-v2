"use client"

/**
 * «С какого дня считать, сколько стоит товар?» — the program's «Учет себестоимости товаров ведется с» (ERP card 025, rule
 * B-112; the owner's mock-up docs/mockups/erp-cost): the month, what will be counted from it and what is missing. The
 * documents already posted are counted by parts, in the order of their days, and the page says how far it has come.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2 } from "lucide-react"
import { MonthField, useMonthInside, useMonthName } from "@/components/erp/month-field"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, Picture, Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import type { CostStart, CountedTo } from "@/lib/erp/cost-start-store"
import { BOOK_PAGES, DOCUMENT_PAGES, type StockKind } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"

type Start = CostStart & { mayWrite?: boolean }
interface Counted { done: number; left: number; next: CountedTo | null; failed: { id: string; kind: StockKind; number: string }[] }
interface Progress { done: number; all: number; failed: Counted["failed"]; over: boolean }

const nextMonth = (day: string) => { const [year, month] = day.split("-").map(Number); return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10) }
const monthOf = (day: string) => `${day.slice(0, 7)}-01`

export function CostStartPage() {
  const t = useTranslations("erpWork.costStart")
  const kinds = useTranslations("erpWork.costStart.kinds")
  const problemText = useErpProblem()
  const monthName = useMonthName()
  const monthInside = useMonthInside()
  const modules = useOrgModules()
  const guide = useScreenGuide("cost")
  const [data, setData] = useState<Start | null>(null)
  const [mayWrite, setMayWrite] = useState(false)
  const [month, setMonth] = useState("")
  const [other, setOther] = useState(false)
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [failed, setFailed] = useState("")
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])

  const load = useCallback(async (from?: string) => {
    try {
      const answer = await erpRequest<Start>(`/cost${from ? `?from=${from}` : ""}`)
      if (!live.current) return
      setData(answer)
      if (answer.mayWrite !== undefined) setMayWrite(answer.mayWrite)
      setMonth((before) => from ?? (before || (answer.from ?? answer.offered)))
      setFailed("")
    } catch (error) {
      if (live.current) setFailed(problemText(error))
    }
  }, [problemText])
  useEffect(() => { void load() }, [load])

  /** Part after part until nothing waits; leaving the page stops after the part under way — it goes on from the button. */
  const count = async () => {
    let after: CountedTo | null = null
    let done = 0
    const refused: Counted["failed"] = []
    do {
      const part: Counted = await erpRequest<Counted>("/cost", { method: "POST", body: { after } })
      done += part.done
      refused.push(...part.failed)
      after = part.next
      if (!live.current) return
      setProgress({ done, all: done + part.left, failed: refused, over: !after })
    } while (after)
  }
  const start = async (from: string | null) => {
    setBusy(true)
    setFailed("")
    try {
      if (from) await erpRequest("/cost", { method: "PUT", body: { from } })
      setProgress({ done: 0, all: 0, failed: [], over: false })
      await count()
      setChanging(false)
      await load(from ?? undefined)
    } catch (error) {
      if (live.current) { setFailed(problemText(error)); setProgress(null) }
    } finally {
      if (live.current) setBusy(false)
    }
  }
  const choose = (from: string) => { setMonth(from); void load(from) }

  if (!data) return <div className="flex flex-1 justify-center p-16">{failed ? <p className="text-destructive" role="alert" data-testid="cost-failed">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} />}</div>
  const name = (day: string) => monthName(day.slice(0, 7))
  const inside = (day: string) => monthInside(day.slice(0, 7))
  const list = (goods: { count: number; names: string[] }) => `${goods.names.join(", ")}${goods.count > goods.names.length ? "…" : "."}`
  const running = Boolean(data.from) && !changing
  const now = monthOf(data.today)
  const offers = [...new Set([data.offered, now, nextMonth(data.today)])].sort()
  const documents = data.documents.reduce((sum, one) => sum + one.count, 0)
  const said = data.documents.map((one) => kinds(one.kind, { count: one.count })).join(", ")
  const fact = (picture: string, title: string, text: string, side?: React.ReactNode, hot = false, testId?: string) => (
    <div className={cn("flex flex-wrap items-center gap-x-3.5 gap-y-2.5 rounded-2xl p-3.5", hot ? "bg-primary/8" : "bg-muted/60")} data-testid={testId}>
      <Picture name={picture} size="sm" /><div className="min-w-0 flex-1 basis-52"><p className="font-bold leading-snug">{title}</p><p className="break-words text-sm leading-snug text-muted-foreground">{text}</p></div>{side}
    </div>
  )
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="cost-start">
      <Link href="/accounting" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      {progress && (
        <section className={cn("flex flex-wrap items-center gap-4 rounded-2xl p-4 md:p-5", progress.over ? "bg-emerald-600/12" : "border bg-card")} role="status" data-testid="cost-progress">
          {progress.over ? <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span> : <Loader2 className="size-8 shrink-0 animate-spin text-primary" aria-hidden />}
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-xl font-extrabold leading-tight">{progress.over ? t("done", { month: inside(data.from ?? month) }) : t("counting")}</p>
            <p className="text-muted-foreground">{t("counted", { done: progress.done, all: progress.all })}</p>
            {!progress.over && <span className="mt-2 block h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden><span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress.all ? (progress.done / progress.all) * 100 : 4}%` }} /></span>}
          </div>
          {progress.over && <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href="/accounting">{t("toPanel")}</Link></Button>}
          {progress.over && progress.failed.length > 0 && (
            <div className="basis-full rounded-2xl bg-card p-3.5" role="alert" data-testid="cost-refused"><p className="font-bold">{t("refused", { count: progress.failed.length })}</p><p className="text-sm text-muted-foreground">{t("refusedText")}</p>
              <ul className="mt-1.5 flex flex-wrap gap-x-4">{progress.failed.slice(0, 10).map((one) => <li key={one.id}><Link href={`${BOOK_PAGES[one.kind]}/${one.id}`} className="inline-flex min-h-6 items-center font-semibold text-orange-800 hover:underline dark:text-orange-300">{one.number}</Link></li>)}</ul></div>
          )}
        </section>
      )}
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <section className={cn(BLOCK, "@container")}>
          <div className="mb-4 flex flex-wrap items-center gap-3.5">
            <Picture name="cost" size="lg" />
            <div className="min-w-0 flex-1 basis-56"><h1 className="text-balance text-2xl font-extrabold leading-tight sm:text-3xl">{running ? t("running", { month: inside(data.from!) }) : t("title")}</h1><p className="text-muted-foreground">{t(running ? "runningText" : "text")}</p><GuideButton guide={guide} /></div>
          </div>
          <GuidePanel guide={guide} />
          {failed && <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="cost-failed">{failed}</p>}
          {!running && (
            <>
              <div className="grid gap-2.5 @[34rem]:grid-cols-3" role="group" aria-label={t("title")}>
                {offers.map((one) => (
                  <button key={one} type="button" aria-pressed={month === one} disabled={busy || !mayWrite} onClick={() => choose(one)} data-testid={`cost-month-${one}`}
                    className={cn("flex min-h-16 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-3 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70", month === one && "border-primary bg-primary/8 hover:border-primary")}>
                    <span className="min-w-0"><b className="block leading-snug">{name(one)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(one === data.offered ? "fromBeginning" : one === now ? "thisMonth" : "nextMonth")}</span></span>
                    {month === one && <Check className="ml-auto size-5 shrink-0 text-primary" aria-hidden />}
                  </button>
                ))}
              </div>
              {mayWrite && (other || !offers.includes(month) ? (
                <div className="mt-3 flex flex-wrap items-center gap-3"><span className="text-sm text-muted-foreground">{t("other")}</span><MonthField value={month.slice(0, 7)} onChange={(next) => choose(`${next}-01`)} label={t("other")} testId="cost-other-month" disabled={busy} /></div>
              ) : <Button variant="ghost" className="mt-2 min-h-10 px-2 text-orange-800 dark:text-orange-300" onClick={() => setOther(true)} data-testid="cost-other">{t("other")}</Button>)}
            </>
          )}
          <h2 className={cn("mb-3 text-xl font-extrabold leading-snug", !running && "mt-6")}>{t(running ? "now" : "after")}</h2>
          <div className="grid gap-2.5">
            {documents > 0 ? fact("documents", t(running ? "have" : "will", { count: documents }), said, undefined, false, "cost-documents") : fact("documents", t("noDocuments"), t("noDocumentsText"), undefined, false, "cost-documents")}
            {data.unknown.count > 0 && fact("stock", t("unknown", { count: data.unknown.count }), `${list(data.unknown)} ${t("unknownText", { month: inside(data.offered) })}`, undefined, true, "cost-unknown-goods")}
            {data.unpriced.count > 0 && fact("opening", t("unpriced", { count: data.unpriced.count }), `${list(data.unpriced)} ${t("unpricedText")}`,
              data.unpriced.documentId && modules.has("warehouse") && <Button asChild variant="outline" className="min-h-11 bg-card max-sm:w-full"><Link href={`${DOCUMENT_PAGES.opening}/${data.unpriced.documentId}`} data-testid="cost-write-sums">{t("writeSums")}</Link></Button>, true, "cost-unpriced")}
          </div>
          {mayWrite ? (
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              {running ? (
                <>
                  <Button variant="outline" className="min-h-11 px-5" onClick={() => void start(null)} disabled={busy} data-testid="cost-recount">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("recount")}</Button>
                  <Button variant="ghost" className="min-h-11 text-orange-800 dark:text-orange-300" onClick={() => { setProgress(null); setChanging(true) }} disabled={busy} data-testid="cost-change">{t("changeMonth")}</Button>
                  <p className="basis-full text-sm leading-snug text-muted-foreground">{t("recountText")}</p>
                </>
              ) : (
                <>
                  <Button className="min-h-12 px-7 text-base font-semibold max-sm:w-full" onClick={() => void start(month)} disabled={busy} data-testid="cost-begin">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("begin", { month: inside(month) })}</Button>
                  {changing ? <Button variant="ghost" className="min-h-12" onClick={() => { setChanging(false); choose(data.from!) }} disabled={busy}>{t("cancel")}</Button> : <Button asChild variant="ghost" className="min-h-12 text-orange-800 dark:text-orange-300"><Link href="/accounting">{t("later")}</Link></Button>}
                </>
              )}
            </div>
          ) : <p className="mt-5 text-sm text-muted-foreground" data-testid="cost-read-only">{t("readOnly")}</p>}
        </section>
        <aside className="min-w-0 space-y-4">
          <Block title={t("howTitle")} testId="cost-how"><p className="-mt-2 mb-3 text-sm leading-snug text-muted-foreground">{t("howText")}</p><Shelves words={[t("first"), t("second"), t("third")]} /></Block>
          <Block title={t("average")} side={<Tag>{t("averageLater")}</Tag>}><p className="-mt-1.5 text-sm text-muted-foreground">{t("averageText")}</p></Block>
        </aside>
      </div>
    </div>
  )
}

/** Three purchases of one item: the first is being sold, the others wait. */
function Shelves({ words }: { words: readonly string[] }) {
  const boxes = [["#ffb37a", 3, "12 ₼"], ["#ea580c", 10, "14 ₼"], ["#8a3410", 10, "16 ₼"]] as const
  return (
    <div className="grid grid-cols-3 gap-2.5">
      {boxes.map(([colour, left, price], index) => (
        <figure key={price} className="m-0 min-w-0">
          <div className="grid grid-cols-5 gap-1 rounded-xl bg-muted/60 p-2" aria-hidden>{Array.from({ length: 10 }, (_, box) => <span key={box} className={cn("aspect-square rounded-[4px]", box < 10 - left && "border border-dashed border-foreground/25")} style={box < 10 - left ? undefined : { background: colour }} />)}</div>
          <figcaption className="mt-1.5 text-sm leading-snug"><b className="block tabular-nums">{price}</b><span className="text-muted-foreground">{words[index]}</span></figcaption>
        </figure>
      ))}
    </div>
  )
}

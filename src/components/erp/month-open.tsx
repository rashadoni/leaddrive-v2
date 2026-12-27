"use client"

/**
 * «Открыть месяц?» (ERP card 047; rules D-6.8–D-6.12; the owner's pictures docs/mockups/erp-month-close): what will have to be done anew, what does not change, why it is
 * opened, what can be done instead, and who opened months before. A document of a closed day says so itself, and takes the number of its e-qaimə (rule E-07).
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, LockKeyhole, X } from "lucide-react"
import type { DocumentWork } from "@/components/erp/document-state"
import { Refused, Waiting } from "@/components/erp/ledger-parts"
import { GO } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Block, BLOCK, Picture, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatFigure } from "@/lib/erp/document-math"
import { MONTH_CLOSE_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import type { MonthOpening } from "@/lib/erp/month-open"
import { lastDayOf, monthBy } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

export const MONTH_OPEN_PAGE = `${MONTH_CLOSE_PAGE}/open`
const placed = (page: string, legalEntityId: string, month: string) => `${page}?${new URLSearchParams({ month, [ORGANIZATION_PARAM]: legalEntityId })}`
export const openAddress = (legalEntityId: string, month: string) => placed(MONTH_OPEN_PAGE, legalEntityId, month)
interface Answer { now: string; legalEntityId: string; legalEntityName: string; mayOpen: boolean; opening: MonthOpening }

/** «Можно и не открывать» (rule D-6.11): each way is a document of the open month, on its own page. */
const INSTEAD = [
  { id: "price", picture: "accounting/refund", href: "/warehouse/returns" },
  { id: "whole", picture: "reversal", href: "/accounting/operations/reversal" },
  { id: "debt", picture: "accounting/swap", href: "/accounting/adjustments" },
] as const

export function MonthOpenPage() {
  const t = useTranslations("erpWork.monthOpen")
  const guide = useScreenGuide("monthOpen")
  const router = useRouter()
  const problemText = useErpProblem()
  const query = useSearchParams()
  const words = query?.toString() ?? ""
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => erpRequest<Answer>(`/month/opening?${words}`).then(setAnswer, (error) => setFailed(problemText(error))), [words, problemText])
  useEffect(() => { void load() }, [load])
  const word = useMonthWords(answer?.now ?? "")
  const { day, moment } = useDays(answer?.now.slice(0, 10), true)
  const back = answer ? placed(MONTH_CLOSE_PAGE, answer.legalEntityId, answer.opening.month) : MONTH_CLOSE_PAGE
  const frame = (inside: ReactNode) => (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="month-open">
      <Link href={back} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="open-back"><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      {inside}
    </div>
  )
  if (!answer) return frame(failed ? <Refused text={failed} /> : <Waiting />)
  const { opening, mayOpen } = answer, { month, until, filing } = opening
  const named = { whom: word(month, "whom"), whomFirst: word(month, "whom", true), of: word(month, "of"), ofFirst: word(month, "of", true), before: word(monthBy(month, -1), "name") }
  // The month itself is closed anew even when nothing of it was carried out: the ban is taken for a closed month only.
  const again = opening.again.includes(month) || !until ? opening.again : [month, ...opening.again]
  const open = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!reason.trim()) { setFailed(t("whyFirst")); document.getElementById("open-reason")?.focus(); return }
    setBusy(true); setFailed("")
    try {
      await erpRequest("/month", { method: "POST", body: { action: "open", legalEntityId: answer.legalEntityId, month, reason } })
      router.push(back)
    } catch (error) { setFailed(problemText(error)); setBusy(false) }
  }
  const row = (good: boolean, text: string) => <li key={text} className="flex items-start gap-2.5 leading-snug">{good ? <Check className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden /> : <X className={cn("mt-0.5 size-4 shrink-0", GO)} aria-hidden />}<span className="min-w-0">{text}</span></li>
  return frame(
    <>
      <GuidePanel guide={guide} />
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <section className={cn(BLOCK, "min-w-0")}>
          <div className="flex items-center gap-4">
            <Picture name="reversal" />
            <div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight tracking-tight @[40rem]:text-3xl" data-testid="open-title">{t("title", named)}</h1>
              <p className="text-muted-foreground">{until ? t("banned", { day: day(until) }) : t("notBanned")}</p><GuideButton guide={guide} /></div>
          </div>
          {filing && <p className="mt-5 rounded-2xl bg-primary/10 px-4 py-3 font-semibold leading-snug" data-testid="open-filing">{t("filed", { ...named, day: day(filing.filedOn), sum: `${formatFigure(filing.amount, 2)} ₼` })}</p>}
          <div className="mt-5 grid gap-5 @[40rem]:grid-cols-2">
            <div className="min-w-0"><h2 className="text-lg font-extrabold leading-tight">{t("again")}</h2><ul className="mt-3 grid gap-2.5" data-testid="open-again">{again.map((one) => row(false, t("close", { whom: word(one, "whom") })))}{until && row(false, t("ban", { day: day(until) }))}{row(false, t(filing ? "correctedFiled" : "corrected", named))}</ul></div>
            <div className="min-w-0"><h2 className="text-lg font-extrabold leading-tight">{t("stays")}</h2><ul className="mt-3 grid gap-2.5" data-testid="open-stays">{row(true, t("numbers"))}{row(true, t("earlier", named))}</ul></div>
          </div>
          {mayOpen ? (
            <form onSubmit={(event) => void open(event)} className="mt-6">
              <label htmlFor="open-reason" className="block font-semibold">{t("why")}</label>
              <Textarea id="open-reason" value={reason} maxLength={500} rows={3} onChange={(event) => { setReason(event.target.value); setFailed("") }} placeholder={t("whyExample", named)} className="mt-2 rounded-xl bg-card text-base" data-testid="open-reason" />
              {failed && <p className="mt-3 text-destructive" role="alert" data-testid="open-failed">{failed}</p>}
              <div className="mt-4 flex flex-wrap gap-2.5">
                <Button type="submit" disabled={busy} className="min-h-12 px-7 text-base font-semibold max-sm:w-full" data-testid="open-run">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("open", named)}</Button>
                <Button asChild variant="outline" className="min-h-12 bg-card px-7 text-base font-semibold max-sm:w-full"><Link href={back}>{t("cancel")}</Link></Button>
              </div>
            </form>
          ) : <p className="mt-6 rounded-2xl bg-muted/60 px-4 py-3 leading-snug text-muted-foreground" data-testid="open-read-only">{t("readOnly")}</p>}
        </section>
        <div className="grid min-w-0 gap-4">
          <Block title={t("instead")} testId="open-instead">
            <ul className="divide-y">{INSTEAD.map(({ id, picture, href }) => (
              <li key={id} className="py-3.5 first:pt-0 last:pb-0"><Link href={href} className="flex items-start gap-3.5 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`instead-${id}`}>
                <Picture name={picture} size="sm" /><span className="min-w-0"><b className="block leading-snug">{t(`ways.${id}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`ways.${id}.text`)}</span></span>
              </Link></li>
            ))}</ul>
          </Block>
          <Block title={t("opened")} testId="open-moves">
            {opening.opened.length === 0 ? <p className="-mt-1.5 text-muted-foreground">{t("nobody")}</p> : <ul className="grid gap-3.5">{opening.opened.map((move) => (
              <li key={move.id} className="border-b pb-3.5 last:border-b-0 last:pb-0"><span className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="leading-snug">{move.authorName || "—"}</b><span className="text-sm text-muted-foreground">{moment(move.at)}</span></span>
                <span className="mt-0.5 block break-words text-sm leading-snug text-muted-foreground">{move.reason}</span></li>
            ))}</ul>}
          </Block>
        </div>
      </div>
    </>,
  )
}

/** Over a document of a closed day: what is still written into it, and the way to open its month. */
export function ClosedDocument({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.monthOpen.document")
  const problemText = useErpProblem()
  const { closed, card, reload } = work
  const { day } = useDays(undefined, true)
  const word = useMonthWords(card?.date ?? "")
  const [number, setNumber] = useState(card?.incomingNumber ?? "")
  const [from, setFrom] = useState(card?.incomingDate ?? "")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  if (!closed || !card) return null
  const month = card.date.slice(0, 7), numbered = card.state === "posted" && work.has("incoming"), changed = number.trim() !== card.incomingNumber || from !== (card.incomingDate ?? "")
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !changed) return
    setBusy(true); setFailed("")
    try { await writeNumber(card.id, number, from); await reload() } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  return (
    <section className={cn(BLOCK, "flex flex-wrap items-start gap-x-6 gap-y-4")} data-testid="document-closed">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3.5"><span className="grid size-11 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><LockKeyhole className="size-5" aria-hidden /></span>
        <div className="min-w-0"><h2 className="text-lg font-extrabold leading-tight">{t("title", { day: day(closed.until) })}</h2>
          <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{t(numbered ? "number" : "nothing")}</p>
          {closed.mayOpen ? <Link href={openAddress(card.legalEntityId, month)} className={cn("mt-1 inline-flex min-h-8 items-center text-sm font-semibold hover:underline", GO)} data-testid="document-open-month">{t("open", { whom: word(month, "whom"), whomFirst: word(month, "whom", true) })}</Link> : <p className="mt-1 text-sm leading-snug text-muted-foreground">{t("ask")}</p>}</div></div>
      {numbered && (
        <form onSubmit={(event) => void save(event)} className="flex min-w-0 flex-1 basis-80 flex-wrap items-end gap-2.5">
          <label className="min-w-0 flex-1 basis-40 text-sm font-semibold">{t("eqaime")}<Input value={number} maxLength={40} placeholder="MT000000000000" autoComplete="off" onChange={(event) => setNumber(event.target.value)} className="mt-1 h-11 rounded-xl bg-card font-semibold tabular-nums" data-testid="closed-number" /></label>
          <label className="min-w-0 basis-44 text-sm font-semibold max-sm:basis-full">{t("from")}<Input type="date" value={from} max={lastDayOf(monthBy(month, 12))} onChange={(event) => setFrom(event.target.value)} className="mt-1 h-11 rounded-xl bg-card tabular-nums" data-testid="closed-from" /></label>
          <Button type="submit" disabled={busy || !changed} className="min-h-11 px-6 font-semibold max-sm:w-full" data-testid="closed-save">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {t("save")}</Button>
          {failed && <p className="basis-full text-destructive" role="alert" data-testid="closed-failed">{failed}</p>}
        </form>
      )}
    </section>
  )
}
/** The number and the day of an e-qaimə by themselves: the books are not touched. */
export const writeNumber = (id: string, incomingNumber: string, incomingDate: string) => warehouseRequest(`/eqaime/numbers/${encodeURIComponent(id)}`, { method: "PATCH", body: { incomingNumber, incomingDate: incomingDate || null } })

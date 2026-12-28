"use client"

/**
 * One invoice that writes itself (owner 2026-12-28, docs/mockups/invoice-monthly): when the next one goes and what it
 * comes to, what may be done with it — a new price, a month passed over, a stop — and every month as a tile: paid, late,
 * passed over, ahead. Below it the next invoice as the customer will read it, how it goes out and until when.
 * A contract's invoices are here too; their price and their end are the contract's.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { ArrowLeft, Check, FileText, Loader2, Pencil } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import { typedNumber } from "@/lib/clm/contract-documents"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { byMonth, type MonthlyCard } from "@/lib/invoices/monthly"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { cn } from "@/lib/utils"
import { askInvoices, Choice, fieldClass, HERO, InvoiceRefused, Labelled, LIGHT, localDay, PANEL, QUIET } from "../board/kit"
import { InvoiceSheet } from "../invoice-sheet"
import { SendWidget, UntilWidget } from "./card-widgets"
import { MonthTiles } from "./month-tiles"
import { resume, useMonthlyWords } from "./words"

export function MonthlyCardPage() {
  const words = useMonthlyWords()
  const { t, money, round, day, inDay, it, from, per, up, refusal } = words
  const params = useParams<{ id: string }>()
  const key = params?.id ?? ""
  const { canWrite } = useInvoiceAccess()
  const modules = useOrgModules()
  const [card, setCard] = useState<MonthlyCard | "none" | "failed" | null>(null)
  const [pricing, setPricing] = useState(false)
  const [busy, setBusy] = useState(false)
  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    try {
      const next = await askInvoices<MonthlyCard>(`/api/v1/invoices/monthly/${encodeURIComponent(key)}`)
      if (mine === asked.current) setCard(next)
    } catch (error) {
      if (mine === asked.current) setCard((before) => (before && typeof before === "object" ? before : error instanceof InvoiceRefused && error.status === 404 ? "none" : "failed"))
    }
  }, [key])
  useEffect(() => { void read() }, [read])

  if (card === null) return <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-56 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-72 animate-pulse rounded-[22px] bg-muted" /></div>
  if (typeof card === "string") return <div className="grid justify-items-center gap-4 py-20 text-center" data-testid="monthly-card-none"><p className="text-muted-foreground">{t(card === "none" ? "card.none" : "failed")}</p>{card === "failed" ? <Button variant="outline" onClick={() => void read()}>{t("again")}</Button> : <Button asChild variant="outline"><Link href="/invoices?view=monthly">{t("back")}</Link></Button>}</div>

  const contract = card.kind === "contract"
  const mine = canWrite && !contract
  const today = !!card.next && card.next <= localDay()
  const next = `/api/v1/recurring-invoices/${card.id}/next`
  /** A press that may be taken back for a while. */
  const act = async (work: () => Promise<unknown>, said: string, back?: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      toast.success(said, back ? { duration: 8000, action: { label: t("undo"), onClick: () => void back().then(() => read(), (error) => toast.error(refusal(error))) } } : undefined)
      await read()
      return true
    } catch (error) { toast.error(refusal(error)); return false } finally { setBusy(false) }
  }
  const skip = (at: string, off: boolean) => act(() => askInvoices(next, "POST", { act: off ? "skip" : "unskip", day: at }), up(t(off ? "skippedToast" : "givenBack", { day: inDay(at) })), () => askInvoices(next, "POST", { act: off ? "unskip" : "skip", day: at }))
  const put = (body: Record<string, unknown>) => askInvoices(`/api/v1/recurring-invoices/${card.id}`, "PUT", body)
  const goOn = async () => {
    setBusy(true)
    try { const went = await resume(card.id); toast.success(went.today ? t("resumedToday") : went.next ? t("resumed", { day: day(went.next) }) : t("until.done")); await read() } catch (error) { toast.error(refusal(error)) } finally { setBusy(false) }
  }
  const headline = card.state === "stopped" ? t("card.stopped") : card.state === "over" ? t("card.over") : today ? t("card.today") : t(card.sends ? "card.goes" : "card.waits", { day: inDay(card.next!) })
  const passed = card.skipped
  const { sheet } = card

  return (
    <div className="grid gap-4 @container" data-testid="monthly-card">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl px-2 text-[15px]"><Link href="/invoices?view=monthly" data-testid="monthly-back"><ArrowLeft aria-hidden />{t("back")}</Link></Button>
        <HelpButton slug="invoices-recurring" variant="label" />
        {mine && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><Link href={`/invoices/recurring/${card.id}/edit`} data-testid="monthly-edit"><Pencil aria-hidden />{t("edit")}</Link></Button>}
      </div>

      <section className={HERO} data-testid="monthly-card-hero">
        <div className="grid gap-6 p-5 @[860px]:grid-cols-[minmax(0,1fr)_minmax(0,300px)] @[860px]:gap-8 @[860px]:p-7">
          <div className="grid content-center justify-items-start gap-2">
            <p className="text-[#dcc9ba] [overflow-wrap:anywhere]">{[card.customer ?? t("noCustomer"), card.what, card.contract && t("contractNumber", { number: card.contract })].filter(Boolean).join(", ")}</p>
            <h1 className="text-balance text-[27px] font-bold leading-[1.15] tracking-tight @[760px]:text-[31px]" data-testid="monthly-headline">{headline}</h1>
            <p className="max-w-[62ch] text-[#dcc9ba]" data-testid="monthly-terms">
              {card.state === "stopped" ? t("card.stoppedText") : card.state === "over" && !contract ? t("card.overText") : up(t("card.terms", { sum: money(card.amount, card.currency), per: per(card), due: card.dueDays > 0 ? t("card.due", { days: card.dueDays }) : t("card.dueNow") }))}
              {card.change && <> <b className="whitespace-nowrap font-semibold text-[#fff8f2]" data-testid="monthly-change">{up(t("card.change", { month: from(card.change.from), sum: money(card.change.amount, card.currency) }))}</b>{card.change.toldAt && ` ${t("card.toldAt", { day: day(card.change.toldAt.slice(0, 10)) })}`}
                {mine && <button type="button" disabled={busy} data-testid="monthly-change-off" onClick={() => void act(() => askInvoices(next, "POST", { act: "price-off" }), t("card.changeOffDone"))} className="ml-2 rounded font-semibold text-[#fff8f2] underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]">{t("card.changeOff")}</button>}</>}
            </p>
            {pricing ? <PriceForm card={card} words={words} onClose={() => setPricing(false)} onSave={async (total, month) => { if (await act(() => askInvoices(next, "POST", { act: "price", total, from: month }), up(t("card.priceDone", { month: from(month), sum: round(total, card.currency) })), card.change ? undefined : () => askInvoices(next, "POST", { act: "price-off" }))) setPricing(false) }} /> : (
              <div className="mt-2 flex w-full flex-wrap gap-2.5">
                {contract ? modules.has("contracts") && <Link href={`/contracts/${card.id}`} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="monthly-contract"><FileText aria-hidden />{t("card.contract")}</Link>
                  : !canWrite ? null
                  : card.state === "stopped" ? <button type="button" disabled={busy} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="monthly-resume" onClick={() => void goOn()}>{t("card.resume")}</button>
                  : card.state === "runs" && <>
                    <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="monthly-price" onClick={() => setPricing(true)}>{t("card.price")}</button>
                    {passed ? <button type="button" disabled={busy} className={cn(QUIET, "max-[480px]:flex-1")} data-testid="monthly-unskip" onClick={() => void skip(passed, false)}>{byMonth(card) ? up(t("card.giveBack", { month: it(passed) })) : t("card.giveBackDay", { day: day(passed) })}</button>
                      : card.canSkip && <button type="button" disabled={busy} className={cn(QUIET, "max-[480px]:flex-1")} data-testid="monthly-skip" onClick={() => void skip(card.next!, true)}>{byMonth(card) ? up(t("card.skip", { month: it(card.next!) })) : t("card.skipDay", { day: day(card.next!) })}</button>}
                    <button type="button" disabled={busy} className={cn(QUIET, "max-[480px]:flex-1")} data-testid="monthly-stop" onClick={() => void act(() => put({ isActive: false }), t("stoppedToast"), () => put({ isActive: true }))}>{t("card.stop")}</button>
                  </>}
              </div>
            )}
          </div>
          <div className="grid content-center gap-1 border-t border-white/15 pt-4 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-7 @[860px]:pt-0" data-testid="monthly-received">
            {card.received.count === 0 ? <p className="text-[#dcc9ba]">{t("card.receivedNone")}</p> : <>
              <p className="text-[#dcc9ba]">{t("card.received", { count: card.received.count })}</p>
              <strong className="whitespace-nowrap text-[34px] font-bold leading-tight tracking-tight tabular-nums">{round(card.received.amount, card.currency)}</strong>
              <p className="text-[#dcc9ba]">{t("card.paid", { count: card.received.paid })}{card.received.late > 0 && <b className="font-semibold text-[#ffb3a8]">, {t("card.late", { count: card.received.late })}</b>}</p>
            </>}
          </div>
        </div>
      </section>

      <MonthTiles card={card} words={words} canWrite={mine} onGiveBack={(at) => void skip(at, false)} />

      <div className="grid items-start gap-4 @[960px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {sheet && <section className="grid justify-items-center rounded-[22px] bg-[#dedad6] p-3 @container @[760px]:p-6 dark:bg-black/40" data-testid="monthly-sheet">
          <InvoiceSheet seller={card.seller} invoice={{ number: "", language: sheet.language, customer: card.customer, customerVoen: null, issueDate: sheet.day, dueDate: sheet.dueDate, currency: card.currency, lines: sheet.lines, subtotal: sheet.subtotal, discount: sheet.discount, vat: sheet.vat, tax: sheet.tax, total: sheet.total, notes: sheet.notes, terms: sheet.terms, footer: null }} />
        </section>}
        <div className="grid gap-4 @[640px]:grid-cols-2 @[960px]:grid-cols-1">
          <SendWidget card={card} words={words} canWrite={mine} onSave={(body, said) => act(() => put(body), said)} />
          <UntilWidget card={card} words={words} canWrite={mine} onSave={(body, said) => act(() => put(body), said)} />
        </div>
      </div>
    </div>
  )
}

function PriceForm({ card, words, onClose, onSave }: { card: MonthlyCard; words: ReturnType<typeof useMonthlyWords>; onClose: () => void; onSave: (total: number, month: string) => Promise<void> }) {
  const { t, from } = words
  const [typed, setTyped] = useState(String(card.amount).replace(".", ","))
  const [month, setMonth] = useState(card.priceMonths[1] ?? card.priceMonths[0] ?? "")
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const total = typedNumber(typed)
  const right = total !== null && Number.isFinite(total) && total > 0
  return (
    <form className="mt-2 grid w-full gap-4" data-testid="monthly-price-form" onSubmit={(event) => { event.preventDefault(); setAsked(true); if (!right || !month) return; setBusy(true); void onSave(total, month).finally(() => setBusy(false)) }}>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <Labelled dark label={`${t("card.newPrice")}, ${card.currency}`} htmlFor="monthly-new-price" problem={asked && !right ? t("card.priceWrong") : null}>
          <input id="monthly-new-price" autoFocus value={typed} inputMode="decimal" autoComplete="off" onFocus={(event) => event.target.select()} onChange={(event) => setTyped(event.target.value)} className={cn(fieldClass(true, asked && !right), "!w-[180px] text-lg font-semibold tabular-nums")} />
        </Labelled>
        <Labelled dark label={t("card.from")}><Choice dark label={t("card.from")} value={month} onChange={setMonth} options={card.priceMonths.map((one) => ({ id: one, label: from(one) }))} /></Labelled>
      </div>
      <p className="text-[14px] text-[#dcc9ba]">{t(card.sheet?.vat ? "card.newPriceText" : "card.newPriceBare")}{(card.sheet?.lines.length ?? 0) > 1 && `. ${t("card.lines")}`}</p>
      <div className="flex flex-wrap gap-2.5">
        <button type="submit" disabled={busy} className={cn(LIGHT, "max-[480px]:flex-1")} data-testid="monthly-price-save">{busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("save")}</button>
        <button type="button" className={cn(QUIET, "max-[480px]:flex-1")} onClick={onClose}>{t("close")}</button>
      </div>
    </form>
  )
}

"use client"

/**
 * One invoice (owner 2026-12-28, docs/mockups/e-qaime): what it waits for, its goods as on the paper, and beside them its
 * payment, a price that moved since the last time, the goods for the warehouse and what the tax registry says of the company.
 */
import { useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { ArrowLeft, ArrowRight, Check, ExternalLink, FileText, Loader2, Search, Unlink } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { HERO, LIGHT } from "@/components/invoices/board/kit"
import { CardWidget } from "@/components/invoices/card/card-widgets"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { billRefusalOf } from "@/lib/finance/e-qaime-analysis"
import type { EQaimeCard } from "@/lib/finance/e-qaime-board-store"
import { stateOf } from "@/lib/finance/e-qaime-risks"
import { FinanceApiError, useAnswerEQaime, useCheckEQaimeParty, useEQaimeCard, useFinanceAccess } from "@/lib/finance/hooks"
import { cn } from "@/lib/utils"
import { EQaimeReceiptCell } from "../e-qaime-receipt-cell"
import { pagePath, payState } from "../pay/kit"
import { EQaimeSheet } from "../pay/pay-document"
import { RISK_TONE, useRiskWords } from "./checks-view"
import { E_QAIME_PATH, invoiceState, LINK, PORTAL_URL, TONE, useEQaimeWords } from "./kit"
import { PayBox } from "./pay-box"

export function EQaimeCardPage() {
  const words = useEQaimeWords()
  const { t } = words
  const id = String(useParams()?.id ?? "")
  const { data: card, error, refetch } = useEQaimeCard(id)
  const { has } = useOrgModules()

  if (!card && !error) return <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-72 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>
  if (!card) {
    const none = error instanceof FinanceApiError && error.code === "NOT_FOUND"
    return <div className="grid justify-items-center gap-4 py-20 text-center" data-testid="eqaime-card-none"><p className="text-muted-foreground">{t(none ? "card.none" : "failed")}</p>{none ? <Button asChild variant="outline"><Link href={E_QAIME_PATH}>{t("title")}</Link></Button> : <Button variant="outline" onClick={() => void refetch()}>{t("again")}</Button>}</div>
  }
  const { row } = card
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="eqaime-card">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl px-2 text-[15px]"><Link href={`${E_QAIME_PATH}${row.direction === "outbox" ? "?side=outbox" : ""}`} data-testid="eqaime-card-back"><ArrowLeft aria-hidden />{t("title")}</Link></Button>
        <span className="max-[480px]:hidden"><HelpButton slug="finance-e-qaime" variant="label" /></span>
        {card.sheet.pdf && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><a href={`/api/finance/e-qaime/${row.id}/pdf`} target="_blank" rel="noreferrer" data-testid="eqaime-pdf"><FileText aria-hidden />PDF</a></Button>}
      </div>
      <CardHero card={card} />
      <div className="grid items-start gap-4 @[900px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] @[900px]:grid-rows-[auto_1fr]">
        <section aria-label={t("card.document")} className="grid justify-items-center gap-3 rounded-[22px] bg-[#dedad6] @[900px]:row-span-2 p-3 @container @[600px]:p-[18px] dark:bg-black/40">
          <EQaimeSheet invoice={card.sheet} />
          {card.comment && <p className="w-full max-w-[680px] whitespace-pre-line px-1 text-[14px] text-[#5d554e] [overflow-wrap:anywhere] dark:text-muted-foreground"><b className="font-semibold">{t("card.comment")}</b> {card.comment}</p>}
        </section>
        {/* On a phone the question stands before the paper it is about. */}
        {row.direction === "inbox" && row.group !== "off" && <PaymentWidget card={card} className={row.group === "pay" ? "order-first @[900px]:order-none" : undefined} />}
        <div className="grid min-w-0 gap-4 @[900px]:col-start-2">
          {card.prices.length > 0 && <PriceWidget card={card} />}
          {has("warehouse") && row.direction === "inbox" && (row.receipt || (card.goods && billRefusalOf(row) === null)) && (
            <CardWidget testId="card-goods" icon="/icons/modules/warehouse.svg" title={t("card.goods")}>
              <p className="text-[15px] text-muted-foreground">{t(row.receipt ? "card.goodsIn" : "card.goodsOut")}</p>
              <div className="flex flex-wrap gap-2"><EQaimeReceiptCell row={{ ...row, goods: card.goods }} /></div>
            </CardWidget>
          )}
          {row.party.voen && <CompanyWidget card={card} onChecked={() => void refetch()} />}
        </div>
      </div>
    </div>
  )
}

function CardHero({ card }: { card: EQaimeCard }) {
  const words = useEQaimeWords()
  const { t, money, day } = words
  const { canWrite } = useFinanceAccess()
  const { row } = card
  const state = invoiceState(row, words)
  const title = row.group === "answer" ? t("card.waits", { days: row.days }) : row.group === "pay" ? t("card.unpaid") : row.group === "refused" ? t("card.refused") : row.group === "sent" ? t("card.noAnswer", { days: row.days }) : state.title
  const sub = row.group === "answer" ? t("card.waitsText") : row.group === "pay" ? t("card.unpaidText") : row.group === "refused" ? t("groupText.refused") : row.group === "sent" ? "" : state.sub
  const paid = row.pay?.group === "paid"
  const step = row.group === "answer" ? 1 : row.group === "pay" ? 2 : paid ? 4 : 3
  const way = row.direction === "inbox" && row.group !== "off" && billRefusalOf(row) === null && (row.group !== "done" || (!!row.pay && row.pay.group !== "off")) ? [
    { id: "came", sub: day(row.day) }, { id: "agreed", sub: "" }, { id: "written", sub: row.pay?.dueDate && !paid ? day(row.pay.dueDate) : "" }, { id: "paid", sub: paid && row.pay?.payment ? day(row.pay.payment.at) : "" },
  ] : null
  const letters = row.party.name.replace(/[«»"“”„]/g, "").trim().split(/\s+/).filter(Boolean).map((part) => [...part][0]).join("").slice(0, 2).toLocaleUpperCase("az") || "?"
  return (
    <section className={HERO} data-testid="eqaime-card-hero" data-group={row.group}>
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[760px]:gap-7 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,370px)] @[1010px]:p-7">
        <div className="grid content-start gap-2">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-2xl bg-[#ffdcc4] text-lg font-bold text-[#7a2c03]">{letters}</span>
            <div className="min-w-0"><h1 className="text-[21px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]">{row.party.companyId ? <Link href={`/companies/${row.party.companyId}`} className="underline-offset-4 hover:underline">{row.party.name}</Link> : row.party.name}</h1><p className="text-[14.5px] text-[#dcc9ba] [overflow-wrap:anywhere]">{t(`card.${row.direction}`)} {row.number}</p></div>
          </div>
          <h2 className="mt-2 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]" data-testid="eqaime-card-state">{title}</h2>
          {sub && <p className="max-w-[60ch] text-balance text-[#dcc9ba] [overflow-wrap:anywhere]">{sub}</p>}
          <div className="mt-2 flex flex-wrap gap-2.5 empty:hidden">
            {canWrite && (row.group === "answer" || row.group === "refused") && <a href={PORTAL_URL} target="_blank" rel="noopener noreferrer" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="card-portal"><ExternalLink aria-hidden />{t(row.group === "answer" ? "hero.answer" : "card.fix")}</a>}
            {row.pay && row.group === "done" && <Link href={pagePath(row.pay.key)} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="card-payment"><ArrowRight aria-hidden />{t("card.openPayment")}</Link>}
          </div>
        </div>
        <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
          <span className="font-medium text-[#dcc9ba]">{t("card.total")}</span>
          <strong className="whitespace-nowrap text-[36px] font-bold leading-none tracking-[-0.035em] tabular-nums @[1010px]:text-[40px]" data-testid="eqaime-card-total">{money(row.total)}</strong>
          <dl className="mt-1 grid grid-cols-2 gap-x-4 text-sm tabular-nums"><div><dt className="text-[#dcc9ba]">{t("card.net")}</dt><dd className="font-semibold">{money(row.net)}</dd></div><div><dt className="text-[#dcc9ba]">{t("card.vat")}</dt><dd className="font-semibold">{money(row.vat)}</dd></div></dl>
        </div>
      </div>
      {way && (
        <ol className="grid grid-cols-4 gap-[3px] bg-black/20" aria-label={t("way.name")} data-testid="eqaime-way">
          {way.map((one, index) => {
            const [passed, here] = [index < step, index === step]
            return (
              <li key={one.id} aria-current={here ? "step" : undefined} className={cn("-mr-[11px] flex min-h-[52px] items-center justify-center gap-2.5 bg-white/[0.07] px-3 py-1.5 text-center text-[12.5px] font-semibold leading-tight max-[480px]:pl-3 max-[480px]:pr-1 max-[480px]:text-[11.5px] max-[480px]:tracking-tight text-[#dcc9ba] last:mr-0 @[760px]:px-6 @[760px]:text-[15px]", passed && "bg-[#1d5a41] text-[#d9f5e6]", here && "bg-[#ffe3cf] text-[#5a2003]")} style={{ clipPath: `polygon(0 0, calc(100% - ${index === 3 ? 0 : 12}px) 0, 100% 50%, calc(100% - ${index === 3 ? 0 : 12}px) 100%, 0 100%, ${index === 0 ? 0 : 12}px 50%)` }}>
                {passed && <Check className="hidden h-[18px] w-[18px] shrink-0 @[760px]:block" aria-hidden />}
                <span>{t(`way.${here ? "now" : "step"}.${one.id}`)}{one.sub && <small className="block text-[12px] font-medium opacity-85 @[760px]:text-[13px]">{one.sub}</small>}</span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

function PaymentWidget({ card, className }: { card: EQaimeCard; className?: string }) {
  const words = useEQaimeWords()
  const { t } = words
  const { canWrite } = useFinanceAccess()
  const answer = useAnswerEQaime()
  const { row } = card
  const back = async (what: { move: "show" } | { back: true; keep: true }) => {
    try { await answer.mutateAsync({ id: row.id, ...what }); toast.success(t("undone")) } catch (error) { toast.error(words.refusal(error)) }
  }
  const state = row.pay ? payState(row.pay, words.pay) : null
  return (
    <CardWidget testId="card-pay" className={className} icon="/icons/accounting/pay.svg" title={t(row.group !== "pay" ? "card.payment" : row.similar ? "card.isWritten" : "card.write")}>
      {row.group === "pay" ? (canWrite ? <PayBox key={row.similar?.id ?? "new"} row={row} onDone={() => undefined} /> : <p className="text-[15px] text-muted-foreground">{t("card.readOnly")}</p>)
        : row.pay && state ? <>
          <p><b className={cn("block text-[16px] font-semibold", TONE[state.tone])}>{state.title}</b>{state.sub && <span className="text-[14.5px] text-muted-foreground">{state.sub}</span>}</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1"><Link href={pagePath(row.pay.key)} className={LINK}>{t("card.openPayment")}</Link>{card.tied && canWrite && <button type="button" className={LINK} disabled={answer.isPending} data-testid="card-untie" onClick={() => void back({ back: true, keep: true })}><Unlink className="h-4 w-4" aria-hidden />{t("card.untie", { number: row.pay.number })}</button>}</div>
        </>
        : row.group === "answer" ? <p className="text-[15px] leading-snug text-muted-foreground">{t("card.afterAnswer")}</p>
        : <>
          <p className="text-[15px] leading-snug text-muted-foreground">{t(row.received ? "card.receivedText" : row.hidden ? "card.asideText" : "card.nothingText")}</p>
          {row.hidden && !row.received && canWrite && <button type="button" className={LINK} disabled={answer.isPending} data-testid="card-show" onClick={() => void back({ move: "show" })}>{t("card.stillPay")}</button>}
        </>}
    </CardWidget>
  )
}

function PriceWidget({ card }: { card: EQaimeCard }) {
  const { t, price, percent, day } = useEQaimeWords()
  return (
    <CardWidget testId="card-prices" icon="/icons/accounting/tax.svg" title={t(card.prices.every((one) => one.change > 0) ? "card.pricesUp" : card.prices.every((one) => one.change < 0) ? "card.pricesDown" : "card.prices")}>
      <ul className="grid divide-y">
        {card.prices.slice(0, 4).map((one) => (
          <li key={`${one.product}|${one.unit}`} className="grid gap-0.5 py-2.5 first:pt-0 last:pb-0">
            <b className="font-semibold leading-snug [overflow-wrap:anywhere]">{one.product}</b>
            <p className="flex flex-wrap items-center gap-x-2 font-semibold tabular-nums"><span className="text-muted-foreground">{price(one.before)}</span><ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden /><span className="whitespace-nowrap">{price(one.now)} ₼{one.unit && ` / ${one.unit}`}</span><span className={one.change > 0 ? TONE.bad : TONE.good}>{one.change > 0 ? "+" : "−"}{percent(one.change)}%</span></p>
            <span className="text-[13.5px] text-muted-foreground">{t("card.lastBought", { day: day(one.beforeDay) })}</span>
          </li>
        ))}
      </ul>
      {card.prices.length > 4 && <p className="text-[14px] text-muted-foreground">{t("card.morePrices", { count: card.prices.length - 4 })}</p>}
    </CardWidget>
  )
}

function CompanyWidget({ card, onChecked }: { card: EQaimeCard; onChecked: () => void }) {
  const words = useEQaimeWords()
  const { t, day } = words
  const said = useRiskWords()
  const { canWrite } = useFinanceAccess()
  const ask = useCheckEQaimeParty()
  const [asking, setAsking] = useState(false)
  const { state, reasons } = stateOf(card.check)
  const voen = card.row.party.voen!
  const check = async () => {
    setAsking(true)
    try { await ask(voen); onChecked() } catch (error) { toast.error(t(error instanceof FinanceApiError && error.code === "NOT_IN_REGISTRY" ? "risk.notFound" : "risk.silent")) } finally { setAsking(false) }
  }
  return (
    <CardWidget testId="card-company" icon="/icons/kabinet/approvals.svg" title={t("card.company")}>
      <p><b className={cn("block text-[16px] font-semibold", TONE[RISK_TONE[state]])}>{t(`risk.state.${state}`)}</b><span className="text-[14.5px] leading-snug text-muted-foreground">{state === "unchecked" ? t("card.companyText") : said({ state, reasons })}{card.check && `. ${t(card.old ? "risk.checkedOld" : "risk.checkedOn", { day: day(card.check.checkedAt) })}`}</span></p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {canWrite && (state === "unchecked" || card.old) && <Button variant="outline" className="h-10 !rounded-xl" disabled={asking} data-testid="card-check" onClick={() => void check()}>{asking ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}{t(asking ? "risk.asking" : state === "unchecked" ? "card.checkNow" : "card.checkAgain")}</Button>}
        {state !== "unchecked" && <Link href={`${E_QAIME_PATH}?view=checks&voen=${voen}`} className={LINK}>{t("card.seeCheck")}</Link>}
      </div>
    </CardWidget>
  )
}

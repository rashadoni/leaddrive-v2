"use client"

/** One auction, live: the lowest price and the clock on the band, how it fell, who stands where, and the choice when the time is over. */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Ban, Copy, Loader2, MessageCircle, RotateCw, ShoppingCart, Trophy } from "lucide-react"
import { toast } from "sonner"
import { Badge, Tag } from "@/components/erp/work-parts"
import { HelpButton } from "@/components/help/help-button"
import { waDigits } from "@/components/procurement/request-card/invite-tile"
import { TENDERS_ADDRESS, TenderRefusal } from "@/components/procurement/tender/parts"
import { MoreActions } from "@/components/record-actions/record-actions"
import { ContractLine } from "@/components/procurement/contract-line"
import { Block, HERO, LIGHT, QUIET, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { cn } from "@/lib/utils"
import type { AuctionCard as Card } from "@/lib/procurement/auction/rules"
import type { AuctionAct } from "@/lib/procurement/auction/store"
import { clockText, useLeft } from "./clock"
import { auctionRequest, useAuctionRefusal } from "./parts"

type Answer = Card & { mayWrite: boolean; sums: boolean }
const FIELD = "min-h-[50px] w-full rounded-xl border-0 bg-[#fff8f1] px-3.5 text-base text-[#2a1c12] placeholder:text-[#8a7566] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"

export function AuctionCardPage({ id }: { id: string }) {
  const t = useTranslations("procurement.auctions"), refusal = useAuctionRefusal()
  const [card, setCard] = useState<Answer | null>(null), [problem, setProblem] = useState<"missing" | "failed" | null>(null), reads = useRef(0)
  const load = useCallback(() => {
    const read = ++reads.current
    auctionRequest<Answer>(`auctions/${id}`).then((next) => { if (read === reads.current) { setCard(next); setProblem(null) } }, (error) => { if (read === reads.current) setProblem(error instanceof TenderRefusal && error.code === "NOT_FOUND" ? "missing" : "failed") })
  }, [id])
  const live = card?.stage === "running" || card?.stage === "before"
  useEffect(() => { load() }, [load])
  // Prices move while one looks: every three seconds, only while the tab is seen.
  useEffect(() => (live ? startVisibleInterval(load, card?.stage === "before" ? 15_000 : 3000) : undefined), [live, card?.stage, load])
  const back = <Link href={TENDERS_ADDRESS} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{t("back")}</Link>
  if (!card) return problem ? <div className="grid justify-items-center gap-3 py-16 text-center text-muted-foreground" data-testid={`auction-${problem}`}><p>{t(problem)}</p>{problem === "failed" && <Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button>}{back}</div> : <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
  return <Live card={card} load={load} back={back} refusal={refusal} />
}

function Live({ card, load, back, refusal }: { card: Answer; load: () => void; back: React.ReactNode; refusal: (error: unknown) => string }) {
  const t = useTranslations("procurement.auctions"), locale = useLocale(), { moment } = useCardDays(), left = useLeft(card.stage === "before" ? card.startAt : card.endsAt, card.now)
  const [ask, setAsk] = useState<{ inviteId: string; name: string; total: number; first: boolean } | "cancel" | null>(null), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [said, setSaid] = useState("")
  const over = useRef(false)
  // The clock has run out here: the server says what became of it.
  useEffect(() => { if (left > 0) { over.current = false; return } if (!over.current && (card.stage === "running" || card.stage === "before")) { over.current = true; load() } }, [left, card.stage, load])
  const { stage } = card, money = (value: number) => sumText(value, card.currency, locale), choosing = stage === "ended" && card.mayWrite, best = card.suppliers.find((one) => one.place === 1)
  const run = async (act: AuctionAct, done: string) => { setBusy(true); setSaid(""); try { await auctionRequest(`auctions/${card.id}`, "PATCH", act); toast.success(done); setAsk(null) } catch (error) { setSaid(refusal(error)) } finally { setBusy(false); load() } }
  const choose = (one: Answer["suppliers"][number]) => { setAsk({ inviteId: one.inviteId, name: one.name, total: one.total!, first: one.place === 1 }); setReason(""); setSaid(""); window.scrollTo?.({ top: 0, behavior: "smooth" }) }
  const needs = ask === "cancel" || (ask !== null && !ask.first)
  const copy = async (link: string) => { try { await navigator.clipboard.writeText(link); toast.success(t("copied")) } catch { window.prompt(t("copyByHand"), link) } }
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="auction-card">
      <div className="flex flex-wrap items-center justify-between gap-2">{back}<div className="flex items-center gap-2"><HelpButton slug="procurement-tenders" variant="label" />{card.mayWrite && ["before", "running", "ended", "empty"].includes(stage) && <MoreActions className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap" items={[{ id: "cancel", icon: <Ban />, label: t("act.cancel"), sub: t("cancelSub"), danger: true, testId: "auction-more-cancel", onClick: () => { setAsk("cancel"); setReason(""); setSaid("") } }]} />}</div></div>
      <section className={HERO} data-testid="auction-hero" data-stage={stage}>
        <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[760px]:gap-8 @[760px]:p-6">
          <div className="grid content-start gap-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h1 className="text-[21px] font-bold leading-tight [overflow-wrap:anywhere]">{card.title}</h1><span className="inline-flex rounded-full bg-[#ffdcc4] px-2.5 py-0.5 text-[0.8rem] font-semibold text-[#6b2703]">{t(`stage.${stage}`)}</span></div>
            <p className="text-sm text-[#dcc9ba]">{card.number} · <Link href={`/procurement/requests/${card.request.id}`} className="font-medium text-[#ffcfae] underline-offset-4 hover:underline">{card.request.number}</Link> · {t("stepLine", { step: card.stepPct })}</p>
            {ask ? (
              <form className="mt-1 grid max-w-[600px] gap-3" data-testid="auction-ask" onSubmit={(event) => { event.preventDefault(); if (busy || (needs && !reason.trim())) return; void (ask === "cancel" ? run({ act: "cancel", reason: reason.trim() }, t("done.cancel")) : run({ act: "decide", inviteId: ask.inviteId, reason: reason.trim() || null }, t("done.decide"))) }} onKeyDown={(event) => { if (event.key === "Escape") setAsk(null) }}>
                <p className="text-[22px] font-bold leading-tight">{ask === "cancel" ? t("ask.cancel") : t("ask.decide", { name: ask.name, sum: money(ask.total) })}</p>
                <p className="text-[#dcc9ba]">{t(ask === "cancel" ? "ask.cancelText" : ask.first ? "ask.decideText" : "ask.whyNotBest")}</p>
                {needs && <input autoFocus aria-label={t("reason")} placeholder={t("reason")} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} className={FIELD} data-testid="auction-reason" />}
                {said && <p role="alert" className="font-semibold text-[#ffb3a8]" data-testid="auction-ask-problem">{said}</p>}
                <div className="flex flex-wrap gap-2.5"><button type="submit" disabled={busy || (needs && !reason.trim())} className={LIGHT} data-testid="auction-ask-yes">{busy ? <Loader2 className="animate-spin" aria-hidden /> : ask !== "cancel" && <ShoppingCart aria-hidden />}{t(ask === "cancel" ? "ask.cancelYes" : "ask.decideYes")}</button><button type="button" className={QUIET} onClick={() => setAsk(null)}>{t("no")}</button></div>
              </form>
            ) : card.best !== null ? <>
              <p className="mt-1 text-[#dcc9ba]">{t(stage === "decided" ? "endedAt" : "lowest")}</p>
              <p className="text-[38px] font-bold leading-none tracking-tight tabular-nums @[760px]:text-[48px]" data-testid="auction-best">{money(card.best)}</p>
              <p className="text-[#dcc9ba]" data-testid="auction-saved">{card.saved ? t("saved", { sum: money(card.saved) }) : t("noSteps")}</p>
              {choosing && best && <div className="mt-2"><button type="button" className={cn(LIGHT, "max-[480px]:w-full")} onClick={() => choose(best)} data-testid="auction-act-decide"><Trophy aria-hidden />{t("act.decide", { name: best.name })}</button></div>}
            </> : <>
              <p className="mt-1 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]" data-testid="auction-state">{t(`state.${stage}`)}</p>
              <p className="max-w-[60ch] text-[#dcc9ba]">{stage === "cancelled" ? card.reason : t(`says.${stage}`)}</p>
              {stage === "empty" && card.mayWrite && <div className="mt-2"><Link href={`/procurement/auctions/new?request=${card.request.id}`} className={LIGHT}><RotateCw aria-hidden />{t("act.again")}</Link></div>}
            </>}
            {stage === "decided" && card.order && !ask && <div className="mt-2"><Link href={`/procurement/orders/${card.order.id}`} className={LIGHT} data-testid="auction-order"><ShoppingCart aria-hidden />{t("act.order", { number: card.order.number })}</Link></div>}
          </div>
          <div className="grid content-center gap-2 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
            {stage === "running" || stage === "before" ? <><span className="text-[#dcc9ba]">{t(stage === "before" ? "startsIn" : "left")}</span><b className={cn("text-[38px] leading-none tabular-nums", stage === "running" && left < 300_000 && "text-[#ffb3a8]")} data-testid="auction-clock">{clockText(left)}</b><span className="text-sm text-[#dcc9ba]">{stage === "before" ? moment(card.startAt) : t("extendRule", { count: card.extendMinutes })}</span></> : <><span className="text-[#dcc9ba]">{t("over")}</span><b className="text-xl">{moment(card.closedAt && Date.parse(card.closedAt) < Date.parse(card.endsAt) ? card.closedAt : card.endsAt)}</b></>}
            <span className="mt-1 flex justify-between gap-3 text-sm"><span className="text-[#dcc9ba]">{t("bidders")}</span><b>{card.bidders} / {card.asked}</b></span>
            {card.extended > 0 && <span className="flex justify-between gap-3 text-sm"><span className="text-[#dcc9ba]">{t("extended")}</span><b>{card.extended}</b></span>}
          </div>
        </div>
      </section>

      {card.history.length > 1 && <Block title={t("fall")} testId="auction-chart"><Fall card={card} money={money} moment={moment} /></Block>}
      <Block title={t("who")} testId="auction-suppliers">
        <ol className="grid grid-cols-[minmax(0,1fr)] gap-3 @[760px]:grid-cols-2">{card.suppliers.map((one) => (
          <li key={one.inviteId} className={cn("grid content-start gap-3 rounded-2xl border p-3.5", (one.won || (one.place === 1 && stage !== "decided")) && "border-2 border-primary")} data-testid={`auction-supplier-${one.supplierId}`}>
            <div className="flex items-start gap-3"><Badge name={one.name} round /><div className="min-w-0 flex-1"><Link href={`/procurement/suppliers/${one.supplierId}`} className="font-bold leading-snug underline-offset-4 hover:underline [overflow-wrap:anywhere]">{one.name}</Link><span className="block text-sm text-muted-foreground">{one.bids ? t("bids", { count: one.bids }) : t(one.declined ? "declined" : one.opened ? "opened" : "notOpened")}</span></div>
              {one.total !== null && <span className="shrink-0 text-right"><b className="block text-lg leading-tight tabular-nums">{money(one.total)}</b>{one.first !== one.total && <span className="text-sm text-muted-foreground line-through tabular-nums">{money(one.first!)}</span>}</span>}</div>
            {(one.won || one.place === 1 || one.block) && <span className="flex flex-wrap gap-2">{one.won ? <Tag tone="good">{t("won")}</Tag> : one.place === 1 && stage !== "decided" && <Tag tone="good">{t("leads")}</Tag>}{one.block && <Tag tone="bad">{t(`block.${one.block}`)}</Tag>}</span>}
            {choosing && one.place !== null && one.place > 1 && <Button variant="outline" className="h-11 rounded-xl" onClick={() => choose(one)} data-testid={`auction-choose-${one.supplierId}`}>{t("choose")}</Button>}
            {card.mayWrite && one.link && !one.bids && (stage === "before" || stage === "running") && <span className="flex flex-wrap gap-2"><Button variant="outline" asChild className="h-11 flex-1 rounded-xl"><a href={`https://wa.me/${waDigits(one.phone) ?? ""}?text=${encodeURIComponent(t("whatsapp", { title: card.title, when: moment(card.startAt), link: one.link }))}`} target="_blank" rel="noreferrer"><MessageCircle className="mr-2 size-4" />WhatsApp</a></Button><Button variant="outline" className="h-11 flex-1 rounded-xl" onClick={() => void copy(one.link!)}><Copy className="mr-2 size-4" />{t("copy")}</Button></span>}
          </li>
        ))}</ol>
      </Block>
      <div className="grid items-start gap-4 @[900px]:grid-cols-2">
        {stage === "decided" && card.contract && <Block title={t("contract")}><ContractLine contract={card.contract} party={card.suppliers.find((one) => one.won)?.name ?? null} /></Block>}
        {card.history.length > 0 && <Block title={t("history")} testId="auction-history"><ol className="grid gap-2.5">{[...card.history].reverse().slice(0, 30).map((one, index) => <li key={index} className="flex items-baseline justify-between gap-3 border-l-2 pl-3"><span className="min-w-0"><b className="block leading-snug [overflow-wrap:anywhere]">{one.name}</b><span className="text-sm text-muted-foreground">{moment(one.at)}</span></span><b className="shrink-0 tabular-nums">{money(one.total)}</b></li>)}</ol></Block>}
        <Block title={t("what")}><ul className="divide-y">{card.items.map((one, index) => <li key={index} className="flex justify-between gap-3 py-2.5 first:pt-0 last:pb-0"><span className="[overflow-wrap:anywhere]">{one.name}</span><b className="shrink-0 tabular-nums">{one.quantity} {one.unit ?? ""}</b></li>)}</ul></Block>
      </div>
    </div>
  )
}

/** The lowest price as a staircase, every bid a dot. */
function Fall({ card, money, moment }: { card: Answer; money: (value: number) => string; moment: (value: string) => string }) {
  const t = useTranslations("procurement.auctions"), W = 880, H = 200, from = Date.parse(card.startAt), to = Math.max(from + 60_000, card.stage === "running" ? Date.parse(card.now) : Date.parse(card.history.at(-1)!.at))
  const all = card.history.map((one) => one.total), high = Math.max(...all), low = Math.min(...all), span = high - low || high * 0.02
  const x = (at: string) => 8 + ((Math.max(from, Date.parse(at)) - from) / (to - from)) * (W - 16), y = (value: number) => 12 + ((high - value) / span) * (H - 24)
  let best = Infinity, line = ""
  for (const one of card.history) if (one.total < best) { line += line ? ` H${x(one.at).toFixed(1)} V${y(one.total).toFixed(1)}` : `M${x(one.at).toFixed(1)} ${y(one.total).toFixed(1)}`; best = one.total }
  line += ` H${W - 8}`
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-h-64" role="img" aria-label={t("fallText", { from: money(high), to: money(low) })}>
        <path d={`${line} V${H} H${line.slice(1).split(" ")[0]} Z`} className="fill-primary/10" /><path d={line} fill="none" strokeWidth="3" strokeLinejoin="round" className="stroke-primary" />
        {card.history.map((one, index) => <circle key={index} cx={x(one.at)} cy={y(one.total)} r="5" strokeWidth="2.5" className="fill-card stroke-primary"><title>{`${one.name}: ${money(one.total)}, ${moment(one.at)}`}</title></circle>)}
      </svg>
      <figcaption className="mt-1 flex justify-between gap-3 text-sm text-muted-foreground"><span className="tabular-nums">{t("highest")} {money(high)}</span><span className="tabular-nums">{t("lowestShort")} <b className="text-foreground">{money(low)}</b></span></figcaption>
    </figure>
  )
}

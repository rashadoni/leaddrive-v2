"use client"

/**
 * One tender: the dark band says where it stands and what to do now; below — whom we asked, their questions, the envelopes lot by
 * lot with stars to press, the decision and everything that happened. Before the opening the server sends no price at all.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Ban, CalendarClock, Check, FileDown, Loader2, Lock, MailOpen, Megaphone, Paperclip, RotateCw, ShoppingCart, Star, Trophy, Undo2, UserX } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Badge, Pill } from "@/components/erp/work-parts"
import { ContractLine } from "@/components/procurement/contract-line"
import { AnswersSideBySide } from "@/components/procurement/info/questions"
import { InviteTile } from "@/components/procurement/request-card/invite-tile"
import { MoreActions } from "@/components/record-actions/record-actions"
import { Block, HERO, LIGHT, QUIET, localDay, sumText, useCardDays } from "@/components/record-card/look"
import { RecordWay } from "@/components/record-card/way"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { isUnsealed, type LotRow, type TenderStage } from "@/lib/procurement/tender/rules"
import type { TenderAct, TenderCard as Card } from "@/lib/procurement/tender/store"
import { StageTag, TENDERS_ADDRESS, TenderRefusal, Weights, colourOf, tenderRequest, useTenderRefusal } from "./parts"

type Answer = Card & { mayWrite: boolean; mayJudge: boolean; sums: boolean }
type Ask = "extend" | "say" | "cancel" | "withdraw" | "decide" | { out: string; name: string }
interface Pick { bidId: string | null; reason: string }
const FIELD = "min-h-[50px] w-full rounded-xl border-0 bg-[#fff8f1] px-3.5 py-2.5 text-base text-[#2a1c12] placeholder:text-[#8a7566] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"
const WAY = ["collecting", "waiting", "opened", "decided", "done"] as const
const PLACE: Record<TenderStage, number> = { collecting: 0, waiting: 1, empty: 1, opened: 2, decided: 3, done: 4, cancelled: 4 }

export function TenderCardPage({ id }: { id: string }) {
  const t = useTranslations("procurement.tenders"), ta = useTranslations("procurement.ask"), locale = useLocale(), refusal = useTenderRefusal(), { day, moment } = useCardDays()
  const [card, setCard] = useState<Answer | null>(null), [problem, setProblem] = useState<"missing" | "failed" | null>(null), [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null), [text, setText] = useState(""), [when, setWhen] = useState(""), [said, setSaid] = useState(""), [picks, setPicks] = useState<Record<string, Pick>>({}), [reply, setReply] = useState<Record<string, string>>({})
  const reads = useRef(0), band = useRef<HTMLElement>(null)
  const load = useCallback(() => {
    const read = ++reads.current
    tenderRequest<Answer>(`tenders/${id}`).then((next) => { if (read === reads.current) { setCard(next); setProblem(null) } }, (error) => { if (read === reads.current) setProblem(error instanceof TenderRefusal && error.code === "NOT_FOUND" ? "missing" : "failed") })
  }, [id])
  useEffect(() => { load() }, [load])
  const open = (what: Ask) => { setAsk(what); setText(""); setSaid(""); setWhen(""); band.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }) }
  const run = async (act: TenderAct, done?: string): Promise<boolean> => {
    setBusy(true); setSaid("")
    try { await tenderRequest(`tenders/${id}`, "PATCH", act); if (done) toast.success(done); setAsk(null); return true } catch (error) { const words = refusal(error); setSaid(words); if (!ask) toast.error(words); return false } finally { setBusy(false); load() }
  }
  const back = <Link href={TENDERS_ADDRESS} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{t("title")}</Link>
  if (!card) return problem ? <div className="grid justify-items-center gap-3 py-16 text-center text-muted-foreground" data-testid={`tender-${problem}`}><p>{t(problem)}</p>{problem === "failed" && <Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button>}{back}</div> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>

  const { stage, mayWrite } = card, localDue = new Date(card.dueAt).toLocaleDateString("en-CA"), answered = card.invites.filter((one) => one.state === "answered").length
  const seen = isUnsealed(stage) && card.sums, judging = stage === "opened" && card.sums, waiting = card.questions.filter((one) => one.answer === null).length
  const people = card.criteria.filter((one) => one.kind === "people")
  // Judged to the end: every lot has points for everybody it compares.
  const judged = seen && card.lots.every((lot) => lot.rows.every((row) => row.whyNot || row.total !== null))
  const pickOf = (lotId: string): Pick => picks[lotId] ?? { bidId: card.lots.find((lot) => lot.id === lotId)!.rows.find((row) => row.best)?.bidId ?? null, reason: "" }
  const needsReason = (lotId: string) => { const pick = pickOf(lotId); return pick.bidId === null || !card.lots.find((lot) => lot.id === lotId)!.rows.find((row) => row.bidId === pick.bidId)?.best }
  const pick = (lotId: string, part: Partial<Pick>) => setPicks((now) => ({ ...now, [lotId]: { ...pickOf(lotId), ...part } }))
  const lacking = card.lots.some((lot) => needsReason(lot.id) && !pickOf(lot.id).reason.trim())

  const act = (key: string, icon: ReactNode, onClick: () => void, first = true) => <button key={key} type="button" disabled={busy} className={first ? cn(LIGHT, "max-[480px]:w-full") : QUIET} onClick={onClick} data-testid={`tender-act-${key}`}>{icon}{t(`act.${key}` as never)}</button>
  const acts: ReactNode[] = !mayWrite ? [] : stage === "collecting" ? [act("extend", <CalendarClock aria-hidden />, () => open("extend")), act("say", <Megaphone aria-hidden />, () => open("say"), false)]
    : stage === "waiting" ? [act("open", <MailOpen aria-hidden />, () => void run({ act: "open" }, t("done.open")))]
    : stage === "opened" && judged ? [act("decide", <Trophy aria-hidden />, () => open("decide"))]
    : stage === "decided" ? [...(card.pauseOver ? [act("order", <ShoppingCart aria-hidden />, () => void run({ act: "order" }, t("done.order")))] : []), act("withdraw", <Undo2 aria-hidden />, () => open("withdraw"), !card.pauseOver)]
    : stage === "empty" ? [<Link key="again" href={`${TENDERS_ADDRESS}/new?request=${card.request.id}`} className={LIGHT} data-testid="tender-act-again"><RotateCw aria-hidden />{t("act.again")}</Link>] : []
  const sub = stage === "collecting" ? t("says.collecting", { when: moment(card.dueAt), count: answered, all: card.invites.length }) : stage === "waiting" ? t("says.waiting", { count: answered })
    : stage === "opened" ? t(!card.sums ? "says.noSums" : judged ? "says.judged" : "says.opened") : stage === "decided" ? (card.pauseOver ? t("says.canOrder") : t("says.pause", { day: day(new Date(card.pauseUntil!).toLocaleDateString("en-CA")) })) : stage === "cancelled" ? card.cancelReason ?? "" : t(`says.${stage}`)
  const yes = () => {
    if (!ask) return
    if (typeof ask === "object") void run({ act: "out", bidId: ask.out, reason: text }, t("done.out"))
    else if (ask === "extend") void run({ act: "extend", dueDay: when }, t("done.extend"))
    else if (ask === "decide") void run({ act: "decide", awards: card.lots.map((lot) => { const own = pickOf(lot.id); return { lotId: lot.id, bidId: own.bidId, reason: needsReason(lot.id) ? own.reason.trim() || null : null } }) }, t("done.decide"))
    else void run({ act: ask, ...(ask === "say" ? { text } : { reason: text }) } as TenderAct, t(`done.${ask}`))
  }
  const key = ask && (typeof ask === "object" ? "out" : ask)
  const ended = stage === "cancelled"

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="tender-card">
      <div className="flex flex-wrap items-center justify-between gap-2">{back}<div className="flex flex-wrap items-center gap-2"><HelpButton slug="procurement-tenders" variant="label" />{card.sums && <Button variant="outline" asChild className="h-11 rounded-xl px-3"><a href={`/api/v1/procurement/tenders/${id}/protocol?lang=${locale}`} data-testid="tender-protocol"><FileDown className="mr-1.5 size-4" />{t("protocol")}</a></Button>}
        {mayWrite && !["done", "cancelled"].includes(stage) && <MoreActions className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap" items={[{ id: "cancel", icon: <Ban />, label: t("act.cancel"), sub: t("cancelSub"), danger: true, testId: "tender-more-cancel", onClick: () => open("cancel") }]} />}</div></div>

      <section ref={band} className={cn(HERO, "scroll-mt-24")} data-testid="tender-hero" data-stage={stage}>
        <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[760px]:gap-8 @[760px]:p-6">
          <div className="grid content-start gap-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h1 className="text-[21px] font-bold leading-tight [overflow-wrap:anywhere]" data-testid="tender-title">{card.title}</h1><StageTag stage={stage} onBand /></div>
            <p className="text-sm text-[#dcc9ba]">{card.number} · <Link href={`/procurement/requests/${card.request.id}`} className="font-medium text-[#ffcfae] underline-offset-4 hover:underline">{card.request.number}</Link>{card.createdBy && ` · ${card.createdBy}`}</p>
            {key ? (
              <form className="mt-1 grid max-w-[640px] gap-3" data-testid="tender-ask" data-ask={key} onSubmit={(event) => { event.preventDefault(); if (!busy) yes() }} onKeyDown={(event) => { if (event.key === "Escape") setAsk(null) }}>
                <p className="text-[22px] font-bold leading-tight">{t(`ask.${key}.title`, { name: typeof ask === "object" ? ask!.name : "" })}</p>
                <p className="max-w-[60ch] text-[#dcc9ba]">{t(`ask.${key}.text`, { count: card.pauseDays })}</p>
                {key === "extend" ? <div className="flex flex-wrap gap-2">{[2, 5, 7].map((days) => { const value = new Date(Date.parse(`${localDue}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10); return <button key={days} type="button" aria-pressed={when === value} className={QUIET} onClick={() => setWhen(value)} data-testid={`tender-plus-${days}`}>+{ta("inDays", { count: days })}</button> })}<input type="date" min={localDue > localDay() ? localDue : localDay()} aria-label={ta("otherDay")} value={when} onChange={(event) => setWhen(event.target.value)} className={cn(FIELD, "!w-auto [color-scheme:light]")} /></div>
                  : key === "decide" ? <ul className="grid gap-2">{card.lots.map((lot) => { const own = pickOf(lot.id), row = lot.rows.find((one) => one.bidId === own.bidId); return <li key={lot.id} className="rounded-xl bg-white/10 px-3.5 py-2.5"><span className="block text-sm text-[#dcc9ba]">{lot.name}</span><b>{row ? row.supplier : t("nobody")}</b>{row && <span className="tabular-nums"> · {sumText(row.ownSum, row.currency, locale)}</span>}{needsReason(lot.id) && <span className="block text-sm">{own.reason.trim() ? `«${own.reason.trim()}»` : <span className="font-semibold text-[#ffb3a8]">{t("reasonBelow")}</span>}</span>}</li> })}</ul>
                  : <textarea autoFocus rows={2} maxLength={2000} aria-label={t(key === "say" ? "words" : "reason")} placeholder={t(key === "say" ? "words" : "reason")} value={text} onChange={(event) => setText(event.target.value)} className={FIELD} data-testid="tender-ask-text" />}
                {said && <p role="alert" className="font-semibold text-[#ffb3a8]" data-testid="tender-ask-problem">{said}</p>}
                <div className="flex flex-wrap gap-2.5"><button type="submit" disabled={busy || (key === "extend" ? !when : key === "decide" ? lacking : !text.trim())} className={LIGHT} data-testid="tender-ask-yes">{busy && <Loader2 className="animate-spin" aria-hidden />}{t(`ask.${key}.yes`)}</button><button type="button" disabled={busy} className={QUIET} onClick={() => setAsk(null)}>{t("no")}</button></div>
              </form>
            ) : <>
              <p className={cn("mt-1 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", stage === "empty" && "text-[#ffb3a8]")} data-testid="tender-state">{t(`state.${stage === "opened" && judged ? "judged" : stage === "decided" && card.pauseOver ? "canOrder" : stage}`)}</p>
              <p className="max-w-[60ch] text-[#dcc9ba]" data-testid="tender-says">{sub}</p>
              {acts.length > 0 && <div className="mt-2 flex flex-wrap gap-2.5">{acts}</div>}
            </>}
          </div>
          <div className="grid content-center gap-3 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
            <span className="text-[#dcc9ba]">{t("envelopes")}</span>
            <span className="flex items-center gap-3 text-[34px] font-bold leading-none tabular-nums">{answered}<span className="text-lg font-semibold text-[#dcc9ba]">/ {card.invites.length}</span>{!isUnsealed(stage) && stage !== "empty" && <Lock className="size-7 text-[#ffcfae]" aria-hidden />}</span>
            {!isUnsealed(stage) && !ended && stage !== "empty" && <span className="text-sm text-[#dcc9ba]" data-testid="tender-sealed">{t("sealed")}</span>}
            {stage === "collecting" && waiting > 0 && <a href="#tender-questions" className="font-semibold text-[#ffcfae] underline underline-offset-4">{t("line.questions", { count: waiting })}</a>}
          </div>
        </div>
        <RecordWay label={t("way")} current={PLACE[stage]} stages={WAY.map((one, index) => ({ key: one, label: t(`way_.${index === PLACE[stage] && ended ? "cancelled" : one}`), day: [day(card.createdAt), day(localDue), day(card.openedAt), day(card.decidedAt), ""][index] || undefined, passed: index < PLACE[stage] && (!ended || index === 0) }))} />
      </section>

      {seen && card.lots.map((lot, index) => (
        <Block key={lot.id} testId={`tender-lot-${lot.id}`} title={<span className="flex items-center gap-2.5">{card.lots.length > 1 && <span className="grid size-8 place-items-center rounded-full text-sm text-white" style={{ background: colourOf(index) }}>{index + 1}</span>}{lot.name}</span>} side={lot.award?.order ? <Link href={`/procurement/orders/${lot.award.order.id}`} className="font-semibold text-orange-800 hover:underline dark:text-orange-300">{lot.award.order.number}</Link> : undefined}>
          <p className="-mt-1 mb-3 text-sm text-muted-foreground">{lot.items.map((item) => `${item.name} — ${item.quantity} ${item.unit ?? ""}`.trim()).join(" · ")}</p>
          <ul className="grid gap-3 @[760px]:grid-cols-2 @[1100px]:grid-cols-3">{lot.rows.map((row) => <Envelope key={row.bidId} row={row} card={card} chosen={stage === "opened" ? judged && pickOf(lot.id).bidId === row.bidId : lot.award?.bidId === row.bidId} choosing={judging && judged && mayWrite && !row.whyNot} onChoose={() => pick(lot.id, { bidId: row.bidId })} />)}</ul>
          {!lot.rows.length && <p className="text-muted-foreground">{t("noPrices")}</p>}
          {judging && judged && mayWrite && <div className="mt-3 grid gap-2.5"><div><Pill on={pickOf(lot.id).bidId === null} onPress={() => pick(lot.id, { bidId: null })} testId={`tender-nobody-${lot.id}`}>{t("nobody")}</Pill></div>{needsReason(lot.id) && <Input className="h-12 max-w-xl rounded-xl text-base" maxLength={2000} placeholder={t(pickOf(lot.id).bidId === null ? "whyNobody" : "whyNotBest")} aria-label={t(pickOf(lot.id).bidId === null ? "whyNobody" : "whyNotBest")} value={pickOf(lot.id).reason} onChange={(event) => pick(lot.id, { reason: event.target.value })} data-testid={`tender-why-${lot.id}`} />}</div>}
          {lot.award?.bidId && (stage === "done" || card.pauseOver || lot.award.contract) && <div className="mt-3"><ContractLine contract={lot.award.contract} party={lot.award.supplier} /></div>}
          {lot.award && (lot.award.bidId === null || lot.award.reason) && <p className="mt-3 rounded-xl bg-muted/60 p-3 text-sm [overflow-wrap:anywhere]">{lot.award.bidId === null && <b>{t("nobody")}. </b>}{t("reason")}: {lot.award.reason}</p>}
        </Block>
      ))}

      {card.asked.length > 0 && <Block title={t("asks")} testId="tender-asked">{seen ? <AnswersSideBySide questions={card.asked} suppliers={card.bids.filter((bid) => !bid.out).map((bid) => ({ id: bid.id, name: bid.supplier, answers: bid.answers }))} /> : <><p className="-mt-1 mb-3 text-sm text-muted-foreground">{t("asksSealed")}</p><ol className="grid gap-1.5">{card.asked.map((one, index) => <li key={one.id} className="[overflow-wrap:anywhere]">{index + 1}. {one.text}</li>)}</ol></>}</Block>}

      {seen && (
        <Block title={t("bids")} testId="tender-bids">
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 @[760px]:grid-cols-2">{card.bids.map((bid) => (
            <li key={bid.id} className={cn("grid content-start gap-3 rounded-2xl border p-3.5", bid.out && "opacity-70")} data-testid={`tender-bid-${bid.id}`}>
              <div className="flex items-start gap-3"><Badge name={bid.supplier} round /><div className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{bid.supplier}</b><span className="text-sm text-muted-foreground">{[bid.contactName, moment(bid.sealedAt)].filter(Boolean).join(", ")}</span></div>{judging && mayWrite && !bid.out && <Button variant="ghost" size="sm" className="h-10 rounded-xl text-muted-foreground" onClick={() => open({ out: bid.id, name: bid.supplier })} data-testid={`tender-out-${bid.id}`}><UserX className="mr-1.5 size-4" />{t("act.out")}</Button>}</div>
              {bid.out ? <p className="text-sm font-semibold text-red-700 dark:text-red-300 [overflow-wrap:anywhere]">{t("outSaid", { reason: bid.out.reason })}</p> : people.map((one) => { const own = bid.stars.find((star) => star.criterionId === one.id)!; return (
                <div key={one.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><span className="font-semibold">{one.name}</span><span className="flex flex-wrap items-center gap-x-2">{judging && card.mayJudge ? <span className="flex" role="group" aria-label={`${one.name}: ${bid.supplier}`}>{[1, 2, 3, 4, 5].map((stars) => <button key={stars} type="button" disabled={busy} aria-label={t("stars", { count: stars })} aria-pressed={(own.mine ?? 0) >= stars} onClick={() => void run({ act: "stars", bidId: bid.id, criterionId: one.id, stars })} data-testid={`tender-star-${bid.id}-${one.id}-${stars}`} className="grid size-10 place-items-center rounded-lg text-muted-foreground/50 hover:text-[#e3a008] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-[#e3a008]"><Star className={cn("size-6", (own.mine ?? 0) >= stars && "fill-current")} aria-hidden /></button>)}</span> : null}<span className="text-sm text-muted-foreground">{own.average === null ? t("notJudged") : t("average", { stars: own.average, count: own.people })}</span></span></div>) })}
              {(bid.terms || bid.note || bid.validUntil) && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{[bid.terms, bid.validUntil && t("valid", { day: day(bid.validUntil) }), bid.note].filter(Boolean).join(" · ")}</p>}
              {bid.files.map((file) => <a key={file.id} href={`/api/v1/procurement/files/${file.id}`} className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold hover:underline"><Paperclip className="size-4 shrink-0" aria-hidden /><span className="truncate">{file.name}</span></a>)}
              <span className="text-xs text-muted-foreground">{t("seal")} <span className="font-mono">{bid.seal}</span>{bid.times > 1 && ` · ${t("times", { count: bid.times })}`}</span>
            </li>
          ))}</ul>
        </Block>
      )}

      <div className={cn("grid items-start gap-4", (card.questions.length > 0 || stage === "collecting") && "@[900px]:grid-cols-2")}>
        <Block title={t("how")} testId="tender-how"><Weights criteria={card.criteria} />{!seen && <ul className="mt-4 grid gap-2 border-t pt-3">{card.lots.map((lot) => <li key={lot.id}><b className="[overflow-wrap:anywhere]">{lot.name}</b><span className="block text-sm text-muted-foreground">{lot.items.map((item) => `${item.name} — ${item.quantity} ${item.unit ?? ""}`.trim()).join(" · ")}</span></li>)}</ul>}{card.message && <p className="mt-4 whitespace-pre-wrap border-t pt-3 [overflow-wrap:anywhere]">{card.message}</p>}</Block>
        {(card.questions.length > 0 || stage === "collecting") && <Block id="tender-questions" className="scroll-mt-24" title={t("questions")} testId="tender-questions">
          <p className="-mt-1 mb-3 text-sm text-muted-foreground">{t("questionsText")}</p>
          <ul className="grid gap-3">{card.questions.map((one) => <li key={one.id} className={cn("grid gap-2 rounded-2xl p-3.5", one.answer === null ? "border-2 border-primary/60" : "bg-muted/60")} data-testid={`tender-question-${one.id}`}>
            {one.question ? <b className="[overflow-wrap:anywhere]">{one.question}</b> : <span className="text-sm font-semibold text-muted-foreground">{t("toAll")}</span>}
            {one.answer !== null ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{one.answer}</p> : stage === "collecting" && mayWrite ? <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); const own = reply[one.id]?.trim(); if (own) void run({ act: "answer", questionId: one.id, text: own }, t("done.answer")) }}><Input className="h-11 min-w-0 flex-1 rounded-xl" maxLength={2000} placeholder={t("answerHint")} aria-label={t("answerHint")} value={reply[one.id] ?? ""} onChange={(event) => setReply({ ...reply, [one.id]: event.target.value })} data-testid={`tender-reply-${one.id}`} /><Button type="submit" className="h-11 rounded-xl" disabled={busy || !reply[one.id]?.trim()}>{t("act.answer")}</Button></form> : <span className="text-sm text-muted-foreground">{t("noAnswer")}</span>}
            <span className="text-sm text-muted-foreground">{moment(one.at)}</span></li>)}</ul>
          {!card.questions.length && <p className="text-muted-foreground">{t("noQuestions")}</p>}
        </Block>}
      </div>

      {!seen && <Block title={t("asked")} testId="tender-invites"><ul className="grid gap-3 @[620px]:grid-cols-2 @[980px]:grid-cols-3">{card.invites.map((invite) => <InviteTile key={invite.id} inquiryId={card.inquiryId} invite={invite} live={stage === "collecting" && mayWrite} seesPrices={false} words={(link) => t("whatsapp", { title: card.title, day: day(localDue), link })} onChanged={load} />)}</ul></Block>}

      <Block title={t("file")} testId="tender-events">
        <ol className="grid gap-3">{card.events.map((one) => { const data = one.data ?? {}, word = (name: string) => (typeof data[name] === "string" ? String(data[name]) : "")
          const more = [word("supplier"), word("text") && `«${word("text")}»`, word("reason") && `«${word("reason")}»`, word("number"), one.kind === "extended" && moment(word("dueAt")), word("seal") && `${t("seal")} ${word("seal")}`].filter(Boolean).join(" · ")
          return <li key={one.id} className="border-l-2 pl-3" data-testid={`tender-event-${one.kind}`}><p className="font-semibold leading-snug">{t.has(`event.${one.kind}`) ? t(`event.${one.kind}` as never) : one.kind}</p>{more && <p className="text-sm [overflow-wrap:anywhere]">{more}</p>}<p className="text-sm text-muted-foreground">{[one.by, moment(one.at)].filter(Boolean).join(" · ")}</p></li> })}</ol>
      </Block>
    </div>
  )
}

/** One envelope against the others of its lot: the sum, the points of every criterion as one bar, and whether it is the best. */
function Envelope({ row, card, chosen, choosing, onChoose }: { row: LotRow; card: Answer; chosen: boolean; choosing: boolean; onChoose: () => void }) {
  const t = useTranslations("procurement.tenders"), locale = useLocale()
  const inside = (
    <>
      <span className="flex items-start justify-between gap-2"><b className="min-w-0 leading-snug [overflow-wrap:anywhere]">{row.supplier}</b>{row.best && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"><Trophy className="size-3.5" aria-hidden />{t("best")}</span>}</span>
      <span className="text-[22px] font-extrabold leading-none tabular-nums">{sumText(row.ownSum, row.currency, locale)}</span>
      {row.sum !== null && row.currency !== card.currency && <span className="text-sm text-muted-foreground tabular-nums">= {sumText(row.sum, card.currency, locale)}</span>}
      <span className="text-sm text-muted-foreground">{row.leadTimeDays === null ? t("noDays") : t("inDays", { count: row.leadTimeDays })}</span>
      {row.whyNot ? <span className="text-sm font-semibold text-red-700 dark:text-red-300">{t(`whyNot.${row.whyNot}`)}</span> : <>
        <span className="flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden>{card.criteria.map((one, index) => <span key={one.id} style={{ width: `${row.points[one.id] ?? 0}%`, background: colourOf(index) }} />)}</span>
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className="text-muted-foreground">{card.criteria.map((one) => `${one.name} ${row.points[one.id] ?? "—"}`).join(" · ")}</span><b className="text-base tabular-nums">{row.total === null ? t("notAll") : t("points", { count: row.total })}</b></span></>}
      {(chosen || choosing) && <span className={cn("inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-sm font-bold", chosen ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "border")}>{chosen && <Check className="size-4" aria-hidden />}{t(chosen ? "chosen" : "choose")}</span>}
    </>
  )
  const look = cn("grid h-full w-full content-start gap-2.5 rounded-2xl border-2 p-3.5 text-left", chosen ? "border-primary" : "border-border", row.whyNot && "opacity-70")
  return <li data-testid={`tender-row-${row.bidId}`} data-best={row.best || undefined} data-chosen={chosen || undefined}>{choosing ? <button type="button" aria-pressed={chosen} onClick={onChoose} className={cn(look, "transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>{inside}</button> : <div className={look}>{inside}</div>}</li>
}

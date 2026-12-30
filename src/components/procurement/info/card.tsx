"use client"

/** One information request: how many answered, their words side by side, who fits — and from there straight into a tender with them. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, CalendarClock, Gavel, Loader2, RotateCw, ThumbsDown, ThumbsUp, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { InviteTile } from "@/components/procurement/request-card/invite-tile"
import { EMAIL, SupplierPick, type Chosen } from "@/components/procurement/request-card/supplier-pick"
import { TenderRefusal } from "@/components/procurement/tender/parts"
import { Block, HERO, LIGHT, QUIET, localDay, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { suppliersForTender, type InfoCard as Card } from "@/lib/procurement/info/rules"
import type { InfoAct } from "@/lib/procurement/info/store"
import { cn } from "@/lib/utils"
import { INFO_ADDRESS, infoRequest, useInfoRefusal } from "./parts"
import { AnswersSideBySide } from "./questions"

export function InfoCardPage({ id }: { id: string }) {
  const t = useTranslations("procurement.info"), ta = useTranslations("procurement.ask"), refusal = useInfoRefusal(), { day, moment } = useCardDays()
  const [card, setCard] = useState<(Card & { mayWrite: boolean }) | null>(null), [problem, setProblem] = useState<"missing" | "failed" | null>(null), [busy, setBusy] = useState(false), [ask, setAsk] = useState<"extend" | "add" | null>(null), [chosen, setChosen] = useState<Chosen>({}), [adding, setAdding] = useState(false)
  const reads = useRef(0)
  const load = useCallback(() => {
    const read = ++reads.current
    infoRequest<Card & { mayWrite: boolean }>(`info/${id}`).then((next) => { if (read === reads.current) { setCard(next); setProblem(null) } }, (error) => { if (read === reads.current) setProblem(error instanceof TenderRefusal && error.code === "NOT_FOUND" ? "missing" : "failed") })
  }, [id])
  useEffect(() => { load() }, [load])
  const run = async (act: InfoAct, done?: string) => {
    setBusy(true)
    try { await infoRequest(`info/${id}`, "PATCH", act); if (done) toast.success(done); setAsk(null); setChosen({}) } catch (error) { toast.error(refusal(error)) } finally { setBusy(false); load() }
  }
  const back = <Link href={INFO_ADDRESS} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{t("title")}</Link>
  if (!card) return problem ? <div className="grid justify-items-center gap-3 py-16 text-center text-muted-foreground" data-testid={`info-${problem}`}><p>{t(problem)}</p>{problem === "failed" && <Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button>}{back}</div> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>

  const answered = card.invites.filter((one) => one.state === "answered"), open = card.state === "open", next = suppliersForTender(card.invites), fits = card.invites.filter((one) => one.fits).length
  const tender = `/procurement/tenders/new?${new URLSearchParams({ ...(card.request ? { request: card.request.id } : {}), suppliers: next.join(","), info: card.id })}`
  const localDue = new Date(card.dueAt).toLocaleDateString("en-CA"), from = localDue > localDay() ? localDue : localDay()
  const state = open ? (answered.length === card.invites.length ? "all" : "open") : answered.length ? "ended" : "nobody"
  const press = (key: string, icon: ReactNode, onClick: () => void) => <button key={key} type="button" disabled={busy} className={QUIET} onClick={onClick} data-testid={`info-act-${key}`}>{icon}{t(`act.${key}` as never)}</button>
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="info-card">
      <div className="flex flex-wrap items-center justify-between gap-2">{back}<HelpButton slug="procurement-info" variant="label" /></div>
      <section className={HERO} data-testid="info-hero" data-state={state}>
        <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,280px)] @[760px]:gap-8 @[760px]:p-6">
          <div className="grid content-start gap-2.5">
            <h1 className="text-[21px] font-bold leading-tight [overflow-wrap:anywhere]">{card.title}</h1>
            <p className="text-sm text-[#dcc9ba]">{card.number}{card.request && <> · <Link href={`/procurement/requests/${card.request.id}`} className="font-medium text-[#ffcfae] underline-offset-4 hover:underline">{card.request.number}</Link></>}{card.createdBy && ` · ${card.createdBy}`}</p>
            <p className="mt-1 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]">{t(`hero.${state}`)}</p>
            <p className="max-w-[60ch] text-[#dcc9ba]">{state === "open" ? t("heroText.open", { when: moment(card.dueAt) }) : t(`heroText.${state}`)}</p>
            {card.mayWrite && ask !== "extend" && <div className="mt-2 flex flex-wrap gap-2.5">
              {answered.length > 0 && <Link href={tender} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="info-act-tender"><Gavel aria-hidden />{t("act.tender", { count: next.length })}</Link>}
              {press("extend", <CalendarClock aria-hidden />, () => setAsk("extend"))}{open && press("add", <UserPlus aria-hidden />, () => setAsk("add"))}
            </div>}
            {ask === "extend" && <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="info-extend">{[3, 7, 14].map((days) => { const value = new Date(Date.parse(`${from}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10); return <button key={days} type="button" className={QUIET} disabled={busy} onClick={() => void run({ act: "extend", dueDay: value }, t("done.extend"))} data-testid={`info-plus-${days}`}>+{ta("inDays", { count: days })} · {day(value)}</button> })}<button type="button" className={QUIET} onClick={() => setAsk(null)}>{t("no")}</button></div>}
          </div>
          <div className="grid content-center gap-3 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0"><span className="text-[#dcc9ba]">{t("answers")}</span><span className="flex items-baseline gap-2 text-[34px] font-bold leading-none tabular-nums" data-testid="info-count">{answered.length}<span className="text-lg font-semibold text-[#dcc9ba]">/ {card.invites.length}</span></span>{fits > 0 && <span className="text-sm text-[#ffcfae]">{t("fitsCount", { count: fits })}</span>}</div>
        </div>
      </section>
      {ask === "add" && <Block title={t("act.add")} testId="info-add"><SupplierPick asked={card.invites.map((one) => one.supplier.id)} chosen={chosen} onChange={setChosen} onAdding={setAdding} />{!adding && <div className="mt-4 flex gap-2"><Button className="h-11 rounded-xl" disabled={busy || !Object.keys(chosen).length || Object.values(chosen).some((mail) => mail.trim() && !EMAIL.test(mail.trim()))} onClick={() => void run({ act: "add", suppliers: Object.keys(chosen).map((one) => ({ supplierId: one, email: chosen[one].trim() || null })) }, t("done.add"))} data-testid="info-add-yes">{t("addYes")}</Button><Button variant="ghost" className="h-11 rounded-xl" onClick={() => setAsk(null)}>{t("no")}</Button></div>}</Block>}
      {answered.length > 0 && <Block title={t("who")} testId="info-fits"><p className="-mt-1 mb-3 text-sm text-muted-foreground">{t("whoText")}</p><ul className="grid gap-2.5 @[720px]:grid-cols-2">{answered.map((one) => (
        <li key={one.id} className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 p-3", one.fits ? "border-emerald-600/60" : "border-border", one.fits === false && "opacity-70")}>
          <span className="min-w-0 flex-1 basis-40"><b className="block [overflow-wrap:anywhere]">{one.supplier.name}</b><span className="text-sm text-muted-foreground">{[one.contactName, moment(one.answeredAt!)].filter(Boolean).join(", ")}</span></span>
          {card.mayWrite && <span className="flex flex-wrap gap-2">{([[true, ThumbsUp, "fits"], [false, ThumbsDown, "fitsNot"]] as const).map(([value, Icon, word]) => <button key={word} type="button" disabled={busy} aria-pressed={one.fits === value} onClick={() => void run({ act: "fits", inviteId: one.id, fits: one.fits === value ? null : value })} data-testid={`info-${word}-${one.supplier.id}`} className={cn("inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", value ? "aria-pressed:border-transparent aria-pressed:bg-emerald-700 aria-pressed:text-white" : "aria-pressed:border-transparent aria-pressed:bg-muted")}><Icon className="size-4" aria-hidden />{t(word)}</button>)}</span>}
        </li>))}</ul></Block>}
      <Block title={t("said")} testId="info-answers"><AnswersSideBySide questions={card.questions} suppliers={card.invites.map((one) => ({ id: one.id, name: one.supplier.name, answers: one.answers }))} />{!answered.length && <ol className="mt-3 grid gap-1.5 border-t pt-3">{card.questions.map((one, index) => <li key={one.id} className="[overflow-wrap:anywhere]">{index + 1}. {one.text}</li>)}</ol>}</Block>
      {card.about && <Block title={t("aboutTitle")}><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{card.about}</p></Block>}
      <Block title={t("asked")} testId="info-invites"><ul className="grid gap-3 @[620px]:grid-cols-2 @[980px]:grid-cols-3">{card.invites.map((invite) => <InviteTile key={invite.id} inquiryId={card.id} invite={invite} live={open && card.mayWrite} seesPrices words={(link) => t("whatsapp", { title: card.title, day: day(localDue), link })} onChanged={load} onWrite={(email) => infoRequest(`info/${id}`, "PATCH", { act: "remind", inviteId: invite.id, ...(email === undefined ? {} : { email }) } satisfies InfoAct)} />)}</ul></Block>
    </div>
  )
}

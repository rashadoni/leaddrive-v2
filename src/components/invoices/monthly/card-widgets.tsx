"use client"

/** «Hesab necə getsin?» and «Nə vaxta qədər?» on the card: an answer is saved as it is pressed; what it needs besides is asked beside it. */
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import type { MonthlyCard } from "@/lib/invoices/monthly"
import { cn } from "@/lib/utils"
import { Choice, fieldClass, Labelled, PANEL } from "../board/kit"
import type { MonthlyWords } from "./words"

type Save = (body: Record<string, unknown>, said: string) => Promise<boolean>
interface Props { card: MonthlyCard; words: MonthlyWords; canWrite: boolean; onSave: Save }
export const isEmail = (value: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(value.trim())

const Head = ({ icon, children }: { icon: string; children: string }) => (
  <h2 className="flex items-center gap-3 text-[18px] font-bold leading-tight tracking-tight">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/icons/documents/${icon}.svg`} alt="" className="h-9 w-9" />{children}
  </h2>
)

/** Two answers, each with what it means: the pressed one is how it is now. */
export function Ways({ words, value, onChange, disabled, wide }: { words: MonthlyWords; value: boolean; onChange: (goes: boolean) => void; disabled?: boolean; wide?: boolean }) {
  const { t } = words
  return (
    <div role="group" aria-label={t("send.title")} className={cn("grid gap-2.5", wide && "@[560px]:grid-cols-2")}>
      {([[true, "goes"], [false, "waits"]] as const).map(([goes, id]) => (
        <button key={id} type="button" data-crm-color-role="toggle" data-testid={`send-${id}`} aria-pressed={value === goes} disabled={disabled} onClick={() => { if (value !== goes) onChange(goes) }}
          className={cn("grid content-start gap-0.5 rounded-2xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default", value === goes ? "border-orange-700 bg-orange-50 shadow-[inset_0_0_0_1px_#c2410c] dark:border-orange-400 dark:bg-orange-500/15" : "bg-card enabled:hover:border-foreground/50")}>
          <b className="font-semibold">{t(`send.${id}`)}</b><span className="text-[14px] leading-snug text-muted-foreground">{t(`send.${id}Text`)}</span>
        </button>
      ))}
    </div>
  )
}

export function SendWidget({ card, words, canWrite, onSave }: Props) {
  const { t } = words
  const [asking, setAsking] = useState(false)
  const [email, setEmail] = useState(card.companyEmail ?? "")
  const [wrong, setWrong] = useState(false)
  const contract = card.kind === "contract"
  const choose = (goes: boolean) => {
    if (goes && !card.recipientEmail) return setAsking(true)
    setAsking(false)
    void onSave({ autoSend: goes }, t(goes ? "send.goesDone" : "send.waitsDone"))
  }
  return (
    <section className={cn(PANEL, "grid content-start gap-3.5 p-4 @[760px]:p-5")} data-testid="monthly-send">
      <Head icon="mail">{t("send.title")}</Head>
      {contract ? <p className="text-muted-foreground">{t("send.contract")}</p> : <>
        <Ways words={words} value={asking || card.sends} onChange={choose} disabled={!canWrite} />
        {asking ? (
          <form className="grid gap-2.5" onSubmit={(event) => { event.preventDefault(); if (!isEmail(email)) return setWrong(true); void onSave({ autoSend: true, recipientEmail: email.trim() }, t("send.goesDone")).then((done) => { if (done) setAsking(false) }) }}>
            <Labelled label={t("send.email")} htmlFor="monthly-email" problem={wrong && !isEmail(email) ? t("send.emailWrong") : null}><input id="monthly-email" type="email" autoFocus value={email} autoComplete={NO_AUTOFILL} placeholder="ad@sirket.az" onChange={(event) => setEmail(event.target.value)} className={fieldClass(false, wrong && !isEmail(email))} /></Labelled>
            <div className="flex flex-wrap gap-2"><Button type="submit" className="h-11 !rounded-xl" data-testid="monthly-email-save">{t("save")}</Button><Button type="button" variant="ghost" className="h-11 !rounded-xl" onClick={() => setAsking(false)}>{t("close")}</Button></div>
          </form>
        ) : card.sends && card.recipientEmail && <p className="text-[14.5px] text-muted-foreground [overflow-wrap:anywhere]">{t("send.to", { email: card.recipientEmail })}</p>}
      </>}
    </section>
  )
}

type Until = "always" | "day" | "count"
const untilOf = (card: Pick<MonthlyCard, "endDate" | "maxOccurrences">): Until => (card.maxOccurrences ? "count" : card.endDate ? "day" : "always")

export function UntilWidget({ card, words, canWrite, onSave }: Props) {
  const { t, day } = words
  const [answer, setAnswer] = useState<Until>(untilOf(card))
  const [last, setLast] = useState(card.endDate ?? "")
  const [count, setCount] = useState(card.maxOccurrences ? String(card.maxOccurrences) : "")
  const [asked, setAsked] = useState(false)
  const contract = card.kind === "contract"
  const number = /^\d{1,4}$/.test(count.trim()) ? Number(count) : 0
  const right = answer === "day" ? !!last && last >= (card.next ?? card.tiles.at(-1)?.day ?? "") : number > card.totalGenerated
  const changed = answer === "day" ? last !== card.endDate || !!card.maxOccurrences : answer === "count" && number !== card.maxOccurrences
  // One that has made its last invoice goes on when it is given more to do: it is turned on in the same press.
  const more = card.state === "over" ? { isActive: true } : {}
  const choose = (next: Until) => {
    setAnswer(next); setAsked(false)
    if (next === "always" && untilOf(card) !== "always") void onSave({ endDate: null, maxOccurrences: null, ...more }, t("until.done"))
  }
  const save = () => { setAsked(true); if (right) void onSave(answer === "day" ? { endDate: last, maxOccurrences: null, ...more } : { endDate: null, maxOccurrences: number, ...more }, t("until.done")) }
  return (
    <section className={cn(PANEL, "grid content-start gap-3.5 p-4 @[760px]:p-5")} data-testid="monthly-until">
      <Head icon="deadline">{t("until.title")}</Head>
      {contract ? <p className="text-muted-foreground">{card.endDate ? t("until.contractDay", { day: day(card.endDate) }) : t("until.contractAlways")}</p> : !canWrite ? <p className="text-muted-foreground">{answer === "day" ? `${t("until.dayLabel")}: ${day(card.endDate!)}` : answer === "count" ? `${t("until.countLabel")}: ${card.maxOccurrences}` : t("until.always")}</p> : <>
        <Choice label={t("until.title")} value={answer} onChange={choose} options={(["always", "day", "count"] as const).map((id) => ({ id, label: t(`until.${id}`) }))} />
        {answer === "day" && <Labelled label={t("until.dayLabel")} htmlFor="monthly-until-day" problem={asked && !right ? t("until.wrongDay") : null}><input id="monthly-until-day" type="date" value={last} min={card.next ?? undefined} onChange={(event) => setLast(event.target.value)} className={cn(fieldClass(false, asked && !right), "max-w-[220px]")} /></Labelled>}
        {answer === "count" && <Labelled label={t("until.countLabel")} htmlFor="monthly-until-count" problem={asked && !right ? t("until.wrongCount") : null}><input id="monthly-until-count" inputMode="numeric" autoComplete="off" value={count} onChange={(event) => setCount(event.target.value)} className={cn(fieldClass(false, asked && !right), "max-w-[140px]")} />{card.totalGenerated > 0 && <span className="text-[14px] text-muted-foreground">{t("until.countNow", { count: card.totalGenerated })}</span>}</Labelled>}
        {answer !== "always" && changed && <Button variant="outline" className="h-11 justify-self-start !rounded-xl" data-testid="monthly-until-save" onClick={save}>{t("save")}</Button>}
      </>}
    </section>
  )
}

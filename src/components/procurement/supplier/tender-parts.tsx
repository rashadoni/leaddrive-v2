"use client"

/** What a sealed tender adds to the supplier's page: the envelope explained, the rule of choice, and the questions everybody reads. */
import { useState } from "react"
import { Check, Loader2, MessageCircleQuestion } from "lucide-react"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"
import type { TenderForSupplier } from "@/lib/procurement/tender/rules"
import { Card, INPUT, PLAIN, Problem } from "./kit"
import { WORDS } from "./offer-words"
import { TENDER_WORDS } from "./tender-words"

const SHADES = ["#ea580c", "#3f9fe0", "#2ea160", "#e3a008", "#8a6fd1", "#d0588f", "#5a8f8b", "#8a8178"]
export function TenderRules({ tender, lang, until }: { tender: TenderForSupplier; lang: InquiryLang; until: string }) {
  const w = TENDER_WORDS[lang]
  return (
    <>
      <Card picture="documents/sealed" title={w.sealedTitle} text={w.sealedText(until)} testId="offer-sealed" />
      <Card picture="documents/signed" title={w.how} text={w.howText} testId="offer-criteria">
        <div className="flex h-5 overflow-hidden rounded-full" aria-hidden>{tender.criteria.map((one, index) => <span key={index} style={{ width: `${one.weight}%`, background: SHADES[index % SHADES.length] }} />)}</div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[15px]">{tender.criteria.map((one, index) => <li key={index} className="flex items-center gap-2"><span className="size-3 rounded-full" style={{ background: SHADES[index % SHADES.length] }} aria-hidden />{one.name}<b className="tabular-nums">{one.weight}%</b></li>)}</ul>
      </Card>
    </>
  )
}

export function TenderQuestions({ tender, lang, open, onAsk }: { tender: TenderForSupplier; lang: InquiryLang; open: boolean; /** A refusal's code, or null — it is sent. */ onAsk: (text: string) => Promise<"STAFF" | "TEXT" | "TOO_MANY" | "OTHER" | null> }) {
  const w = TENDER_WORDS[lang]
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [said, setSaid] = useState<string | null>(null), [done, setDone] = useState(false)
  if (!open && !tender.questions.length) return null
  const ask = async () => {
    if (text.trim().length < 3) { setSaid(w.TEXT); return }
    setBusy(true); setSaid(null)
    const refused = await onAsk(text.trim())
    setBusy(false)
    if (refused) setSaid(refused === "OTHER" ? WORDS[lang].refused.FAILED : w[refused]); else { setText(""); setDone(true) }
  }
  return (
    <Card picture="warehouse/party" title={w.questions} text={w.questionsText} testId="offer-questions">
      {tender.questions.length > 0 && <ul className="grid gap-2.5">{tender.questions.map((one) => <li key={one.id} className="grid gap-1.5 rounded-2xl bg-[var(--rw)] p-3.5"><b className="[overflow-wrap:anywhere]">{one.question ?? w.toAll}</b>{one.answer !== null ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{one.answer}</p> : <span className="text-[15px] text-[var(--mt)]">{w.waits}</span>}{one.own && <span className="text-sm text-[var(--mt)]">{w.own}</span>}</li>)}</ul>}
      {open && <form className="grid gap-2.5" onSubmit={(event) => { event.preventDefault(); if (!busy) void ask() }}>
        <textarea className={`${INPUT} min-h-20`} maxLength={1000} placeholder={w.place} aria-label={w.place} value={text} onChange={(event) => { setText(event.target.value); setSaid(null); setDone(false) }} data-testid="offer-question" />
        {said && <Problem testId="offer-question-problem">{said}</Problem>}
        {done && <p className="flex items-center gap-2 text-[15px] font-semibold text-[var(--ok)]" role="status"><Check className="size-5" aria-hidden />{w.asked}</p>}
        <button type="submit" className={`${PLAIN} justify-self-start`} disabled={busy} data-testid="offer-question-send">{busy ? <Loader2 className="animate-spin" aria-hidden /> : <MessageCircleQuestion aria-hidden />}{w.ask}</button>
      </form>}
    </Card>
  )
}

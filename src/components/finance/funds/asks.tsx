"use client"

/**
 * The bank sent money an envelope was kept for: is it to be taken from there? The CRM asks and never does it by itself.
 * «Bank» and «Ayrılmış pul» show the same questions.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { EnvelopeAsk } from "@/lib/finance/envelopes/types"
import { askFunds, FUNDS_PATH, useEnvelopeWords } from "./kit"
import { undoNow } from "./move-form"

/** So many at once; the rest come up as these are answered. */
const SHOWN = 2

export function EnvelopeAsks({ asks, canWrite, onDone }: { asks: readonly EnvelopeAsk[]; canWrite: boolean; onDone: () => void }) {
  const words = useEnvelopeWords()
  const { t, money, day } = words
  const [busy, setBusy] = useState<string | null>(null)
  if (asks.length === 0 || !canWrite) return null
  const answer = async (ask: EnvelopeAsk, said: "take" | "keep") => {
    setBusy(ask.lineId)
    try {
      const moved = await askFunds<{ moveId: string; envelopeId: string } | null>(`/asks/${ask.lineId}`, "POST", { answer: said })
      toast.success(moved ? t("move.cameOut", { sum: money(ask.take, ask.currency), name: ask.envelope }) : t("ask.kept"), {
        duration: 8000, action: {
          label: t("undo"),
          onClick: () => (moved ? undoNow(moved.envelopeId, moved.moveId, words, onDone) : void askFunds(`/asks/${ask.lineId}`, "POST", { answer: "again" }).then(onDone, (error) => toast.error(words.refusal(error)))),
        },
      })
    } catch (error) { toast.error(words.refusal(error)) } finally { setBusy(null); onDone() }
  }
  return (
    <div className="grid gap-2.5" data-testid="envelope-asks">
      {asks.slice(0, SHOWN).map((ask) => {
        const what = ask.what ?? (ask.category && t.has(`bankWord.${ask.category}`) ? t(`bankWord.${ask.category}`) : null)
        return (
          <section key={ask.lineId} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[20px] bg-[#fff1d6] p-4 text-[#3a2508] dark:bg-[#3a2a10] dark:text-[#ffe9c4] @[760px]:px-5" data-testid="envelope-ask" data-line={ask.lineId}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icons/accounting/bank.svg" alt="" className="h-10 w-10 shrink-0" />
            <p className="min-w-0 flex-[1_1_260px] text-[15px] leading-snug">
              <b className="block text-[16px] font-semibold">{t("ask.take", { sum: money(ask.take, ask.currency), name: ask.envelope })}</b>
              {t("ask.why", { day: day(ask.on), sum: money(ask.sum, ask.currency), who: [ask.who, what].filter(Boolean).join(", ") || t("ask.someone") })}
            </p>
            <div className="flex flex-wrap gap-2 max-[520px]:w-full">
              <Button className="h-11 flex-auto !rounded-xl bg-[#241811] px-4 text-[15px] text-[#fff8f2] hover:bg-[#3b2719] dark:bg-[#ffe3cf] dark:text-[#3a1a05] dark:hover:bg-[#ffd3b3]" data-crm-color-role="status" data-testid="ask-take" disabled={busy !== null} onClick={() => void answer(ask, "take")}>{busy === ask.lineId ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}{t("ask.yes")}</Button>
              <Button variant="outline" className="h-11 flex-auto !rounded-xl border-[#3a2508]/25 bg-transparent px-4 text-[15px] hover:bg-white/50 dark:border-white/30 dark:hover:bg-white/10" data-testid="ask-keep" disabled={busy !== null} onClick={() => void answer(ask, "keep")}>{t("ask.no")}</Button>
            </div>
          </section>
        )
      })}
      {asks.length > SHOWN && <p className="px-1 text-sm text-muted-foreground">{t("ask.more", { count: asks.length - SHOWN })}</p>}
    </div>
  )
}

/** The same questions on «Bank»: read again whenever what the bank says changed there (`stamp`). */
export function BankEnvelopeAsks({ stamp, canWrite }: { stamp: number; canWrite: boolean }) {
  const { t } = useEnvelopeWords()
  const [asks, setAsks] = useState<EnvelopeAsk[]>([])
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (!canWrite) return
    let live = true
    askFunds<EnvelopeAsk[]>("/asks").then((answer) => { if (live) setAsks(answer) }, () => { /* the page is about the bank: without this question it is whole */ })
    return () => { live = false }
  }, [stamp, turn, canWrite])
  if (asks.length === 0) return null
  return <div className="grid gap-2"><EnvelopeAsks asks={asks} canWrite={canWrite} onDone={() => setTurn((now) => now + 1)} /><Link href={FUNDS_PATH} className="justify-self-start rounded px-1 text-sm font-semibold text-orange-800 underline-offset-4 hover:underline dark:text-orange-300">{t("title")}</Link></div>
}

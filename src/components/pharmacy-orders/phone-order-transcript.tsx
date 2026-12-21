"use client"

import { useTranslations } from "next-intl"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type TranscriptTurn = { role: "customer" | "agent" | "manager"; text: string }

/** A long call opens with this many turns; the rest come with one press — the page scrolls, the block does not. */
export const TRANSCRIPT_TURNS_SHOWN = 12

/**
 * What was said on the call the order was taken on, to read instead of listening to the recording
 * (owner 2026-12-13: the manager «не успевает переслушивать каждый звонок, чтобы понять, что именно
 * заказали»). The pharmacy's words stand out; the assistant's are the quieter ones.
 */
export function PhoneOrderTranscript({ turns, className }: { turns: TranscriptTurn[]; className?: string }) {
  const t = useTranslations("pharmacyPhoneOrders")
  const [all, setAll] = useState(false)
  if (!turns.length) return null
  const shown = all ? turns : turns.slice(0, TRANSCRIPT_TURNS_SHOWN)
  const hidden = turns.length - shown.length
  return (
    <section className={className} data-testid="order-transcript">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border px-4 py-2.5">
        <h2 className="text-sm font-semibold">{t("transcriptTitle")}</h2>
        <span className="text-xs text-muted-foreground">{t("transcriptHint")}</span>
      </div>
      <ol className="divide-y divide-border/60">
        {shown.map((turn, index) => (
          <li key={index} data-role={turn.role} className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 px-4 py-2 text-sm sm:grid-cols-[112px_minmax(0,1fr)]">
            <span className={cn("text-xs font-semibold uppercase tracking-wide", turn.role === "customer" ? "text-foreground" : "text-muted-foreground")}>
              {t(turn.role === "customer" ? "transcriptPharmacy" : turn.role === "manager" ? "transcriptManager" : "transcriptAgent")}
            </span>
            <span className={cn("whitespace-pre-wrap break-words leading-6", turn.role === "customer" ? "font-medium text-foreground" : "text-muted-foreground")}>
              {turn.text}
            </span>
          </li>
        ))}
      </ol>
      {hidden > 0 ? (
        <div className="border-t border-border px-4 py-2.5">
          <Button size="sm" variant="outline" onClick={() => setAll(true)}>{t("transcriptShowAll", { count: turns.length })}</Button>
        </div>
      ) : null}
    </section>
  )
}

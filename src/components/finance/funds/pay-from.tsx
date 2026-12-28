"use client"

/**
 * A payment and the money set aside for it («Biz ödəyirik», docs/mockups/funds): whether there is any, and whether it is
 * taken from the envelope when the payment is written. Offered by itself only where the payment says so; from another
 * envelope — by a press.
 */
import { useState } from "react"
import { PiggyBank } from "lucide-react"
import { Choice, Labelled } from "@/components/invoices/board/kit"
import { envelopeFor, type EnvelopeOf } from "@/lib/finance/envelopes/plan"
import { cents } from "@/lib/finance/open-items"
import type { PayRow } from "@/lib/finance/pay/board"
import { cn } from "@/lib/utils"
import { useEnvelopeWords } from "./kit"

export const envelopeOfRow = (row: Pick<PayRow, "party" | "title" | "currency">, envelopes: readonly EnvelopeOf[]): EnvelopeOf | null =>
  envelopeFor({ who: row.party.name, what: row.title, currency: row.currency }, envelopes)

/** «Pul ayrılıb»: said under a payment of the list and in its form. */
export function SetAside({ envelope, sum, dark }: { envelope: EnvelopeOf; sum: number; dark?: boolean }) {
  const { t, round } = useEnvelopeWords()
  const rest = cents(Math.max(0, sum - envelope.sum))
  const held = round(Math.min(envelope.sum, sum), envelope.currency)
  return (
    <p className={cn("flex items-start gap-2 text-[14.5px] font-medium leading-snug", dark ? "text-[#8fe2b5]" : "text-emerald-800 dark:text-emerald-300")} data-testid="set-aside">
      <PiggyBank className="mt-px h-[18px] w-[18px] shrink-0" aria-hidden /><span>{rest > 0 ? t("pay.part", { sum: held, name: envelope.name, rest: round(rest, envelope.currency) }) : t("pay.enough", { sum: held, name: envelope.name })}</span>
    </p>
  )
}

export function PayFrom({ row, envelopes, sum, value, onChange, dark }: { row: PayRow; envelopes: readonly EnvelopeOf[]; sum: number; value: string | null; onChange: (id: string | null) => void; dark?: boolean }) {
  const { t, round } = useEnvelopeWords()
  const mine = envelopes.filter((one) => one.currency === row.currency)
  const [open, setOpen] = useState(() => envelopeOfRow(row, mine) !== null)
  if (mine.length === 0) return null
  if (!open) return <button type="button" data-testid="pay-envelope-open" onClick={() => setOpen(true)} className={cn("inline-flex min-h-9 items-center gap-2 justify-self-start rounded text-[14.5px] font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2", dark ? "text-[#ffcfae] focus-visible:ring-[#ffb98f]" : "text-orange-800 focus-visible:ring-ring dark:text-orange-300")}><PiggyBank className="h-[18px] w-[18px]" aria-hidden />{t("pay.other")}</button>
  const chosen = mine.find((one) => one.id === value)
  return (
    <div className="grid gap-2" data-testid="pay-envelope">
      <Labelled dark={dark} label={t("pay.from")}><Choice dark={dark} label={t("pay.from")} value={value ?? "none"} onChange={(id) => onChange(id === "none" ? null : id)} options={[...mine.map((one) => ({ id: one.id, label: `${one.name} · ${round(one.sum, one.currency)}` })), { id: "none", label: t("pay.none") }]} /></Labelled>
      {chosen && sum > 0 && <SetAside dark={dark} envelope={chosen} sum={sum} />}
    </div>
  )
}

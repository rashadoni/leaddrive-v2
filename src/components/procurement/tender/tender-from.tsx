"use client"

/** From which sum the company buys by tender. Empty — it is up to the person. */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { BLOCK, Picture, Pill } from "@/components/erp/work-parts"
import { readSum } from "@/components/procurement/budget/new-budget"
import { numText } from "@/components/record-card/numbers"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { tenderRequest, useTenderRefusal } from "./parts"

export function TenderFrom({ value, currency, canEdit, onSaved }: { value: number | null; currency: string; canEdit: boolean; onSaved: (next: number | null) => void }) {
  const t = useTranslations("procurement.tenders.from"), locale = useLocale(), refusal = useTenderRefusal()
  const [text, setText] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const save = async (next: number | null) => {
    setBusy(true)
    try { await tenderRequest("settings", "PATCH", { tenderFrom: next }); onSaved(next); setText(null); toast.success(t("saved")) } catch (error) { toast.error(refusal(error)) } finally { setBusy(false) }
  }
  const sum = text === null ? null : readSum(text)
  // As the limits above it are written: «10 000 ₼».
  const said = (amount: number) => `${numText(amount, locale, 2)}\u00a0${getCurrencySymbol(currency)}`
  return (
    <section className={cn(BLOCK, "grid gap-3")} data-testid="tender-from">
      <div className="flex items-center gap-3.5"><Picture name="documents/sealed" /><div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t("title")}</h2><p className="text-sm text-muted-foreground" data-testid="tender-from-now">{value ? t("now", { sum: said(value) }) : t("off")}</p></div></div>
      {canEdit && (text === null
        ? <div className="flex flex-wrap gap-2">{[5000, 10000, 50000].map((one) => <Pill key={one} on={value === one} onPress={() => void save(one)} testId={`tender-from-${one}`}>{said(one)}</Pill>)}<Pill on={value !== null && ![5000, 10000, 50000].includes(value)} onPress={() => setText(value ? String(value) : "")}>{t("other")}</Pill><Pill on={value === null} onPress={() => void save(null)}>{t("never")}</Pill></div>
        : <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); if (sum) void save(sum) }}><Input autoFocus inputMode="decimal" className="h-11 w-44 rounded-xl text-base" aria-label={t("title")} value={text} onChange={(event) => setText(event.target.value)} /><Button type="submit" className="h-11 rounded-xl" disabled={busy || !sum}>{busy && <Loader2 className="mr-2 size-4 animate-spin" />}{t("save")}</Button><Button type="button" variant="ghost" className="h-11 rounded-xl" onClick={() => setText(null)}>{t("back")}</Button></form>)}
    </section>
  )
}

"use client"

/**
 * «Заполнить ▾» («Doldurmaq») of a document's lines: by the customer's invoice (rule B-316, ERP card 016), by what the
 * warehouse holds (B-435) or by a stocktaking (B-444, card 018). A filling that takes the place of typed lines asks first.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, FileInput, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"

export interface Filling {
  /** The last part of the item's test id: `fill-<key>`. */
  key: string
  label: string
  /** What is missing for it; "" — it can be pressed. */
  needs: string
  /** The question asked first; "" — nothing is lost. */
  asks: string
  onFill: () => void
}

export function FillMenu({ fillings, busy }: { fillings: readonly Filling[]; busy: boolean }) {
  const t = useTranslations("erpDocuments.fill")
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState<string | null>(null)
  const asked = fillings.find((one) => one.key === asking)
  if (asked) {
    return (
      <span className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-sm" role="alertdialog" aria-label={t("open")} data-testid="fill-ask">
        {asked.asks}
        <Button size="sm" onClick={() => { setAsking(null); asked.onFill() }} data-testid="fill-yes">{t("yes")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setAsking(null)} data-testid="fill-no">{t("no")}</Button>
      </span>
    )
  }
  return (
    <span className="relative">
      <Button variant="outline" size="sm" onClick={() => setOpen((before) => !before)} disabled={busy} aria-expanded={open} data-testid="line-fill">
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileInput className="size-4" aria-hidden />} {t("open")} <ChevronDown className="size-4" aria-hidden />
      </Button>
      {open && (
        <ul className="absolute left-0 z-30 mt-1 min-w-64 rounded-lg border bg-popover p-1 shadow-md" data-testid="fill-menu">
          {fillings.map((one) => (
            <li key={one.key}>
              <button type="button" disabled={Boolean(one.needs)} className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
                onClick={() => { setOpen(false); if (one.asks) setAsking(one.key); else one.onFill() }} data-testid={`fill-${one.key}`}>
                {one.label}
                {one.needs && <span className="block text-xs text-muted-foreground">{one.needs}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  )
}

"use client"

import { useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Download, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PhotoThumbnailImg } from "@/components/mtm/photo-thumbnail-img"
import { mtmChipClass } from "@/components/mtm/calm-classes"
import { mtmPhotoThumbnailUrl } from "@/lib/mtm/photo-thumbnail-url"
import { MERCH_API } from "@/components/mtm/merch/merch-client"
import type { MerchPart } from "@/lib/mtm/merch/model"
import { cn } from "@/lib/utils"

const TONES = { good: "text-emerald-700 dark:text-emerald-400", warn: "text-amber-700 dark:text-amber-400", bad: "text-red-700 dark:text-red-400", none: "text-muted-foreground" }
export type Tone = keyof typeof TONES

/** A status is the colour of its words and a dot. */
export function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1.5 text-sm font-semibold", TONES[tone])}><span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-current" />{children}</span>
}

export function Panel({ title, note, actions, children }: { title: string; note?: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-bold">{title}</h2>{note ? <p className="mt-0.5 text-sm text-muted-foreground">{note}</p> : null}</div>
        {actions}
      </div>
      {children}
    </section>
  )
}

export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; text: string }[]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((option) => <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)} className={`min-h-9 rounded-full border px-3 text-sm ${mtmChipClass(value === option.value)}`}>{option.text}</button>)}
    </div>
  )
}

export function StoreSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslations("mtmMerch")
  return (
    <label className="relative block w-full sm:w-64">
      <span className="sr-only">{t("searchStore")}</span>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={value} onChange={(event) => onChange(event.target.value)} placeholder={t("searchStore")} className="pl-9" />
    </label>
  )
}

export function ExcelButton({ part }: { part: MerchPart }) {
  const t = useTranslations("mtmMerch")
  const locale = useLocale()
  return <Button variant="outline" asChild><a href={`${MERCH_API}/export?part=${part}&lang=${locale}`} download><Download aria-hidden="true" />Excel<span className="sr-only">{t(`tabs.${part}`)}</span></a></Button>
}

/** The photo opens whole in a new tab; one still in the phone says so. */
export function CheckPhoto({ url, onWay, alt, fallback, className }: { url: string | null; onWay: boolean; alt: string; fallback: ReactNode; className?: string }) {
  const t = useTranslations("mtmMerch")
  const [lost, setLost] = useState(false)
  if (url && !lost) {
    return (
      <a href={url} target="_blank" rel="noreferrer" title={t("openPhoto")} className={cn("block overflow-hidden bg-muted", className)}>
        <PhotoThumbnailImg src={mtmPhotoThumbnailUrl(url, 240)} alt={alt} className="h-full w-full object-cover" onFinalError={() => setLost(true)} />
      </a>
    )
  }
  return <span className={cn("relative grid place-items-center overflow-hidden bg-muted/70", className)}>{fallback}{onWay ? <span className="absolute inset-x-0 bottom-0 bg-background/90 px-1 py-0.5 text-center text-xs font-medium">{t("photoOnWay")}</span> : null}</span>
}

const STEP = 40
/** A long list is drawn a part at a time. */
export function useMore<T>(rows: readonly T[]) {
  const t = useTranslations("mtmMerch")
  const [shown, setShown] = useState(STEP)
  return {
    rows: rows.slice(0, shown),
    more: rows.length > shown ? <div className="mt-3 text-center"><Button variant="outline" onClick={() => setShown(shown + STEP)}>{t("more", { count: rows.length - shown })}</Button></div> : null,
  }
}

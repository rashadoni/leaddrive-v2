"use client"

/** «Əlavə»: what is looked at now and then, as named parts under the card. One opens at a time, and is read only then. */
import { useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { showBlock } from "./kit"

export interface ExtraPart { id: string; label: string; count?: number; body: () => ReactNode }

export function CardExtra({ parts, open: first, title }: { parts: readonly ExtraPart[]; title?: string; /** The part a link names (`?tab=contracts`); opened once it is there. */ open?: string | null }) {
  const t = useTranslations("personCard")
  const [open, setOpen] = useState<string | null>(null)
  const named = first && parts.some((part) => part.id === first) ? first : null
  useEffect(() => { if (named) { setOpen(named); showBlock("extra") } }, [named])
  const shown = parts.find((part) => part.id === open)
  return (
    <section id="card-extra" data-testid="card-extra" className="flex scroll-mt-24 flex-col gap-3">
      <h2 className="text-lg font-bold">{title ?? t("extra.title")}</h2>
      <div className="flex flex-wrap gap-2">
        {parts.map((part) => (
          <button
            key={part.id} type="button" data-crm-color-role="toggle" data-testid={`card-extra-${part.id}`} aria-expanded={open === part.id} onClick={() => setOpen(open === part.id ? null : part.id)}
            className={cn("inline-flex min-h-10 items-center gap-2 rounded-xl border px-4 text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", open === part.id ? "border-foreground bg-foreground text-background" : "bg-card hover:border-foreground/30 hover:bg-muted/50")}
          >{part.label}{part.count ? <span className="tabular-nums opacity-75">{part.count}</span> : null}<ChevronDown aria-hidden className={cn("h-4 w-4 transition-transform", open === part.id && "rotate-180")} /></button>
        ))}
      </div>
      {shown && <div key={shown.id} data-testid="card-extra-open" className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">{shown.body()}</div>}
    </section>
  )
}

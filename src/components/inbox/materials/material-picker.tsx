"use client"

/**
 * Choosing from «Materiallar»: small tiles with a search over them. Used by an auto-reply rule and by the reply
 * field of the inbox. A material a channel does not carry says so on its tile instead of failing later.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Check, Loader2, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { MaterialPicture } from "@/components/inbox/materials/material-picture"
import { useMaterialWords } from "@/components/inbox/materials/material-words"
import { findMaterials } from "@/lib/inbox/materials/find"
import type { MaterialView } from "@/lib/inbox/materials/store"
import { cn } from "@/lib/utils"

/** The library, read when somebody first needs it. */
export function useMaterials(wanted: boolean): { materials: MaterialView[] | null; failed: boolean; reload: () => void } {
  const [materials, setMaterials] = useState<MaterialView[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!wanted) return
    let alive = true
    fetch("/api/v1/inbox/materials", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => null) as { data?: { materials?: MaterialView[] } } | null
        if (!alive) return
        if (!res.ok || !Array.isArray(json?.data?.materials)) setFailed(true)
        else { setMaterials(json.data.materials); setFailed(false) }
      })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [wanted, round])
  return { materials, failed, reload: () => setRound((n) => n + 1) }
}

export function MaterialPicker({ materials, failed, onRetry, selected, max, channel, onToggle }: {
  materials: MaterialView[] | null
  failed: boolean
  onRetry: () => void
  selected: readonly string[]
  /** No more than this many at once; the rest is then not offered. */
  max: number
  /** The one channel it is chosen for; without it every material may be chosen. */
  channel?: string
  onToggle: (material: MaterialView) => void
}) {
  const { t, kindOf, verdict } = useMaterialWords()
  const [query, setQuery] = useState("")
  if (failed) {
    return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><span>{t("loadFailed")}</span><Button variant="outline" size="sm" onClick={onRetry}>{t("retry")}</Button></div>
  }
  if (!materials) return <div className="flex justify-center py-8 text-muted-foreground"><Loader2 aria-label={t("loading")} className="h-5 w-5 animate-spin" /></div>
  if (materials.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="material-picker-empty">
        {t("pickEmpty")} <Link href="/inbox/materials" className="font-medium text-foreground underline underline-offset-2">{t("pickOpen")}</Link>
      </p>
    )
  }
  const found = findMaterials(materials, { query })
  return (
    <div className="@container space-y-3" data-testid="material-picker">
      {materials.length > 6 && (
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={t("search")} placeholder={t("search")} className="pl-9" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2.5 @[480px]:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
        {found.map((material) => {
          const on = selected.includes(material.id)
          const said = channel ? verdict(material, channel) : null
          const barred = !!said && !said.goes
          return (
            <button
              key={material.id}
              type="button"
              data-material={material.id}
              aria-pressed={on}
              disabled={barred || (!on && selected.length >= max)}
              onClick={() => onToggle(material)}
              title={material.whenToSend}
              className={cn("relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-left transition-colors enabled:hover:border-neutral-400 disabled:cursor-not-allowed disabled:opacity-55 dark:enabled:hover:border-neutral-500", on && "border-orange-500 ring-2 ring-orange-500")}
            >
              <MaterialPicture kind={material.kind} src={material.thumbUrl} label={kindOf(material)} className="aspect-video w-full" />
              {on && <span aria-hidden="true" className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-orange-600 text-white"><Check className="h-3.5 w-3.5" /></span>}
              <span className="px-2.5 py-2">
                <span className="block text-[13px] font-semibold leading-snug [overflow-wrap:anywhere]">{material.name}</span>
                {barred && <span className="mt-0.5 block text-[11px] leading-snug text-amber-800 dark:text-amber-300">{said.text}</span>}
              </span>
            </button>
          )
        })}
      </div>
      {found.length === 0 && <p role="status" className="text-sm text-muted-foreground">{t("nothingFound")}</p>}
    </div>
  )
}

/** The reply field's choice: one press takes a material and closes the window. */
export function MaterialPickDialog({ open, onOpenChange, channel, taken, onPick }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  channel: string
  /** Already going with this reply. */
  taken: readonly string[]
  onPick: (material: MaterialView) => void
}) {
  const { t } = useMaterialWords()
  const { materials, failed, reload } = useMaterials(open)
  return (
    <Dialog open={open} onOpenChange={onOpenChange} widthClassName="max-w-2xl">
      <DialogHeader><DialogTitle>{t("pickTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
        <MaterialPicker
          materials={materials} failed={failed} onRetry={reload} selected={taken} max={Number.MAX_SAFE_INTEGER} channel={channel}
          onToggle={(material) => { if (!taken.includes(material.id)) onPick(material); onOpenChange(false) }}
        />
      </DialogContent>
    </Dialog>
  )
}

/** A chosen material as a row: what goes, and where it will not. */
export function MaterialRowChip({ material, note, onRemove }: { material: MaterialView; note: string | null; onRemove: () => void }) {
  const { t, kindOf } = useMaterialWords()
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-2" data-testid="material-chosen">
      <MaterialPicture kind={material.kind} src={material.thumbUrl} className="h-11 w-16 flex-none rounded-lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{material.name}</p>
        <p className={cn("text-xs", note ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground")}>{note ?? kindOf(material)}</p>
      </div>
      <button type="button" onClick={onRemove} aria-label={t("pickRemove", { name: material.name })} title={t("pickRemove", { name: material.name })} className="flex-none rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X aria-hidden="true" className="h-4 w-4" /></button>
    </div>
  )
}

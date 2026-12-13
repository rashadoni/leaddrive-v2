"use client"

import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { mtmChipClass } from "@/components/mtm/calm-classes"
import { ShelfRack } from "@/components/mtm/planogram/shelf-rack"
import type { PackProduct } from "@/components/mtm/planogram/planogram-client"
import { autoLayout } from "@/lib/mtm/planogram/auto-layout"
import type { Draft } from "@/lib/mtm/planogram/editor"
import { productIds, type Shelf } from "@/lib/mtm/planogram/shelf"

type Scope = { key: string; label: string; products: PackProduct[] }

/**
 * «Lay it out for me»: he says which products, sees the shelf as it would
 * stand, and takes it or not. Taken, it is one step that «undo» gives back.
 */
export function AutoLayoutDialog({ open, draft, products, onClose, onArranged }: {
  open: boolean
  draft: Draft
  products: PackProduct[]
  onClose: () => void
  onArranged: (shelves: Shelf[]) => void
}) {
  const t = useTranslations("mtmPlanograms")
  const [chosen, setChosen] = useState("")
  useEffect(() => { if (open) setChosen("") }, [open])

  const scopes = useMemo<Scope[]>(() => {
    const standing = new Set(productIds(draft.shelves))
    const named = (field: "category" | "brand") => [...new Set(products.flatMap((product) => (product[field] ? [product[field]] : [])))].sort((a, b) => a.localeCompare(b))
      .map((value) => ({ key: `${field}:${value}`, label: value, products: products.filter((product) => product[field] === value) }))
    const list = [
      { key: "shelf", label: t("autoShelf"), products: products.filter((product) => standing.has(product.id)) },
      { key: "all", label: t("autoAll"), products },
      ...named("category"),
      ...named("brand"),
    ].filter((scope) => scope.products.length)
    return list.filter((scope, index) => list.findIndex((other) => other.label === scope.label) === index)
  }, [draft.shelves, products, t])
  const scope = scopes.find((row) => row.key === chosen) ?? scopes[0]
  const result = useMemo(
    () => (open && scope ? autoLayout({ widthMm: draft.widthMm, depthMm: draft.depthMm ?? null, shelves: draft.shelves }, scope.products) : null),
    [open, scope, draft],
  )
  const byId = useMemo(() => Object.fromEntries(products.map((product) => [product.id, product])), [products])
  const left = result?.rejected ?? []

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }} widthClassName="max-w-2xl" mobileFullscreen>
      <DialogHeader><DialogTitle>{t("autoLayout")}</DialogTitle></DialogHeader>
      <DialogContent className="space-y-4">
        <div>
          <h3 className="text-sm font-medium">{t("autoWhich")}</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {scopes.map((row) => (
              <button key={row.key} type="button" aria-pressed={scope?.key === row.key} onClick={() => setChosen(row.key)} className={`min-h-9 rounded-full border px-3 text-sm tabular-nums ${mtmChipClass(scope?.key === row.key)}`}>{row.label} ({row.products.length})</button>
            ))}
          </div>
        </div>
        {result ? <ShelfRack shelves={result.shelves} widthMm={draft.widthMm} products={byId} counts label={t("autoPreview")} className="mx-auto max-h-[26rem] w-full rounded-lg bg-muted/60" /> : null}
        {left.length ? (
          <div className="border-l-4 border-amber-600 pl-3 text-sm">
            <p className="font-medium">{t("autoLeft", { count: left.length })}</p>
            <ul className="mt-1 text-muted-foreground">
              {left.slice(0, 5).map((row) => <li key={row.productId}>{byId[row.productId]?.name}: {t(`autoWhy.${row.code}`)}</li>)}
              {left.length > 5 ? <li>+{left.length - 5}</li> : null}
            </ul>
          </div>
        ) : null}
        <p className="text-sm text-muted-foreground">{t("autoHow")}</p>
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button type="button" disabled={!result?.shelves.some((shelf) => shelf.items.length)} onClick={() => { if (result) onArranged(result.shelves); onClose() }}>{t("autoTake")}</Button>
      </DialogFooter>
    </Dialog>
  )
}

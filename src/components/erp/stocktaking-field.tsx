"use client"

/**
 * «İnventarlaşdırma» of «Оприходование» and «Списание» (rules B-444, B-454, ERP card 018): the stocktaking the document
 * stands on — put there by «Создать на основании», or chosen among those of the same organization and warehouse.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { warehouseRequest } from "@/components/erp/request"
import { Label } from "@/components/ui/label"
import { DOCUMENT_PAGES, documentDateText } from "@/lib/erp/documents"
import type { DocumentHead, StocktakingGlance } from "@/lib/erp/documents-store"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"

export function StocktakingField({ chosen, value, legalEntityId, warehouseId, disabled, onPick }: {
  /** The one the written document names. */
  chosen: StocktakingGlance | null
  value: string; legalEntityId: string; warehouseId: string; disabled: boolean; onPick: (id: string) => void
}) {
  const t = useTranslations("erpDocuments")
  const [rows, setRows] = useState<DocumentHead[]>([])
  useEffect(() => {
    if (disabled || !legalEntityId) return
    let live = true
    warehouseRequest<{ documents: DocumentHead[] }>(`/documents/stocktaking?${ORGANIZATION_PARAM}=${encodeURIComponent(legalEntityId)}`)
      .then((answer) => { if (live) setRows(answer.documents) })
      .catch(() => { if (live) setRows([]) })
    return () => { live = false }
  }, [disabled, legalEntityId])
  const named = (one: { number: string; date: string }) => t("numberOfDate", { number: one.number, date: documentDateText(one.date) })
  const offered = rows.filter((one) => one.state !== "marked" && one.warehouseId === warehouseId)
  const kept = chosen && chosen.id === value && !offered.some((one) => one.id === value) ? chosen : null
  return (
    <div>
      <Label htmlFor="document-inventory">{t("head.inventory")}</Label>
      <select id="document-inventory" value={value} disabled={disabled} onChange={(event) => onPick(event.target.value)}
        className="mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" data-testid="document-inventory">
        <option value="">{t("head.noInventory")}</option>
        {kept && <option value={kept.id}>{named(kept)}</option>}
        {offered.map((one) => <option key={one.id} value={one.id}>{named(one)}</option>)}
      </select>
      {value && <Link href={`${DOCUMENT_PAGES.stocktaking}/${value}`} className="mt-1 inline-block text-xs text-primary hover:underline" data-testid="document-inventory-open">{t("head.openInventory")}</Link>}
    </div>
  )
}

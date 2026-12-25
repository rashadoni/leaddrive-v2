"use client"

/**
 * A CRM invoice and «Склад» (ERP card 016): «Создать на основании → Реализация (акт, накладная)» (rule CH-01), whether
 * the goods left — «Отгружен» / «Не отгружен» (rule CH-03) — and the sales made for the invoice. Drawn only where the
 * organization has «Склад» and this person sees it: to anyone else the invoice looks as it always did.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, CircleDashed, PackageMinus, Trash2 } from "lucide-react"
import { warehouseRequest } from "@/components/erp/request"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { documentDateText, DOCUMENT_PAGES } from "@/lib/erp/documents"
import type { SaleOfInvoice } from "@/lib/erp/sale-invoice-store"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { cn } from "@/lib/utils"

/** With «Бухгалтерия» the same place says more: the money of the invoice beside its goods (ERP card 036). */
export { InvoiceBooks, useInvoiceWork } from "@/components/erp/invoice-books"

const STATE_ICON = { draft: CircleDashed, posted: Check, marked: Trash2 } as const

export function ShipmentBadge({ shipped }: { shipped: boolean }) {
  const t = useTranslations("invoices.shipment")
  return <Badge variant={shipped ? "default" : "outline"} className={cn(shipped && "bg-green-100 text-green-800 hover:bg-green-100")} data-testid="invoice-shipped" data-shipped={shipped}>{t(shipped ? "shipped" : "notShipped")}</Badge>
}

/** The invoices a posted sale names; null — this person has no «Склад» to read it from. */
export function useShippedInvoices(): ReadonlySet<string> | null {
  const has = useOrgModules().has("warehouse")
  const [shipped, setShipped] = useState<ReadonlySet<string> | null>(null)
  useEffect(() => {
    if (!has) return
    let live = true
    warehouseRequest<{ shipped: string[] }>("/invoices/shipment")
      .then((answer) => { if (live) setShipped(new Set(answer.shipped)) })
      .catch(() => { if (live) setShipped(null) })
    return () => { live = false }
  }, [has])
  return has ? shipped : null
}

export function InvoiceShipment({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations("invoices.shipment")
  const has = useOrgModules().has("warehouse")
  const [data, setData] = useState<{ sales: SaleOfInvoice[]; shipped: boolean; mayCreate: boolean } | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!has) return
    let live = true
    warehouseRequest<{ sales: SaleOfInvoice[]; shipped: boolean; mayCreate: boolean }>(`/invoices/${encodeURIComponent(invoiceId)}`)
      .then((answer) => { if (live) setData(answer) })
      .catch(() => { if (live) setData(null) })
    return () => { live = false }
  }, [has, invoiceId])
  if (!has || !data) return null
  return (
    <section className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card px-4 py-3 text-sm" data-testid="invoice-shipment">
      <div className="flex items-center gap-2 font-medium"><PackageMinus className="size-4 text-muted-foreground" aria-hidden /> {t("title")} <ShipmentBadge shipped={data.shipped} /></div>
      {data.sales.map((sale) => {
        const Icon = STATE_ICON[sale.state]
        return (
          <Link key={sale.id} href={`${DOCUMENT_PAGES.sale}/${sale.id}`} className={cn("flex items-center gap-1.5 hover:underline", sale.state === "marked" && "text-muted-foreground line-through")} data-sale={sale.id}>
            <Icon className={cn("size-4", sale.state === "posted" ? "text-emerald-600" : "text-muted-foreground")} aria-hidden /> {t("sale", { number: sale.number, date: documentDateText(sale.date).slice(0, 10) })}
          </Link>
        )
      })}
      {data.mayCreate && (
        <div className="relative ml-auto">
          <Button variant="outline" size="sm" onClick={() => setOpen((before) => !before)} aria-expanded={open} data-testid="invoice-based-on">{t("basedOn")} <ChevronDown className="size-4" aria-hidden /></Button>
          {open && (
            <ul className="absolute right-0 z-30 mt-1 min-w-64 rounded-lg border bg-popover p-1 shadow-md" data-testid="invoice-based-on-menu">
              <li><Link href={`${DOCUMENT_PAGES.sale}/new?invoice=${encodeURIComponent(invoiceId)}`} className="block rounded-md px-3 py-2 hover:bg-accent" data-testid="invoice-based-on-sale">{t("makeSale")}</Link></li>
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

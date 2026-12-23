"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Реализация (акт, накладная)» made «на основании» (its own card posts it) (ERP card 015). */
export default function SalePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="sale" id={id} />
}

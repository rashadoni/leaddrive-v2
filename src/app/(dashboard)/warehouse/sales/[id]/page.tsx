"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Реализация (акт, накладная)» of «Склад» (ERP card 016); `new?invoice=` — made from a CRM invoice. */
export default function SalePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="sale" id={id} />
}

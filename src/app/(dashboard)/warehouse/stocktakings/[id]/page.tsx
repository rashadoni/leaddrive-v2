"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Инвентаризация товаров» of «Склад» (ERP card 018). */
export default function StocktakingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="stocktaking" id={id} />
}

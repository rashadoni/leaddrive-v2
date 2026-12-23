"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Оприходование товаров» of «Склад» (ERP card 017). */
export default function SurplusPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="surplus" id={id} />
}

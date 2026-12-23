"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Списание товаров» of «Склад» (ERP card 017). */
export default function WriteoffPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="writeoff" id={id} />
}

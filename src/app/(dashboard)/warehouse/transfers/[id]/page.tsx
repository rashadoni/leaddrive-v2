"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Перемещение товаров» made «на основании» (its own card posts it) (ERP card 015). */
export default function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="transfer" id={id} />
}

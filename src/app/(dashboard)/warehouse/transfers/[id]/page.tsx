"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Перемещение товаров» of «Склад» (ERP card 018). */
export default function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="transfer" id={id} />
}

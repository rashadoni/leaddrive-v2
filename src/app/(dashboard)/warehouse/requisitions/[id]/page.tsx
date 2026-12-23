"use client"

import { use } from "react"
import { StockDocumentPage } from "@/components/erp/stock-documents"

/** «Требование-накладная» of «Склад» (ERP card 017). */
export default function RequisitionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <StockDocumentPage kind="requisition" id={id} />
}

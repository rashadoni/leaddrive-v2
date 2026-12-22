"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { ReceiptList } from "@/components/erp/stock-documents"

/** «Поступление (акты, накладные)» of «Склад» (ERP card 015), with «Организация:» over it (rule A-04). */
export default function ReceiptsPage() {
  return <ReceiptList filter={<LegalEntityFilter />} />
}

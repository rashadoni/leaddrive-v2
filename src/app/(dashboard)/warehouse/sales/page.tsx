"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { SaleList } from "@/components/erp/stock-documents"

/** «Реализация (акты, накладные)» of «Склад» (ERP card 016), with «Организация:» over it (rule A-04). */
export default function SalesPage() {
  return <SaleList filter={<LegalEntityFilter />} />
}

"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { SurplusList } from "@/components/erp/stock-documents"

/** «Оприходование товаров» of «Склад» (ERP card 017), with «Организация:» over the list (rule A-04). */
export default function SurplusListPage() {
  return <SurplusList filter={<LegalEntityFilter />} />
}

"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { StocktakingList } from "@/components/erp/stock-documents"

/** «Инвентаризация товаров» of «Склад» (ERP card 018), with «Организация:» over the list (rule A-04). */
export default function StocktakingListPage() {
  return <StocktakingList filter={<LegalEntityFilter />} />
}

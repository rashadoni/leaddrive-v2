"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { StockPage } from "@/components/erp/stock-cards"

/** «Остатки товаров» («Malların qalıqları», rule B-802, ERP card 019): cards with the story of each item, and the report of the program on any day; «Организация:» over both (rule A-04). */
export default function StockOnDatePage() {
  return <StockPage filter={<LegalEntityFilter />} />
}

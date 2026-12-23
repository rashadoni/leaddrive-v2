"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { StockReportPage } from "@/components/erp/stock-reports"

/** «Контроль отрицательных остатков» («Mənfi qalıqların nəzarəti», rules B-805, B-806) of «Склад → Отчеты» (ERP card 019), with «Организация:» in its head (rule A-04). */
export default function NegativeStockPage() {
  return <StockReportPage report="negative" filter={<LegalEntityFilter />} />
}

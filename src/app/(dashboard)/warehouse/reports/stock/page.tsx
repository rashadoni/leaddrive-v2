"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { StockReportPage } from "@/components/erp/stock-reports"

/** «Остатки товаров» («Malların qalıqları», rule B-802) of «Склад → Отчеты» (ERP card 019), with «Организация:» in its head (rule A-04). */
export default function StockOnDatePage() {
  return <StockReportPage report="stock" filter={<LegalEntityFilter />} />
}

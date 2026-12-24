"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { StockReportPage } from "@/components/erp/stock-reports"

/** «Ведомость по товарам на складах» (rule B-803) of «Склад → Отчеты» (ERP card 019), with «Организация:» in its head (rule A-04). */
export default function WarehouseTurnoverPage() {
  return <StockReportPage report="turnover" filter={<LegalEntityFilter />} />
}

"use client"

import { StockCheckPage } from "@/components/erp/goods-money"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Сверка остатков оперативного учета и себестоимости» (rule B-807, ERP card 028); «Организация:» over it (rule A-04). */
export default function StockCheckReportPage() {
  return <StockCheckPage filter={<LegalEntityFilter />} />
}

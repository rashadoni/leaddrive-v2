"use client"

import { GoodsMovementPage } from "@/components/erp/goods-money"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Движение товаров» («Malların hərəkəti», rule B-804, ERP card 028): the goods in sums, simply and as the program's report; «Организация:» over both (rule A-04). */
export default function GoodsMovementReportPage() {
  return <GoodsMovementPage filter={<LegalEntityFilter />} />
}

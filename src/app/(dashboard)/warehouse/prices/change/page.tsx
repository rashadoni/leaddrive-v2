"use client"

import { Suspense } from "react"
import { PriceChangePage } from "@/components/erp/price-change"

/** «Изменить цены»: many at once, seen before they are written (ERP card 047g, rule B-633). */
export default function WarehousePricesChangePage() {
  return <Suspense fallback={null}><PriceChangePage /></Suspense>
}

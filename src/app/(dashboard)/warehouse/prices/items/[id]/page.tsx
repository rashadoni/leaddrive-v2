"use client"

import { use } from "react"
import { PriceItemPage } from "@/components/erp/price-item"

/** One item's prices through the year (ERP card 047g, rule B-638). */
export default function WarehousePriceItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <PriceItemPage key={id} id={decodeURIComponent(id)} />
}

"use client"

import { use } from "react"
import { PriceKindPage } from "@/components/erp/price-kind"

/** One kind of price: how it is counted and who buys at it (ERP card 047g, rules B-631, B-634); `new` — a new one. */
export default function WarehousePriceKindPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <PriceKindPage key={id} id={decodeURIComponent(id)} />
}

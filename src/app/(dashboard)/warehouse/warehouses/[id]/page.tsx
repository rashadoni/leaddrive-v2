"use client"

import { use } from "react"
import { WarehouseCard } from "@/components/erp/warehouses"

/** The card of a warehouse (ERP card 013); `new` — one being entered. */
export default function WarehousePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <WarehouseCard key={id} id={id === "new" ? null : id} />
}

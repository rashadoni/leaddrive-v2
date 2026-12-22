"use client"

import { use } from "react"
import { NomenclatureCard } from "@/components/erp/nomenclature-card"

/** The card of an item of «Номенклатура» (ERP card 012); `new` — one being entered. */
export default function NomenclatureItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <NomenclatureCard key={id} id={id === "new" ? null : id} />
}

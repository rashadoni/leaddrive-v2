"use client"

import { useParams } from "next/navigation"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { SupplyCardPage } from "@/components/erp/supply-card"

/** How one item leaves and how much of it to keep (ERP card 047c, rule B-608). */
export default function WarehouseSupplyItemPage() {
  const { id } = useParams<{ id: string }>()
  return <SupplyCardPage key={id} id={id} filter={<LegalEntityFilter />} />
}

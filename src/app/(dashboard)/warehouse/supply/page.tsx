"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { SupplyPage } from "@/components/erp/supply"

/** «Что скоро закончится?»: what to order today, how much, and the request to purchasing (ERP card 047c, rules B-601–B-607). */
export default function WarehouseSupplyPage() {
  return <SupplyPage filter={<LegalEntityFilter />} />
}

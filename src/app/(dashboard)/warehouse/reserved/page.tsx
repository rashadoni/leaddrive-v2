"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { ReservedPage } from "@/components/erp/reserved"

/** «Кому отложено?»: the goods promised to customers, until which day, and three presses — sell, longer, let go (ERP card 047f, rules B-621–B-627). */
export default function WarehouseReservedPage() {
  return <ReservedPage filter={<LegalEntityFilter />} />
}

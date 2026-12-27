"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { ReturnsPage } from "@/components/erp/returns"

/** «Возвраты и изменение цены»: what happened, of which invoice, and what was written before (ERP card 040, rule V-01). */
export default function WarehouseReturnsPage() {
  return <ReturnsPage filter={<LegalEntityFilter />} />
}

"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { ProductionHome } from "@/components/erp/production-home"

/** «Из цеха на склад»: what the workshop has ready, what is short, what was received (ERP card 047a, rule B-491). */
export default function WarehouseProductionPage() {
  return <ProductionHome filter={<LegalEntityFilter />} />
}

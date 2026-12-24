"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { WriteoffList } from "@/components/erp/stock-documents"

/** «Списание товаров» of «Склад» (ERP card 017), with «Организация:» over the list (rule A-04). */
export default function WriteoffListPage() {
  return <WriteoffList filter={<LegalEntityFilter />} />
}

"use client"

import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { OpeningList } from "@/components/erp/stock-documents"

/** «Ввод остатков» of «Склад» (ERP card 017), with «Организация:» over the list (rule A-04). */
export default function OpeningListPage() {
  return <OpeningList filter={<LegalEntityFilter />} />
}

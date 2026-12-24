"use client"

import { DocumentsPage } from "@/components/erp/documents-feed"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Bütün sənədlər» of «Склад»: every kind in one feed, by shelves. */
export default function WarehouseDocumentsPage() {
  return <DocumentsPage filter={<LegalEntityFilter />} />
}

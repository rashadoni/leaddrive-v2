"use client"

import { CustomFieldsScreen, SALES_FIELD_ENTITIES } from "@/components/custom-fields/custom-fields-screen"

/** Own fields of deals and leads — a Sales page (owner 2026-12-08), the same store as Settings → Custom fields. */
export default function SalesFieldsPage() {
  return <CustomFieldsScreen entities={SALES_FIELD_ENTITIES} place="sales" />
}

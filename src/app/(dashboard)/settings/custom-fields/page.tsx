"use client"

import { CustomFieldsScreen, SETTINGS_FIELD_ENTITIES } from "@/components/custom-fields/custom-fields-screen"

/** Own fields of contacts, companies and tasks. Deals and leads keep theirs in Sales (/settings/sales-fields). */
export default function CustomFieldsPage() {
  return <CustomFieldsScreen entities={SETTINGS_FIELD_ENTITIES} place="settings" />
}

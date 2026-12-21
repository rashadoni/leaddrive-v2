import { redirect } from "next/navigation"

/** «ƏDV» is a tab of «Finance»; this address is what the menu search opens and what the tenant's switch belongs to. */
export default function VatPage() {
  redirect("/finance?tab=vat")
}

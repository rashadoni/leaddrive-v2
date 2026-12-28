import { redirect } from "next/navigation"

/** «Faktura parametrləri» became a part of «Maliyyə parametrləri» (2026-12-28): the old address leads there. */
export default function InvoiceSettingsMoved(): never {
  redirect("/finance/settings")
}

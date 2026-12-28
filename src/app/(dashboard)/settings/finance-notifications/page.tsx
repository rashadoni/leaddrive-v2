import { redirect } from "next/navigation"

/** «Maliyyə bildirişləri» became a tab of «Maliyyə parametrləri» (2026-12-28): the old address leads there. */
export default function FinanceNotificationsMoved(): never {
  redirect("/finance/settings?tab=notices")
}

import { Suspense } from "react"
import { FinanceSettings } from "@/components/finance/settings/settings-page"

export default function FinanceSettingsPage() {
  return <Suspense fallback={null}><FinanceSettings /></Suspense>
}

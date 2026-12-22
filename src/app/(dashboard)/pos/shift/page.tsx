"use client"

import { useTranslations } from "next-intl"
import { PosShift } from "@/components/pos/shift-view"

/** «Növbə və çeklər» — the cashier's shift: its money, its receipts, the close. */
export default function PosShiftPage() {
  const t = useTranslations("pos.shift")
  return (
    <div className="grid gap-5 p-4 sm:p-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
      <PosShift />
    </div>
  )
}

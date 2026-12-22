"use client"

import { useTranslations } from "next-intl"
import { PosTill } from "@/components/pos/till"

/** «Kassa» — the till: goods, the receipt, payment (docs/module-plans/trial-and-pos.md, stage 1). */
export default function PosPage() {
  const t = useTranslations("pos")
  return (
    <div className="grid gap-5 p-4 sm:p-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
      <PosTill />
    </div>
  )
}

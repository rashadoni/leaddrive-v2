"use client"

import { useSearchParams } from "next/navigation"
import { CurrencyForm } from "@/components/erp/currency-form"

/** A supplier paid in currency, currency bought or sold (ERP card 047j): `operation` — which of them. */
export default function AccountingCurrencyNewPage() {
  const query = useSearchParams()
  return <CurrencyForm key={`${query.get("operation") ?? ""}|${query.get("invoice") ?? ""}`} />
}

"use client"

import { use } from "react"
import { CounterpartyCard } from "@/components/erp/counterparties"

/** The card of a counterparty (ERP card 013); `new` — one being entered. */
export default function CounterpartyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <CounterpartyCard key={id} id={id === "new" ? null : id} />
}
